'use strict';
/**
 * The assistant of Corral: a model of the provider chosen in corral.env / corral.ai.json, given the context of the
 * workspace and tools to act through Corral. Providers: Anthropic, Gemini, and every API compatible with OpenAI's
 * chat completions (OpenAI, Mistral, Groq, OpenRouter, DeepSeek, Together, xAI, or CORRAL_AI_URL).
 *
 * The conversation is kept in a neutral form: [{ role: 'user'|'assistant', text, calls?: [{ id, name, args }],
 * results?: [{ id, name, content }] }], converted for each provider. Tools are answered by the host (`tools`), which
 * decides what needs a confirmation; the loop stops after `maxSteps` rounds of tools.
 */

const PROVIDERS = {
  anthropic: { label: 'Anthropic', key: 'ANTHROPIC_API_KEY', model: 'claude-sonnet-5-5' },
  gemini: { label: 'Google Gemini', key: 'GEMINI_API_KEY', model: 'gemini-2.5-flash' },
  openai: { label: 'OpenAI', key: 'OPENAI_API_KEY', model: 'gpt-5', url: 'https://api.openai.com/v1' },
  mistral: { label: 'Mistral', key: 'MISTRAL_API_KEY', model: 'mistral-large-latest', url: 'https://api.mistral.ai/v1' },
  groq: { label: 'Groq', key: 'GROQ_API_KEY', model: 'llama-3.3-70b-versatile', url: 'https://api.groq.com/openai/v1' },
  openrouter: { label: 'OpenRouter', key: 'OPENROUTER_API_KEY', model: 'openrouter/auto', url: 'https://openrouter.ai/api/v1' },
  deepseek: { label: 'DeepSeek', key: 'DEEPSEEK_API_KEY', model: 'deepseek-chat', url: 'https://api.deepseek.com/v1' },
  together: { label: 'Together', key: 'TOGETHER_API_KEY', model: 'meta-llama/Llama-3.3-70B-Instruct-Turbo', url: 'https://api.together.xyz/v1' },
  xai: { label: 'xAI', key: 'XAI_API_KEY', model: 'grok-4', url: 'https://api.x.ai/v1' },
  custom: { label: 'Custom (OpenAI compatible)', key: 'CORRAL_AI_KEY', model: '', url: '' },
};

/** The tools the model may call. */
const TOOLS = [
  { name: 'corral', description: 'Run one command of the Corral command line (without the word corral), e.g. "status", "branch list --repo api", "docs list --repo api", "release info --repo api", "repos bulk fetch api web". Commands that change something are confirmed by the user first. Use "help" to list the commands.', params: { line: { type: 'string', description: 'The command line' } }, required: ['line'] },
  { name: 'read_file', description: 'Read a text file of the workspace (path relative to the workspace folder, e.g. "api/README.md"). At most 200 KB.', params: { path: { type: 'string' } }, required: ['path'] },
  { name: 'list_files', description: 'List the files tracked by git in a repository of the fleet, optionally under a folder.', params: { repo: { type: 'string' }, folder: { type: 'string' } }, required: ['repo'] },
  { name: 'search', description: 'Search a text in the files of a repository (git grep), returns the matching lines.', params: { repo: { type: 'string' }, text: { type: 'string' } }, required: ['repo', 'text'] },
  { name: 'use_skill', description: 'Load the instructions of a skill listed in the context, before doing what it covers.', params: { name: { type: 'string' } }, required: ['name'] },
];

/** Which provider, model, key and URL: corral.ai.json (a former CORRAL_AI_PROVIDER or CORRAL_AI_MODEL still wins until `corral env clean` moves it), then the defaults. `secret(key)` reads stored keys. */
async function settings({ env = {}, ai = null, processEnv = process.env, secret = async () => '' }) {
  const get = k => processEnv[k] || env[k] || '';
  const selected = ai && typeof ai.selected === 'object' ? ai.selected : {};
  let provider = (get('CORRAL_AI_PROVIDER') || Object.keys(selected)[0] || 'anthropic').toLowerCase();
  if (!PROVIDERS[provider]) provider = get('CORRAL_AI_URL') ? 'custom' : 'anthropic';
  const p = PROVIDERS[provider];
  const model = get('CORRAL_AI_MODEL') || selected[provider] || p.model;
  let key = processEnv[p.key] || processEnv.CORRAL_AI_KEY || '', keySource = key ? 'environment' : '';
  if (!key) { key = await secret(provider); if (key) keySource = 'VS Code'; }
  if (!key) { key = env[p.key] || env.CORRAL_AI_KEY || ''; if (key) keySource = 'corral.env'; }
  const url = provider === 'custom' || get('CORRAL_AI_URL') ? get('CORRAL_AI_URL') || p.url : p.url;
  const models = ai && typeof ai.models === 'object' ? ai.models : {};
  return { provider, label: p.label, model, key, keySource, url, models, keyName: p.key };
}

const schemaOf = t => ({ type: 'object', properties: t.params, required: t.required });

// ---- providers: the neutral conversation in, { text, calls } out ----------------------------------------------------

async function post(url, headers, body, fetchImpl) {
  const res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(180000) });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = null; }
  if (!res.ok) throw Error('HTTP ' + res.status + ': ' + (data?.error?.message || data?.message || text.slice(0, 300)));
  return data;
}

