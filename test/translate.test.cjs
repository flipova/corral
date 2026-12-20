const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { translationPlan, generateTranslations } = require('../core/translate.cjs');

test('translates public missing segments and preserves protected references', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-translate-'));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  await fs.writeFile(path.join(root, 'ARCH-001_intro.md'), [
    '<!-- corral:section:start id="public" -->', '# Hello', 'Hello `protected-code`.', '<!-- corral:section:end id="public" -->',
    '<!-- corral:section:start id="private" type="cover" audience="internal" -->', 'Private text.',
    '| **Titre** | Private cover title |', '| **Title** | Private cover title |', '<!-- corral:section:end id="private" -->',
  ].join('\n'));
  const plan = await translationPlan(root, ['ARCH-001_intro.md'], 'en', 'fr');
  const generated = await generateTranslations(plan, 'fixture:fx', async (url, init) => {
    assert.equal(url, 'https://api-free.deepl.com/v2/translate');
    assert.equal(init.redirect, 'error');
    assert.doesNotMatch(init.body, /Private text|Private cover title|protected-code/);
    const { text } = JSON.parse(init.body);
    return Response.json({ translations: text.map(input => ({ text: input.replaceAll('Hello', 'Bonjour') })) });
  });
  assert.match(generated.content, /Bonjour `protected-code`/);
  assert.doesNotMatch(generated.content, /Private text|Private cover title|fixture:fx/);
});
