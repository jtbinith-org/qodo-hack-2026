// Qodo's review of #195 (the 3D map)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const m3 = readFileSync(new URL('../web/map3d.js', import.meta.url), 'utf8');

test('1: every device face stays on its tile, so a tap on what shows hits it', () => {
  assert.match(m3, /const z0 = \(t\.lit \|\| t\.front \? 0\.02 : 0\) \+ i \* 0\.004;/);
});

test('2: the 3D map uses the page\'s heap a, so it redraws when the a arrives', () => {
  assert.doesNotMatch(m3, /fetch\(/, 'no second fetch of the a');
  assert.match(m3, /export function render3d\(tiles, W, H, \{ dpr = 1, a = null \} = \{\}\) \{\n  A = a;/);
  assert.match(html, /\{ dpr: d, a: MAP_A\.path \}/);
});

test('4: if 3D fails, the map is drawn again in the 2D layout that taps use', () => {
  assert.match(html, /catch \(e\) \{ MAP3D\.render = null; console\.warn\('heap: 3D map failed, drawing in 2D', e\); return drawMap\(cv, hot, lay, drag\); \}/);
});

test('5: a lost graphics context counts as a failure, so the 2D map takes over', () => {
  assert.match(m3, /if \(renderer\.getContext\(\)\.isContextLost\(\)\) throw new Error\('WebGL context lost'\);/);
});
