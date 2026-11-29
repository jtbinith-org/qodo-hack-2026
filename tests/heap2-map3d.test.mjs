// heap2 part 5 (owner, 29 Nov): the map's screens as the website's 3D devices. map3d.js draws them with three.js
// (loaded only when the map is first drawn); rowTiles lays them out; without WebGL the 2D drawing stays
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { rowTiles } from '../web/map.js';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const m3 = readFileSync(new URL('../web/map3d.js', import.meta.url), 'utf8');

test('rowTiles: my group as it sits, the screens apart in rows beside it, everything inside the box', () => {
  const sz = { me: { w: 1280, h: 800 }, b: { w: 390, h: 844 }, c: { w: 390, h: 844 }, d: { w: 820, h: 1180 } };
  const lay = { group: { me: 'g', b: 'g' }, pos: { me: [0, 0], b: [1280, 0] } };
  const box = { w: 600, h: 260 }, ts = rowTiles(Object.keys(sz), lay, sz, 'me', box);
  assert.equal(ts.length, 4);
  assert.deepEqual(ts.filter((t) => t.joined).map((t) => t.id).sort(), ['b', 'me']);
  for (const t of ts) { assert.ok(t.x >= 0 && t.y >= 0 && t.x + t.w <= box.w + 1e-6, t.id); }
  const [me, b] = ['me', 'b'].map((k) => ts.find((t) => t.id === k));
  assert.ok(Math.abs(b.x - (me.x + me.w)) < 1e-6, 'joined screens touch as they do on the heap');
  assert.ok(ts.filter((t) => !t.joined).every((t) => t.x >= me.x + me.w + b.w), 'the ones apart sit beside the group');
  assert.deepEqual(rowTiles(['me'], { group: {}, pos: {} }, { me: { w: 1280, h: 800 } }, 'me', { w: 10, h: 2 }).length > 0, true, 'even a tiny box gets something');
});

test('map3d.js draws with the vendored three.js and lets go of what it drew before', () => {
  assert.match(m3, /^import \* as THREE from '\.\/scenes\/vendor\/three\.module\.js';/m);
  assert.ok(existsSync(new URL('../web/scenes/vendor/three.module.js', import.meta.url)));
  assert.match(m3, /export function render3d\(tiles, W, H, \{ dpr = 1, a = null \} = \{\}\)/);
  assert.match(m3, /function dispose\(\) \{[\s\S]*?geometry\?\.dispose\(\)[\s\S]*?map\?\.dispose\(\)/);
  assert.match(m3, /if \(next !== sig\) \{ sig = next; dispose\(\); build\(tiles, W, H\); \}/);
});

test('three.js loads only when needed, and the 2D map stays if it can’t', () => {
  assert.match(html, /const MAP3D = \{ render: null, anchors: \[\], tried: false \};/);
  assert.match(html, /if \(!MAP3D\.tried\) \{ MAP3D\.tried = true; import\('\.\/map3d\.js'\)\.then\(\(m\) => \{ MAP3D\.render = m\.render3d;[^}]*\}\)\.catch\(\(e\) => console\.warn\('heap: 3D map unavailable', e\)\); \}/);
  assert.match(html, /if \(MAP3D\.render\) \{   \/\/ the website's 3D devices/);
  assert.match(html, /try \{[\s\S]{0,400}MAP3D\.render\(tiles\.map/, 'a WebGL failure drops back to 2D');
  assert.match(html, /\} catch \(e\) \{ MAP3D\.render = null; console\.warn\('heap: 3D map failed, drawing in 2D', e\); return drawMap\(cv, hot, lay, drag\); \}/);
});

test('the maps redraw in 3D as soon as the 3D devices have loaded', () => {
  const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  assert.match(html, /devicePixelRatio, !!MAP_A\.path, !!MAP3D\.render\]\)/, 'the corner panel notices 3D arriving');
  assert.match(html, /MAP3D\.render = m\.render3d; if \(!\$\('mapbox'\)\.hidden\) drawMap\(\$\('mapcv'\)\);/, 'an open full map redraws');
});
