'use strict';

const { createHmac, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const approvalLine = id => 'Corral approval ' + id;
const issueMarker = '<!-- corral-approval-request:v1 -->';
const title = operation => 'Corral approval requested: ' + operation;
const validId = /^[a-f0-9-]{36}$/;

function operationKey(bindingKey, origin, login, operation, parameters) {
  return createHmac('sha256', bindingKey).update(JSON.stringify([origin, login.toLowerCase(), operation, parameters])).digest('hex');
}

async function confirmApprovals({ api, state, claimsDir, origin, login, operation, parameters, policies, confirm, detail, bindingKey, issueUrl, now = Date.now() }) {
  const limits = Math.min(...policies.map(policy => policy.ttlMinutes)) * 60000;
  const key = 'corral:approval:' + operationKey(bindingKey, origin, login, operation, parameters);
  let request = state.get(key);
  if (!request || now - request.createdAt > limits) {
    if (!await confirm()) throw Error('Operation requires independent approval.');
    const id = randomUUID();
    const body = [
      issueMarker, 'Operation: ' + operation, 'Target: ' + detail,
      'Requester: @' + login, 'To approve, add the following as a standalone issue comment:',
      '', approvalLine(id),
    ].join('\n');
    const issue = await api('/issues', { body: { title: title(operation), body } });
    if (!Number.isSafeInteger(issue?.number) || issue.number < 1) throw Error('GitHub did not return an approval issue.');
    request = { id, number: issue.number, url: issueUrl(issue.number), createdAt: now };
    await state.update(key, request);
    return { approved: false, url: request.url };
  }
  if (!validId.test(request.id) || !Number.isSafeInteger(request.number) || request.number < 1) {
    throw Error('Invalid local approval request.');
  }
  const route = '/issues/' + request.number;
  const issue = await api(route);
  if (issue?.state !== 'open' || issue.pull_request ||
      issue.user?.login?.toLowerCase() !== login.toLowerCase() ||
      !issue.body?.includes(issueMarker) || !issue.body.split('\n').includes(approvalLine(request.id))) {
    throw Error('The approval issue was closed or changed.');
  }
  const comments = await api(route + '/comments?per_page=100', { paginate: true });
  const voters = new Map();
  for (const comment of comments) {
    const user = comment.user?.login;
    const time = Date.parse(comment.created_at);
    if (!user || comment.user?.type !== 'User' || comment.body?.trim() !== approvalLine(request.id) ||
        comment.created_at !== comment.updated_at || !Number.isFinite(time) || time > now ||
        time < Math.floor(request.createdAt / 1000) * 1000 || user.toLowerCase() === login.toLowerCase()) continue;
    voters.set(user.toLowerCase(), { user, time });
  }
  for (const policy of policies) {
    let count = 0;
    for (const { user, time } of voters.values()) {
      if (now - time <= policy.ttlMinutes * 60000 && await policy.isAdmin(user).catch(() => false)) count++;
    }
    if (count < policy.required) return { approved: false, url: request.url };
  }
  await fs.mkdir(claimsDir, { recursive: true });
  try {
    await fs.writeFile(path.join(claimsDir, request.id), '', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code === 'EEXIST') throw Error('This approval was already used.');
    throw error;
  }
  await state.update(key, undefined);
  return { approved: true, url: request.url };
}

module.exports = { confirmApprovals, approvalLine };
