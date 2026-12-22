'use strict';
/**
 * Connectors: open source tools (self-hosted or online) Corral can send things to. Settings that are not secret live
 * in corral.connectors.json of the starter folder (versioned: the whole fleet points to the same places); passwords and
 * tokens stay in the secret storage of VS Code. Every connector can be tested before use.
 *
 *   storage   S3-compatible (MinIO, Garage, SeaweedFS, Ceph, AWS S3, Cloudflare R2, Scaleway, OVHcloud, Backblaze),
 *             WebDAV (Nextcloud, ownCloud, Seafile): the outputs of Corral (consolidated documents, reports)
 *   chat      Mattermost, Rocket.Chat, Slack, Discord, Microsoft Teams, Matrix: a message
 *   automate  a webhook (n8n, Node-RED, Activepieces, Huginn…): an event as JSON
 *   docs      BookStack, Outline: the consolidated documentation of a repository as a page
 *   logs      Grafana Loki: the history of Corral
 *   forge     GitHub, GitLab, Gitea, Forgejo: configured in Integrations (shown here to have everything in one place)
 */
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const F = (id, label, extra = {}) => ({ id, label, type: 'text', ...extra });
const CATALOG = [
  { id: 'forge', kind: 'forge', category: 'forge', name: { en: 'Forge (GitHub, GitLab, Gitea, Forgejo)', fr: 'Forge (GitHub, GitLab, Gitea, Forgejo)' }, hosting: ['self', 'online'], about: { en: 'Repositories, pull requests, pipelines and releases: set in Integrations.', fr: 'Dépôts, pull requests, pipelines et versions : réglée dans Intégrations.' }, url: 'https://forgejo.org', fields: [] },
  { id: 's3', kind: 's3', category: 'storage', name: { en: 'S3-compatible storage', fr: 'Stockage compatible S3' }, hosting: ['self', 'online'], url: 'https://min.io',
    about: { en: 'MinIO, Garage, SeaweedFS, Ceph, AWS S3, Cloudflare R2, Scaleway, OVHcloud, Backblaze B2: the outputs of Corral (documents, reports) in a bucket.', fr: 'MinIO, Garage, SeaweedFS, Ceph, AWS S3, Cloudflare R2, Scaleway, OVHcloud, Backblaze B2 : les sorties de Corral (documents, rapports) dans un bucket.' },
    guide: { en: ["Create a bucket in the storage (MinIO console, AWS S3, R2…).", "Create an access key limited to that bucket.", "Fill in the endpoint of the S3 API, the region and the keys, then Test: Corral writes and deletes a small file."], fr: ["Créez un bucket dans le stockage (console MinIO, AWS S3, R2…).", "Créez une clé d’accès limitée à ce bucket.", "Renseignez le point d’accès de l’API S3, la région et les clés, puis Tester : Corral écrit et supprime un petit fichier."] },
    fields: [F('preset', { en: 'Service', fr: 'Service' }, { type: 'select', options: ['minio', 'garage', 'seaweedfs', 'ceph', 'aws', 'r2', 'scaleway', 'ovh', 'backblaze', 'other'] }), F('endpoint', { en: 'Endpoint (https://…)', fr: 'Point d’accès (https://…)' }, { required: true }), F('region', { en: 'Region', fr: 'Région' }, { value: 'us-east-1' }), F('bucket', { en: 'Bucket', fr: 'Bucket' }, { required: true }), F('prefix', { en: 'Folder in the bucket', fr: 'Dossier dans le bucket' }, { value: 'corral/' }), F('pathStyle', { en: 'Path-style addresses', fr: 'Adresses en chemin (path-style)' }, { type: 'select', options: ['yes', 'no'], value: 'yes' }), F('accessKey', { en: 'Access key', fr: 'Clé d’accès' }, { required: true }), F('secretKey', { en: 'Secret key', fr: 'Clé secrète' }, { secret: true, required: true })],
    actions: [{ id: 'upload-docs', label: { en: 'Send the consolidated documents', fr: 'Envoyer la documentation consolidée' } }, { id: 'upload-reports', label: { en: 'Send the reports', fr: 'Envoyer les rapports' } }] },
  { id: 'webdav', kind: 'webdav', category: 'storage', name: { en: 'WebDAV (Nextcloud, ownCloud, Seafile)', fr: 'WebDAV (Nextcloud, ownCloud, Seafile)' }, hosting: ['self', 'online'], url: 'https://nextcloud.com',
    about: { en: 'A folder of Nextcloud, ownCloud or any WebDAV server for the outputs of Corral.', fr: 'Un dossier de Nextcloud, ownCloud ou de tout serveur WebDAV pour les sorties de Corral.' },
    guide: { en: ["Create the folder (e.g. Corral) in Nextcloud, ownCloud or Seafile.", "Create an app password for Corral.", "Copy the WebDAV address of the folder, then Test."], fr: ["Créez le dossier (par ex. Corral) dans Nextcloud, ownCloud ou Seafile.", "Créez un mot de passe d’application pour Corral.", "Copiez l’adresse WebDAV du dossier, puis Tester."] },
    fields: [F('url', { en: 'Folder URL (…/remote.php/dav/files/<user>/Corral)', fr: 'URL du dossier (…/remote.php/dav/files/<utilisateur>/Corral)' }, { required: true }), F('user', { en: 'User', fr: 'Utilisateur' }, { required: true }), F('password', { en: 'App password', fr: 'Mot de passe d’application' }, { secret: true, required: true })],
    actions: [{ id: 'upload-docs', label: { en: 'Send the consolidated documents', fr: 'Envoyer la documentation consolidée' } }, { id: 'upload-reports', label: { en: 'Send the reports', fr: 'Envoyer les rapports' } }] },
  { id: 'chat', kind: 'chat', category: 'chat', name: { en: 'Team chat', fr: 'Messagerie d’équipe' }, hosting: ['self', 'online'], url: 'https://mattermost.com',
    about: { en: 'Mattermost, Rocket.Chat, Slack, Discord, Microsoft Teams (incoming webhook) or Matrix: messages from Corral.', fr: 'Mattermost, Rocket.Chat, Slack, Discord, Microsoft Teams (webhook entrant) ou Matrix : des messages de Corral.' },
    guide: { en: ["Choose the service.", "Create an incoming webhook in the channel (Matrix: a bot account invited in the room, with its token).", "Paste it, then Test: a short message is sent."], fr: ["Choisissez le service.", "Créez un webhook entrant dans le canal (Matrix : un compte robot invité dans le salon, avec son jeton).", "Collez-le, puis Tester : un court message est envoyé."] },
    fields: [F('service', { en: 'Service', fr: 'Service' }, { type: 'select', options: ['mattermost', 'rocketchat', 'slack', 'discord', 'teams', 'matrix'] }), F('webhook', { en: 'Incoming webhook URL (not Matrix)', fr: 'URL du webhook entrant (sauf Matrix)' }, { secret: true }), F('homeserver', { en: 'Matrix: homeserver (https://…)', fr: 'Matrix : serveur (https://…)' }), F('room', { en: 'Matrix: room id (!…:server)', fr: 'Matrix : identifiant du salon (!…:serveur)' }), F('token', { en: 'Matrix: access token', fr: 'Matrix : jeton d’accès' }, { secret: true })],
    actions: [{ id: 'message', label: { en: 'Send a message', fr: 'Envoyer un message' }, args: [{ id: 'text', label: { en: 'Message', fr: 'Message' }, required: true }] }] },
  { id: 'webhook', kind: 'webhook', category: 'automate', name: { en: 'Automation webhook (n8n, Node-RED…)', fr: 'Webhook d’automatisation (n8n, Node-RED…)' }, hosting: ['self', 'online'], url: 'https://n8n.io',
    about: { en: 'An event of Corral as JSON to n8n, Node-RED, Activepieces, Huginn or any URL.', fr: 'Un évènement de Corral en JSON vers n8n, Node-RED, Activepieces, Huginn ou toute URL.' },
    guide: { en: ["Create a webhook trigger in n8n, Node-RED, Activepieces or Huginn and activate it.", "Paste its production URL; add a shared secret to sign the requests.", "Test: an event { type: \"test\" } is sent."], fr: ["Créez un déclencheur webhook dans n8n, Node-RED, Activepieces ou Huginn et activez-le.", "Collez son URL de production ; ajoutez un secret partagé pour signer les requêtes.", "Tester : un évènement { type: \"test\" } est envoyé."] },
    fields: [F('url', { en: 'Webhook URL', fr: 'URL du webhook' }, { required: true }), F('secret', { en: 'Shared secret (signature header, optional)', fr: 'Secret partagé (en-tête de signature, facultatif)' }, { secret: true })],
    actions: [{ id: 'event', label: { en: 'Send an event', fr: 'Envoyer un évènement' }, args: [{ id: 'text', label: { en: 'Text', fr: 'Texte' }, required: true }] }] },
  { id: 'bookstack', kind: 'bookstack', category: 'docs', name: { en: 'BookStack', fr: 'BookStack' }, hosting: ['self'], url: 'https://www.bookstackapp.com',
    about: { en: 'The consolidated documentation of a repository as a page of a book.', fr: 'La documentation consolidée d’un dépôt comme page d’un livre.' },
    guide: { en: ["Give your role the permission \"Access system API\".", "Create an API token in your profile.", "Find the number of the book at /api/books, then Test."], fr: ["Donnez à votre rôle la permission « Access system API ».", "Créez un jeton d’API dans votre profil.", "Trouvez le numéro du livre à /api/books, puis Tester."] },
    fields: [F('url', { en: 'BookStack URL', fr: 'URL de BookStack' }, { required: true }), F('book', { en: 'Book id', fr: 'Identifiant du livre' }, { required: true }), F('tokenId', { en: 'Token id', fr: 'Identifiant du jeton' }, { required: true }), F('tokenSecret', { en: 'Token secret', fr: 'Secret du jeton' }, { secret: true, required: true })],
    actions: [{ id: 'publish', label: { en: 'Publish the documentation of a repository', fr: 'Publier la documentation d’un dépôt' }, args: [{ id: 'repo', label: { en: 'Repository', fr: 'Dépôt' }, type: 'repo', required: true }] }] },
  { id: 'outline', kind: 'outline', category: 'docs', name: { en: 'Outline', fr: 'Outline' }, hosting: ['self', 'online'], url: 'https://www.getoutline.com',
    about: { en: 'The consolidated documentation of a repository as a document of a collection.', fr: 'La documentation consolidée d’un dépôt comme document d’une collection.' },
    guide: { en: ["Create an API key in the settings of Outline.", "Find the id of the collection (collections.list).", "Fill them in, then Test."], fr: ["Créez une clé d’API dans les paramètres d’Outline.", "Trouvez l’identifiant de la collection (collections.list).", "Renseignez-les, puis Tester."] },
    fields: [F('url', { en: 'Outline URL', fr: 'URL d’Outline' }, { required: true, value: 'https://app.getoutline.com' }), F('collection', { en: 'Collection id', fr: 'Identifiant de la collection' }, { required: true }), F('token', { en: 'API token', fr: 'Jeton d’API' }, { secret: true, required: true })],
    actions: [{ id: 'publish', label: { en: 'Publish the documentation of a repository', fr: 'Publier la documentation d’un dépôt' }, args: [{ id: 'repo', label: { en: 'Repository', fr: 'Dépôt' }, type: 'repo', required: true }] }] },
  { id: 'loki', kind: 'loki', category: 'logs', name: { en: 'Grafana Loki', fr: 'Grafana Loki' }, hosting: ['self', 'online'], url: 'https://grafana.com/oss/loki/',
    about: { en: 'The history of Corral (who did what, when) as log lines.', fr: 'L’historique de Corral (qui a fait quoi, quand) en lignes de journal.' },
    guide: { en: ["Use the base address of Loki (Grafana Cloud: My account, Loki, Details).", "With Grafana Cloud, create an access policy token with logs:write.", "Test: one line is pushed with the label app=corral."], fr: ["Utilisez l’adresse de base de Loki (Grafana Cloud : My account, Loki, Details).", "Avec Grafana Cloud, créez un jeton de politique d’accès avec logs:write.", "Tester : une ligne est envoyée avec le label app=corral."] },
    fields: [F('url', { en: 'Loki URL', fr: 'URL de Loki' }, { required: true }), F('user', { en: 'User (basic auth, optional)', fr: 'Utilisateur (authentification basique, facultatif)' }), F('password', { en: 'Password or token', fr: 'Mot de passe ou jeton' }, { secret: true })],
    actions: [{ id: 'push-history', label: { en: 'Send the history', fr: 'Envoyer l’historique' } }] },
];
const MORE = [
  { name: 'GlitchTip / Sentry', category: 'monitoring', hosting: ['self', 'online'], url: 'https://glitchtip.com', plugin: 'oss-tools', target: 'glitchtip' },
  { name: 'Uptime Kuma', category: 'monitoring', hosting: ['self'], url: 'https://uptime.kuma.pet', plugin: 'oss-tools', target: 'uptime-kuma' },
  { name: 'SonarQube Community', category: 'quality', hosting: ['self'], url: 'https://www.sonarsource.com/open-source-editions/', plugin: 'oss-tools', target: 'sonarqube' },
  { name: 'Woodpecker CI', category: 'ci', hosting: ['self'], url: 'https://woodpecker-ci.org', plugin: 'oss-tools', target: 'woodpecker' },
  { name: 'OpenBao / Vault, Infisical, Coolify', category: 'secrets', hosting: ['self', 'online'], url: 'https://openbao.org', plugin: 'vault-targets' },
  { name: 'Supabase, Cloudflare, Vercel, Netlify, Expo…', category: 'secrets', hosting: ['online'], url: 'https://supabase.com', plugin: 'vault-cloud' },
];
const S3_PRESETS = { aws: 'https://s3.<region>.amazonaws.com', r2: 'https://<account>.r2.cloudflarestorage.com', scaleway: 'https://s3.<region>.scw.cloud', ovh: 'https://s3.<region>.io.cloud.ovh.net', backblaze: 'https://s3.<region>.backblazeb2.com', minio: 'https://minio.example.com', garage: 'https://garage.example.com:3900' };

