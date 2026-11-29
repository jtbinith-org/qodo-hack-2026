// The name and code boxes have one border that thickens while you type, no second ring; heap's icon is the
// heap a in paper white on a charcoal square, in the tab and on a phone's home screen (owner, 29 Nov)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const css = (html.match(/<style>([\s\S]*?)<\/style>/) || [, ''])[1];

test('a text box has one border: 2px, then 4px with a white fill while you type, and no outline ring', () => {
  // 2px more ink all round is a clear focus change (Qodo on #187); the code's hidden input keeps its own rule, the boxes over it show focus
  assert.match(css, /#nf input:focus-visible \{ outline: none; border-width: 4px; padding: 12px 14px; background: var\(--field\); \}/);
  assert.doesNotMatch(css, /#f input:focus-visible[^{]*\{ outline: none/);
  assert.match(css, /--field: #FFFFFF;/);
  assert.doesNotMatch(css, /#f input:focus-visible, #nf input:focus-visible, #lobby \.back:focus-visible \{ outline: 3px/);
});

test('the icon: the heap a on a charcoal square, as an SVG for the tab and a PNG for the home screen', () => {
  const svg = readFileSync(new URL('../web/img/icon.svg', import.meta.url), 'utf8');
  assert.match(svg, /<rect width="164" height="164" rx="36" fill="#382A2B"\/>/);
  const a = readFileSync(new URL('../web/img/a.svg', import.meta.url), 'utf8').match(/ d="([^"]+)"/)[1];
  assert.ok(svg.includes(a), 'the same a as the wordmark');
  assert.match(svg, /fill="#F6F3F2" fill-rule="evenodd"/);
  assert.ok(existsSync(new URL('../web/img/icon-180.png', import.meta.url)));
  assert.match(html, /<link rel="icon" href="img\/icon\.svg" type="image\/svg\+xml">/);
  assert.match(html, /<link rel="apple-touch-icon" href="img\/icon-180\.png">/);
});