async function anthropic(s, system, thread, fetchImpl) {
  const messages = [];
  for (const m of thread) {
    if (m.role === 'user') messages.push({ role: 'user', content: [...(m.results || []).map(r => ({ type: 'tool_result', tool_use_id: r.id, content: r.content })), ...(m.text ? [{ type: 'text', text: m.text }] : [])] });
    else messages.push({ role: 'assistant', content: [...(m.text ? [{ type: 'text', text: m.text }] : []), ...(m.calls || []).map(c => ({ type: 'tool_use', id: c.id, name: c.name, input: c.args }))] });
  }
  const data = await post('https://api.anthropic.com/v1/messages', { 'x-api-key': s.key, 'anthropic-version': '2023-06-01' }, { model: s.model, max_tokens: 4096, system, messages, tools: TOOLS.map(t => ({ name: t.name, description: t.description, input_schema: schemaOf(t) })) }, fetchImpl);
  return { text: (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n'), calls: (data.content || []).filter(b => b.type === 'tool_use').map(b => ({ id: b.id, name: b.name, args: b.input || {} })) };
}

async function openaiLike(s, system, thread, fetchImpl) {
  if (!s.url) throw Error('Set CORRAL_AI_URL (an API compatible with OpenAI) in corral.env.');
  const messages = [{ role: 'system', content: system }];
  for (const m of thread) {
    if (m.role === 'user') { for (const r of m.results || []) messages.push({ role: 'tool', tool_call_id: r.id, content: r.content }); if (m.text) messages.push({ role: 'user', content: m.text }); }
    else messages.push({ role: 'assistant', content: m.text || null, ...(m.calls?.length ? { tool_calls: m.calls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}) });
  }
  const data = await post(s.url.replace(/\/$/, '') + '/chat/completions', { authorization: 'Bearer ' + s.key }, { model: s.model, messages, tools: TOOLS.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: schemaOf(t) } })) }, fetchImpl);
  const msg = data.choices?.[0]?.message || {};
  return { text: msg.content || '', calls: (msg.tool_calls || []).map(c => { let args = {}; try { args = JSON.parse(c.function.arguments || '{}'); } catch { /* left empty */ } return { id: c.id, name: c.function.name, args }; }) };
}

async function gemini(s, system, thread, fetchImpl) {
  const contents = [];
  for (const m of thread) {
    if (m.role === 'user') contents.push({ role: 'user', parts: [...(m.results || []).map(r => ({ functionResponse: { name: r.name, response: { content: r.content } } })), ...(m.text ? [{ text: m.text }] : [])] });
    else contents.push({ role: 'model', parts: [...(m.text ? [{ text: m.text }] : []), ...(m.calls || []).map(c => ({ functionCall: { name: c.name, args: c.args } }))] });
  }
  const data = await post('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(s.model) + ':generateContent', { 'x-goog-api-key': s.key }, { systemInstruction: { parts: [{ text: system }] }, contents, tools: [{ functionDeclarations: TOOLS.map(t => ({ name: t.name, description: t.description, parameters: schemaOf(t) })) }] }, fetchImpl);
  const parts = data.candidates?.[0]?.content?.parts || [];
  return { text: parts.filter(p => p.text).map(p => p.text).join('\n'), calls: parts.filter(p => p.functionCall).map((p, i) => ({ id: 'g' + Date.now() + i, name: p.functionCall.name, args: p.functionCall.args || {} })) };
}

const CALL = { anthropic, gemini };

/**
 * One turn: the model answers, calls tools, gets their results, until it answers without tools.
 * `tools[name](args)` returns a string; `on(event)` receives { type: 'call'|'result'|'text', … } for the screen.
 * Returns the new messages to add to the thread.
 */
async function turn({ settings: s, system, thread, tools, on = () => {}, maxSteps = 10, fetchImpl = fetch }) {
  if (!s.key) throw Error('No key for ' + s.label + ': set it in the Assistant screen (stored by VS Code), or ' + s.keyName + ' in the environment.');
  const ask = CALL[s.provider] || openaiLike;
  const added = [];
  for (let step = 0; step < maxSteps; step++) {
    const r = await ask(s, system, [...thread, ...added], fetchImpl);
    added.push({ role: 'assistant', text: r.text, calls: r.calls });
    if (r.text) on({ type: 'text', text: r.text });
    if (!r.calls.length) return added;
    const results = [];
    for (const c of r.calls) {
      on({ type: 'call', id: c.id, name: c.name, args: c.args });
      let content;
      try { content = String(await (tools[c.name] || (() => { throw Error('Unknown tool: ' + c.name); }))(c.args || {})).slice(0, 60000); }
      catch (e) { content = 'Error: ' + e.message; }
      on({ type: 'result', id: c.id, name: c.name, content: content.slice(0, 2000) });
      results.push({ id: c.id, name: c.name, content });
    }
    added.push({ role: 'user', text: '', results });
  }
  added.push({ role: 'assistant', text: '(stopped after ' + maxSteps + ' rounds of tools)' });
  return added;
}

/** The commands an assistant may run without asking: they only read (anything else is confirmed by the user). */
const READ_ONLY = new Set(['help', 'status', 'repos list', 'repos strays', 'env', 'env state', 'env path', 'vault', 'vault list', 'vault key-status', 'forge', 'branch list', 'release info', 'docs list', 'docs fields', 'docs pack', 'out', 'history', 'script list', 'plugin list', 'skill list', 'doctor']);
function readOnly(line) {
  const cli = require('./cli.cjs');
  let tokens; try { tokens = cli.tokenize(String(line).trim()); } catch { return false; }
  if (tokens[0] === 'corral') tokens = tokens.slice(1);
  const c = cli.match(tokens);
  if (!c) return true; // unknown: Corral only answers that it does not exist
  const name = c.words.join(' ');
  if (name === 'conform') return !tokens.includes('--fix');
  if (name === 'theme' || name === 'style') return tokens.length === 1;
  return READ_ONLY.has(name);
}

module.exports = { PROVIDERS, TOOLS, settings, turn, readOnly, READ_ONLY };