const sha256 = d => crypto.createHash('sha256').update(d).digest('hex');
const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
const enc = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

/** A signed S3 request (Signature V4). */
async function s3(cfg, secret, method, key, body, fetchImpl) {
  const base = new URL(cfg.endpoint);
  const pathStyle = cfg.pathStyle !== 'no';
  const host = pathStyle ? base.host : cfg.bucket + '.' + base.host;
  const uri = (pathStyle ? '/' + enc(cfg.bucket) : '') + '/' + String(key || '').split('/').map(enc).join('/');
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const region = cfg.region || 'us-east-1';
  const payload = sha256(body || '');
  const canonical = [method, key ? uri : uri.replace(/\/$/, '') || '/', '', 'host:' + host, 'x-amz-content-sha256:' + payload, 'x-amz-date:' + amzDate, '', 'host;x-amz-content-sha256;x-amz-date', payload].join('\n');
  const scope = day + '/' + region + '/s3/aws4_request';
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  const kSign = hmac(hmac(hmac(hmac('AWS4' + secret.secretKey, day), region), 's3'), 'aws4_request');
  const signature = crypto.createHmac('sha256', kSign).update(toSign).digest('hex');
  const url = base.protocol + '//' + host + (key ? uri : uri.replace(/\/$/, '') || '/');
  const res = await fetchImpl(url, { method, body: body || undefined, headers: { 'x-amz-date': amzDate, 'x-amz-content-sha256': payload, authorization: 'AWS4-HMAC-SHA256 Credential=' + cfg.accessKey + '/' + scope + ', SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=' + signature }, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw Error('S3 ' + method + ' ' + (key || cfg.bucket) + ': HTTP ' + res.status + ' ' + (await res.text().catch(() => '')).slice(0, 200));
  return res;
}

async function walk(dir, base = dir) {
  const out = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...await walk(p, base)); else if (e.isFile()) out.push(path.relative(base, p).split(path.sep).join('/'));
  }
  return out;
}

