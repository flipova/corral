'use strict';

const fs = require('node:fs/promises');
const { inside } = require('./project.cjs');
const { exportDocument, safeDestination } = require('./migration.cjs');

const TARGETS = Object.freeze({ fr: 'FR', en: 'EN-GB', de: 'DE', es: 'ES', it: 'IT', pt: 'PT-PT', nl: 'NL', ja: 'JA', zh: 'ZH-HANS' });

async function translationPlan(root, sources, source, target) {
  if (!Object.hasOwn(TARGETS, source) || !Object.hasOwn(TARGETS, target) || source === target) {
    throw Error('Choose two different supported languages.');
  }
  const i18n = await import('../services/docs-translation.mjs');
  const docs = await import('../services/docs-core.mjs');
  const renderer = await import('../services/docs-render.mjs');
  const name = 'documentation/i18n/' + target + '.json';
  const file = await safeDestination(root, name);
  const current = await fs.readFile(file, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  const cache = current ? JSON.parse(current) : { version: 1, source, target, provider: 'deepl', entries: {} };
  if (cache.version !== 1 || cache.source !== source || cache.target !== target || !cache.entries || Array.isArray(cache.entries)) {
    throw Error('The translation cache does not match these languages.');
  }
  const items = new Map();
  for (const document of sources) {
    const body = await exportDocument(root, document, 'public');
    const sourceText = await fs.readFile(await inside(root, document), 'utf8');
    const info = renderer.coverMeta(docs.blocksOf(docs.parseDocument(sourceText).items)
      .filter(block => !block.extra.audience || block.extra.audience === 'public'));
    const title = docs.redact(info.title || /^#\s+(.+)$/m.exec(body)?.[1] || '', 'public');
    for (const item of [...i18n.applyMarkdown(body, cache).missing, ...i18n.applyString(title, cache).missing]) {
      if (docs.findLeaks(item.src, 'public').length) throw Error('A potentially private segment cannot be sent for translation.');
      items.set(item.key, item);
    }
  }
  return { path: name, current, cache, source, target, items: [...items.values()] };
}

async function generateTranslations(plan, apiKey, request = fetch) {
  if (typeof apiKey !== 'string' || /[\s\x00-\x1f]/.test(apiKey) || !apiKey) throw Error('Enter a DeepL API key.');
  const url = apiKey.endsWith(':fx') ? 'https://api-free.deepl.com/v2/translate' : 'https://api.deepl.com/v2/translate';
  const { protect, restore } = await import('../services/docs-translation.mjs');
  const { findLeaks } = await import('../services/docs-core.mjs');
  const prepared = plan.items.map(item => ({ ...item, ...protect(item.src) }));
  const cache = structuredClone(plan.cache);
  for (let cursor = 0; cursor < prepared.length;) {
    const group = [];
    let bytes = 0;
    while (cursor < prepared.length && group.length < 40) {
      const item = prepared[cursor];
      const size = Buffer.byteLength(JSON.stringify(item.xml), 'utf8') + 50;
      if (size > 90000) throw Error('A translation segment exceeds the request limit.');
      if (bytes + size > 90000) break;
      bytes += size;
      group.push(item);
      cursor++;
    }
    const response = await request(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { Authorization: 'DeepL-Auth-Key ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: group.map(item => '<text>' + item.xml + '</text>'),
        source_lang: TARGETS[plan.source].split('-')[0], target_lang: TARGETS[plan.target],
        tag_handling: 'xml', ignore_tags: ['x'], split_sentences: 'nonewlines', preserve_formatting: true,
      }),
    });
    if (!response.ok) throw Error('DeepL returned HTTP ' + response.status + '.');
    const result = await response.json();
    if (result.translations?.length !== group.length) throw Error('Unexpected translation response.');
    for (const [index, item] of group.entries()) {
      const text = /^<text>([\s\S]*)<\/text>$/.exec(result.translations[index].text?.trim())?.[1];
      if (text === undefined) throw Error('The provider changed the protected translation structure.');
      let translated;
      try { translated = restore(text, item.tokens); } catch { throw Error('The provider changed a protected reference.'); }
      if (findLeaks(translated, 'public').length) throw Error('The translated segment contains a potentially private value.');
      cache.entries[item.key] = { src: item.src, tgt: translated };
    }
  }
  return { path: plan.path, current: plan.current, content: JSON.stringify(cache, null, 2) + '\n' };
}

module.exports = { TARGETS, translationPlan, generateTranslations };
