/**
 * Produce an artifact-ready copy of the site.
 *
 * Claude Artifacts wrap the page you publish in their own document skeleton,
 * so the published entry file must not carry <!doctype>, <html>, <head> or
 * <body> of its own. Everything else ships unchanged.
 *
 *   node tools/build-artifact.mjs            -> writes ./dist/
 */

import { readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';

const root = dirname(new URL('.', import.meta.url).pathname);
const out = join(root, 'dist');

mkdirSync(join(out, 'src'), { recursive: true });

const html = readFileSync(join(root, 'index.html'), 'utf8');
const head = html.slice(html.indexOf('<head>') + 6, html.indexOf('</head>'));
const body = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>'));

// Keep <title>, <meta name="description">, the font links, the import map and
// the stylesheet link; drop charset/viewport, which the wrapper supplies.
const keep = head
  .split('\n')
  .filter((l) => !/<meta charset|name="viewport"/.test(l))
  .join('\n')
  .trim();

writeFileSync(
  join(out, 'index.html'),
  `<meta name="claude:viewport-fit-sides" content="cover">\n${keep}\n${body.trim()}\n`
);

copyFileSync(join(root, 'styles.css'), join(out, 'styles.css'));

mkdirSync(join(out, 'assets'), { recursive: true });
for (const f of readdirSync(join(root, 'assets'))) {
  copyFileSync(join(root, 'assets', f), join(out, 'assets', f));
}
for (const f of readdirSync(join(root, 'src'))) {
  copyFileSync(join(root, 'src', f), join(out, 'src', f));
}

console.log('dist/ written:', readdirSync(out).join(', '), '+ src/*.js');
