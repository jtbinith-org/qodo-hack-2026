// Qodo's review of #194: the fixes for all 4 findings
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');

test('1: tiny tiles in a crowded heap still draw: no negative sizes or corners', () => {
  assert.match(html, /function rr\(ctx, x, y, w, h, r\) \{\n  w = Math\.max\(0, w\); h = Math\.max\(0, h\); r = Math\.max\(0, Math\.min\(r, w \/ 2, h \/ 2\)\);/);
  assert.match(html, /if \(t\.w < 14 \|\| t\.h < 14\) \{ g\.fillStyle = mine \? T\.ink : lit \? T\.mid : T\.paper; g\.strokeStyle = T\.ink; g\.lineWidth = 1; g\.fillRect\(t\.x, t\.y, t\.w, t\.h\); g\.strokeRect\(t\.x, t\.y, t\.w, t\.h\); return t\.h; \}/);
  assert.match(html, /if \(lw > 8 && lh \+ 8 <= H\) \{/, 'a name label only where it fits, across and up and down');
});

test('2: the open map redraws when the window changes size', () => {
  assert.match(html, /addEventListener\('resize', \(\) => \{ if \(!\$\('mapbox'\)\.hidden\) drawMap\(\$\('mapcv'\)\); \}\);/);
});

test('3: the M shortcut opens the map, as it says', () => {
  assert.match(html, /if \(act === 'map'\) openMap\(\);/);
});

test('4: the full map redraws once the heap a has loaded', () => {
  assert.match(html, /o\.path = new Path2D\([\s\S]{0,80}\); if \(!\$\('mapbox'\)\.hidden\) drawMap\(\$\('mapcv'\)\);/);
});

test('5: the corner map redraws when the screen scale changes', () => {
  assert.match(html, /\$\('minicv'\)\.clientHeight, devicePixelRatio, !!MAP_A\.path[,\]]/);
});
