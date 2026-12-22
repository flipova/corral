'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const A = require('../core/assistant.cjs');
const skills = require('../core/skills.cjs');

const reply = body => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });

test('the assistant calls the tools and answers, with each provider', async () => {
  const cases = {
    anthropic: [{ content: [{ type: 'tool_use', id: 't1', name: 'corral', input: { line: 'status' } }] }, { content: [{ type: 'text', text: 'Two repositories.' }] }],
    openai: [{ choices: [{ message: { content: null, tool_calls: [{ id: 't1', function: { name: 'corral', arguments: '{"line":"status"}' } }] } }] }, { choices: [{ message: { content: 'Two repositories.' } }] }],
    gemini: [{ candidates: [{ content: { parts: [{ functionCall: { name: 'corral', args: { line: 'status' } } }] } }] }, { candidates: [{ content: { parts: [{ text: 'Two repositories.' }] } }] }],
  };
  for (const [provider, answers] of Object.entries(cases)) {
    const s = await A.settings({ env: { CORRAL_AI_PROVIDER: provider }, processEnv: {}, secret: async () => 'k' });
    const sent = [];
    const fetchImpl = async (url, init) => { sent.push({ url, body: JSON.parse(init.body), headers: init.headers }); return reply(answers[sent.length - 1]); };
    const ran = [];
    const added = await A.turn({ settings: s, system: 'ctx', thread: [{ role: 'user', text: 'Where is the fleet?' }], tools: { corral: async ({ line }) => { ran.push(line); return 'api ok\nweb ok'; } }, fetchImpl });
    assert.deepEqual(ran, ['status'], provider);
    assert.equal(added.at(-1).text, 'Two repositories.', provider);
    assert.equal(sent.length, 2);
    assert.match(JSON.stringify(sent[1].body), /api ok/, provider + ' sends the tool result back');
    assert.ok(!JSON.stringify(sent).includes('"k"') || provider !== 'gemini' || sent[0].headers['x-goog-api-key'] === 'k');
  }
  const none = await A.settings({ env: {}, processEnv: {}, secret: async () => '' });
  await assert.rejects(A.turn({ settings: none, system: '', thread: [], tools: {} }), /No key/);
  const fromAi = await A.settings({ env: {}, ai: { models: { gemini: ['gemini-2.5-pro'] }, selected: { gemini: 'gemini-2.5-pro' } }, processEnv: { GEMINI_API_KEY: 'x' } });
  assert.equal(fromAi.provider, 'gemini'); assert.equal(fromAi.model, 'gemini-2.5-pro'); assert.equal(fromAi.keySource, 'environment');
  assert.equal(A.readOnly('status'), true); assert.equal(A.readOnly('env set X'), false); assert.equal(A.readOnly('repos bulk off a'), false);
});

test('skills of a repository: found and created in the Agent Skills format', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-skill-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = await skills.create(dir, { name: 'release-notes', description: 'Write the release notes of a version from its commits.' });
  assert.match(file, /\.claude[\\/]skills[\\/]release-notes[\\/]SKILL\.md$/);
  const list = await skills.discover([{ dir, scope: 'api' }]);
  assert.deepEqual(list.map(x => [x.name, x.scope]), [['release-notes', 'api']]);
  assert.match(list[0].description, /release notes/);
  await assert.rejects(skills.create(dir, { name: 'Bad Name', description: 'x' }), /lowercase/);
});

test('a skill goes where the user says, and the places where to get a key come from one file', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-skill-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = await skills.create(dir, { name: 'deploy', description: 'Deploy the app.', place: 'docs/ai/skills' });
  assert.match(file, /docs[\\/]ai[\\/]skills[\\/]deploy[\\/]SKILL\.md$/);
  assert.deepEqual((await skills.discover([{ dir, scope: 'x' }])).length, 0, 'an unusual folder is read only when it is declared');
  assert.deepEqual((await skills.discover([{ dir, scope: 'x' }], ['docs/ai/skills'])).map(s => s.name), ['deploy']);
  await assert.rejects(skills.create(dir, { name: 'x2', description: 'd', place: '../out' }), /inside the repository/);
  const { whereToGet, DATA } = require('../core/sources.cjs');
  assert.match(whereToGet('ai', 'gemini').url, /^https:\/\/aistudio\.google\.com/);
  assert.equal(whereToGet('forge', 'gitlab', { host: 'git.acme.org' }).url, 'https://git.acme.org/-/user_settings/personal_access_tokens');
  assert.equal(whereToGet('env', 'CORRAL_TOKEN').forge, true);
  for (const section of ['env', 'ai', 'forge', 'connectors', 'plugins']) for (const [k, v] of Object.entries(DATA[section])) { const u = typeof v === 'string' ? v : v.url; if (u) assert.match(u, /^https:\/\//, section + '.' + k); }
});
