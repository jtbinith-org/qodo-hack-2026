// heap2 part 6 (owner, 29 Nov): the snap when screens join. My heap bumps toward the joined edge and settles, the
// edge flashes with two rings, two short clicks and a buzz; on the map the other screen slides the last bit in.
// Reduced motion keeps the line and the click, without the bump or the slide
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const frame = (html.match(/function frame\(\) {([\s\S]*?)\n}\nframe\(\);/) || [, ''])[1];

test('a join on this screen, or a move that joins it, snaps', () => {
  assert.match(html, /toast\(`Joined with \$\{other\}, \$\{SIDE\[mine \? d\.edgeA : d\.edgeB\]\}`\); snapJoin\(mine \? d\.edgeA : d\.edgeB, mine \? d\.b : d\.a\);/);
  assert.match(html, /function movedNote\(d\) \{[\s\S]*?snapJoin\(j\.a === id \? j\.edgeA : j\.edgeB, j\.a === id \? j\.b : j\.a\);\n\}/);
});

test('the bump, the flash and the slide; reduced motion skips the movement', () => {
  assert.match(html, /function snapJoin\(side, other\) \{/);
  assert.match(html, /navigator\.vibrate\?\.\(\[14, 50, 22\]\)/);
  assert.match(html, /function snapBump\(\) \{ const k = snapK\(\); if \(k >= 1 \|\| reduceMotion\.matches\) return \[0, 0\];/);
  assert.match(frame, /\[bx, by\] = snapBump\(\);/);
  assert.match(frame, /ctx\.translate\(-mx \+ bx, -my \+ by\);/);
  assert.match(frame, /drawSnap\(ctx\);/);
  assert.match(html, /function snapTile\(t\) \{ const k = snapK\(\); if \(!snap \|\| k >= 1 \|\| t\.id !== snap\.other \|\| reduceMotion\.matches\) return;/);
  assert.match(html, /for \(const t of tiles\) snapTile\(t\);/);
});

test('no design-check hook is left in', () => {
  assert.doesNotMatch(html, /snaptest|__snapTest/);
});

test('while a screen snaps in, the maps redraw every frame so the slide shows', () => {
  const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  assert.match(html, /function miniLoop\(now\) \{ requestAnimationFrame\(miniLoop\); const snapping = !!snap && snapK\(\) < 1;\n  if \(snapping && !\$\('mapbox'\)\.hidden && !mapDrag && !mapPlan\) drawMap\(\$\('mapcv'\)\);[^\n]*\n  if \(!net \|\| \(!snapping && now - miniT < 250\)\) return; miniT = now;/);
  assert.match(html, /if \(sig === miniSig && !snapping\) return; miniSig = sig;/);
});