async function webdav(cfg, secret, method, rel, body, fetchImpl, headers = {}) {
  const url = cfg.url.replace(/\/$/, '') + (rel ? '/' + rel.split('/').map(encodeURIComponent).join('/') : '/');
  const res = await fetchImpl(url, { method, body, headers: { authorization: 'Basic ' + Buffer.from(cfg.user + ':' + secret.password).toString('base64'), ...headers }, signal: AbortSignal.timeout(60000) });
  if (!res.ok && !(method === 'MKCOL' && res.status === 405)) throw Error('WebDAV ' + method + ' ' + (rel || '/') + ': HTTP ' + res.status);
  return res;
}

async function postJson(url, body, headers, fetchImpl) {
  const res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw Error('HTTP ' + res.status + ' ' + (await res.text().catch(() => '')).slice(0, 200));
  return res.text();
}

/** A chat message, in the format of each service. */
async function chat(cfg, secret, text, fetchImpl) {
  if (cfg.service === 'matrix') {
    if (!cfg.homeserver || !cfg.room || !secret.token) throw Error('Matrix: homeserver, room and token.');
    const url = cfg.homeserver.replace(/\/$/, '') + '/_matrix/client/v3/rooms/' + encodeURIComponent(cfg.room) + '/send/m.room.message/corral' + Date.now();
    const res = await fetchImpl(url, { method: 'PUT', headers: { authorization: 'Bearer ' + secret.token, 'content-type': 'application/json' }, body: JSON.stringify({ msgtype: 'm.text', body: text }), signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw Error('Matrix: HTTP ' + res.status);
    return;
  }
  if (!secret.webhook) throw Error('Set the incoming webhook URL.');
  const body = cfg.service === 'discord' ? { content: text } : { text };
  await postJson(secret.webhook, body, {}, fetchImpl);
}

/**
 * Runs one action of a connector. `ctx`: { cfg, secret, outRoot, fleet, repo, args, history, fetchImpl, out }.
 * Returns a short summary.
 */
async function run(id, action, ctx) {
  const c = CATALOG.find(x => x.id === id);
  if (!c) throw Error('Unknown connector: ' + id);
  const cname = typeof c.name === 'object' ? c.name.en : c.name;
  const { cfg, secret, fetchImpl = fetch, out = () => {} } = ctx;
  for (const f of c.fields) if (f.required && !(f.secret ? secret[f.id] : cfg[f.id])) throw Error(cname + ': ' + (f.label.en || f.id) + ' is missing.');
  const upload = async (sub) => {
    const local = path.join(ctx.outRoot, sub);
    const files = await walk(local);
    if (!files.length) throw Error('Nothing in .corral/out/' + sub + ' yet.');
    let n = 0;
    const made = new Set();
    for (const rel of files.slice(0, 2000)) {
      const body = await fs.readFile(path.join(local, rel));
      if (c.kind === 's3') await s3(cfg, secret, 'PUT', (cfg.prefix || '').replace(/^\/|\/$/g, '') + (cfg.prefix ? '/' : '') + sub + '/' + rel, body, fetchImpl);
      else {
        const parts = (sub + '/' + rel).split('/');
        for (let i = 1; i < parts.length; i++) { const d = parts.slice(0, i).join('/'); if (!made.has(d)) { await webdav(cfg, secret, 'MKCOL', d, undefined, fetchImpl); made.add(d); } }
        await webdav(cfg, secret, 'PUT', sub + '/' + rel, body, fetchImpl);
      }
      n++;
      if (n % 25 === 0) out(n + '/' + files.length);
    }
    return n + ' file(s) sent';
  };
  const consolidated = async () => {
    const dir = path.join(ctx.outRoot, 'docs', String(ctx.args?.repo || ''));
    const md = await fs.readFile(path.join(dir, 'README.md'), 'utf8').catch(() => null);
    if (md === null) throw Error('Generate the consolidated documentation of ' + ctx.args?.repo + ' first (Documents).');
    const title = (/^#\s+(.+)$/m.exec(md)?.[1] || ctx.args.repo).trim();
    return { md, title };
  };
  switch (c.kind + ':' + action) {
    case 's3:test': await s3(cfg, secret, 'HEAD', '', '', fetchImpl); return 'bucket ' + cfg.bucket + ' reachable';
    case 's3:upload-docs': case 'webdav:upload-docs': return upload('docs');
    case 's3:upload-reports': case 'webdav:upload-reports': return upload('reports');
    case 'webdav:test': await webdav(cfg, secret, 'PROPFIND', '', undefined, fetchImpl, { depth: '0' }); return 'folder reachable';
    case 'chat:test': await chat(cfg, secret, 'Corral: connection test.', fetchImpl); return 'message sent';
    case 'chat:message': await chat(cfg, secret, String(ctx.args?.text || ''), fetchImpl); return 'message sent';
    case 'webhook:test': case 'webhook:event': {
      const body = JSON.stringify({ source: 'corral', event: action === 'test' ? 'test' : 'message', text: String(ctx.args?.text || 'Corral: connection test.'), at: new Date().toISOString() });
      const sig = secret.secret ? { 'x-corral-signature': 'sha256=' + crypto.createHmac('sha256', secret.secret).update(body).digest('hex') } : {};
      const res = await fetchImpl(cfg.url, { method: 'POST', headers: { 'content-type': 'application/json', ...sig }, body, signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw Error('HTTP ' + res.status);
      return 'event sent';
    }
    case 'bookstack:test': { const res = await fetchImpl(cfg.url.replace(/\/$/, '') + '/api/books/' + encodeURIComponent(cfg.book), { headers: { authorization: 'Token ' + cfg.tokenId + ':' + secret.tokenSecret }, signal: AbortSignal.timeout(30000) }); if (!res.ok) throw Error('HTTP ' + res.status); return 'book ' + cfg.book + ' reachable'; }
    case 'bookstack:publish': { const d = await consolidated(); await postJson(cfg.url.replace(/\/$/, '') + '/api/pages', { book_id: Number(cfg.book), name: d.title, markdown: d.md }, { authorization: 'Token ' + cfg.tokenId + ':' + secret.tokenSecret }, fetchImpl); return 'page "' + d.title + '" published'; }
    case 'outline:test': await postJson(cfg.url.replace(/\/$/, '') + '/api/collections.info', { id: cfg.collection }, { authorization: 'Bearer ' + secret.token }, fetchImpl); return 'collection reachable';
    case 'outline:publish': { const d = await consolidated(); await postJson(cfg.url.replace(/\/$/, '') + '/api/documents.create', { title: d.title, text: d.md, collectionId: cfg.collection, publish: true }, { authorization: 'Bearer ' + secret.token }, fetchImpl); return 'document "' + d.title + '" published'; }
    case 'loki:test': case 'loki:push-history': {
      const lines = action === 'test' ? [{ at: new Date().toISOString(), text: 'Corral: connection test' }] : (ctx.history || []);
      if (!lines.length) return 'nothing to send';
      const auth = cfg.user ? { authorization: 'Basic ' + Buffer.from(cfg.user + ':' + (secret.password || '')).toString('base64') } : secret.password ? { authorization: 'Bearer ' + secret.password } : {};
      await postJson(cfg.url.replace(/\/$/, '') + '/loki/api/v1/push', { streams: [{ stream: { app: 'corral', workspace: ctx.workspace || 'corral' }, values: lines.map(l => [String(BigInt(Date.parse(l.at) || Date.now()) * 1000000n), String(l.text)]) }] }, auth, fetchImpl);
      return lines.length + ' line(s) sent';
    }
    default: throw Error('Unknown action ' + action + ' for ' + cname);
  }
}

module.exports = { CATALOG, MORE, S3_PRESETS, run, s3 };
