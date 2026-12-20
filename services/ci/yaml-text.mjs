/** The few YAML spellings the generated files need, kept in one place. */
/** A value as plain YAML text when that is safe, else JSON-quoted. */
export const plain = (v) => (typeof v === 'string' && /^[A-Za-z0-9_./@=+,%][A-Za-z0-9_./@=+,% -]*$/.test(v) && !/^(true|false|null|yes|no|~|\d+(\.\d+)?)$/i.test(v) && !/ $/.test(v) ? v : JSON.stringify(v));
export const scalar = (v) => (typeof v === 'boolean' || typeof v === 'number' ? String(v) : plain(v));
export const yamlText = plain;
/** `key: text`, or a literal block when the text has several lines. */
export const block = (indent, key, text) => /\n/.test(text) ? [`${indent}${key}: |`, ...text.replace(/\n+$/, '').split('\n').map((l) => `${indent}  ${l}`)] : [`${indent}${key}: ${yamlText(text)}`];
