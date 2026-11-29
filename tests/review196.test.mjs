// Qodo's review of #196 (the snap)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');

test('1: taps and drops on the map use the same slid-in places that are drawn', () => {
  assert.match(html, /function tilesFor\(cv, lay = layout\) \{ const ts = tilesAt\(cv, lay\); for \(const t of ts\) snapTile\(t\); return ts; \}/);
  assert.match(html, /function tilesAt\(cv, lay\) \{/);
  assert.doesNotMatch(html, /\n  for \(const t of tiles\) snapTile\(t\);\n/, 'drawMap no longer shifts them a second time');
});

test('2: the join clicks are unlocked by a tap, so iPhones play them too', () => {
  assert.match(html, /const snapAudio = \(\) => snapJoin\.ac \|\| \(snapJoin\.ac = new \(window\.AudioContext \|\| window\.webkitAudioContext\)\(\)\);/);
  assert.match(html, /function unlockSnap\(\) \{ try \{ const ac = snapAudio\(\); if \(ac\.state === 'suspended'\) ac\.resume\(\); else if \(ac\.state === 'running'\) removeEventListener\('pointerdown', unlockSnap, true\); \} catch \{\} \}\naddEventListener\('pointerdown', unlockSnap, true\);/);
  assert.match(html, /const ac = snapAudio\(\), t = ac\.currentTime; if \(ac\.state === 'suspended'\) ac\.resume\(\);/);
});
