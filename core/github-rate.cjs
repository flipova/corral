'use strict';
const { createHash } = require('node:crypto');

/** One serial request queue per GitHub API origin. No retry of a mutation: its outcome may be unknown.
 * Memory-only, credential-isolated ETag cache; no secret values are logged or persisted. */
function createGitHubRateGuard({ now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), mutationGap = 1000, maxCache = 256 } = {}) {
  const hosts = new Map();
  const stateOf = origin => {
    if (!hosts.has(origin)) hosts.set(origin, { tail: Promise.resolve(), blockedUntil: 0, lastMutation: -Infinity, cache: new Map(), pending: new Map(), strikes: 0 });
    return hosts.get(origin);
  };
  const error = s => Object.assign(Error('GitHub API rate limit reached. Requests paused until ' + new Date(s.blockedUntil).toISOString() + ' (UTC). Retry after this time.'), { code: 'GITHUB_RATE_LIMIT', status: 429, retryAt: s.blockedUntil });
  function run(origin, credential, url, method, send, decode) {
    const s = stateOf(origin);
    const read = method === 'GET';
    // Never serve another principal's cached result, even if they can access the same repository.
    const key = createHash('sha256').update(credential).digest('hex') + ' ' + url;
    if (s.blockedUntil > now()) return Promise.reject(error(s));
    if (read && s.pending.has(key)) return s.pending.get(key).then(x => structuredClone(x));
    const job = s.tail.then(async () => {
      if (s.blockedUntil > now()) throw error(s);
      if (!read) {
        const delay = s.lastMutation + mutationGap - now();
        if (delay > 0) await sleep(delay);
        if (s.blockedUntil > now()) throw error(s);
        s.lastMutation = now();
        s.cache.clear();
      }
      const cached = read ? s.cache.get(key) : undefined;
      // Only stable metadata gets a short fresh TTL. Inventories always revalidate; never use stale data on error.
      const metadata = /\/user$|\/repos\/[^/]+\/[^/?]+$|\/orgs\/[^/?]+$/.test(url);
      if (metadata && cached && cached.freshUntil > now()) return structuredClone(cached.data);
      const response = await send(cached?.etag ? { 'If-None-Match': cached.etag } : {});
      const header = name => response.headers?.get?.(name) ?? null;
      const remaining = header('x-ratelimit-remaining');
      const reset = Number(header('x-ratelimit-reset')) * 1000;
      const retryHeader = header('retry-after');
      const retry = retryHeader === null ? 0 : /^\d+$/.test(retryHeader) ? now() + Number(retryHeader) * 1000 : Date.parse(retryHeader);
      const text = response.status === 304 ? '' : await response.text();
      const limited = response.status === 429 || (response.status === 403 && (remaining === '0' || retryHeader !== null || /(?:rate limit|abuse detection)/i.test(text)));
      if (limited || remaining === '0') {
        s.strikes = Math.min(s.strikes + 1, 5);
        const fallback = now() + 60000 * (2 ** (s.strikes - 1));
        s.blockedUntil = Math.max(s.blockedUntil, remaining === '0' && reset > now() ? reset + 1000 : 0, Number.isFinite(retry) ? retry : 0, (!retry && !(remaining === '0' && reset > now())) ? fallback : now() + 1000);
        if (limited) throw error(s);
      } else if (response.ok || response.status === 304) {
        s.strikes = 0;
      }
      if (response.status === 304 && cached) {
        cached.freshUntil = now() + 30000;
        return structuredClone(cached.data);
      }
      const data = decode(response, text);
      if (read) {
        const etag = header('etag');
        if (etag || metadata) {
          s.cache.delete(key);
          s.cache.set(key, { etag, data: structuredClone(data), freshUntil: now() + 30000 });
          while (s.cache.size > maxCache) s.cache.delete(s.cache.keys().next().value);
        } else s.cache.delete(key);
      }
      return data;
    });
    s.tail = job.catch(() => {});
    if (read) {
      s.pending.set(key, job);
      job.then(() => s.pending.delete(key), () => s.pending.delete(key));
    }
    return job;
  }
  return { run };
}
module.exports = { createGitHubRateGuard };
