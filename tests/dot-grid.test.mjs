// The same dot grid as the website everywhere (owner, 29 Nov): behind the lobby and the setup steps, and on the
// heap itself, where it is drawn in the shared space so the dots line up across joined screens
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const site = readFileSync(new URL('../web/site.html', import.meta.url), 'utf8');
const css = (html.match(/<style>([\s\S]*?)<\/style>/) || [, ''])[1];
const frame = (html.match(/function frame\(\) {([\s\S]*?)\n}\nframe\(\);/) || [, ''])[1];
const GRID = 'radial-gradient(var(--line) 1.3px, transparent 1.4px) 0 0 / 24px 24px';

test('the lobby and every setup step have the website’s dot grid', () => {
  assert.ok(site.includes(GRID), 'the website’s grid, as it is there');
  assert.match(css, /--dots: var\(--paper\) radial-gradient\(var\(--line\) 1\.3px, transparent 1\.4px\) 0 0 \/ 24px 24px;/);
  assert.match(css, /#lobby \{[^}]*background: var\(--dots\);/);
  assert.match(css, /#lobby \.step \{[^}]*background: var\(--dots\);/);
});

test('the heap is drawn on the same grid, in the shared space, instead of the faint wavy lines', () => {
  assert.doesNotMatch(frame, /Math\.sin\(y\) \* 4/, 'no wavy lines');
  assert.match(frame, /ctx\.fillStyle = dotGrid\(\); ctx\.fillRect\(mx, my, W, H\);   \/\/ in world space: the dots line up across joined screens/);
  assert.match(html, /const DOT_GAP = 24, DOT_R = 1\.3;   \/\/ as the website's grid/);
  assert.match(html, /function dotGrid\(\) \{[\s\S]*?createPattern\(/);
});

test('the heap’s grid repeats every 24 CSS px exactly, at any zoom, so it never drifts from the website’s (Qodo on #185)', () => {
  assert.match(html, /const k = c\.width \/ DOT_GAP;   \/\/ tile pixels per CSS px, after rounding/);
  assert.match(html, /dotTile\.setTransform\(new DOMMatrix\(\)\.scale\(1 \/ k\)\);/);
});
