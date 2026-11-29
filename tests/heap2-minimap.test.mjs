// heap2 part 4 (owner, 29 Nov): the map. On a laptop a corner panel shows the screens, on by default; the Map
// button switches it, and it remembers. The panel or Arrange opens the full map. Screens are drawn like the
// website's devices; phones keep Map opening the sheet
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const css = (html.match(/<style>([\s\S]*?)<\/style>/) || [, ''])[1];

test('a corner panel with the screens, a count and Arrange', () => {
  assert.match(html, /<aside id="minimap" hidden aria-label="Map of the screens"><div class="mmhead"><b>Screens<\/b><span id="mmcount"><\/span><button type="button" id="mmopen">Arrange<\/button><\/div><canvas id="minicv"><\/canvas><\/aside>/);
  assert.match(css, /#minimap \{ position: fixed; right: 20px; bottom: 20px;/);
  assert.match(css, /#minimap\[hidden\] \{ display: none; \}/);
});

test('Map switches the panel on a laptop and remembers; on a phone it opens the map as before', () => {
  assert.match(html, /let miniOn = (?:\(\(\) => \{ try \{ return )?localStorage\.getItem\('heap-minimap'\) !== 'off'/);
  assert.match(html, /\$\('mapbtn'\)\.onclick = \(\) => \{ if \(!WIDE\.matches\) return openMap\(\); miniOn = !miniOn;/);
  assert.match(html, /\$\('mapbtn'\)\.setAttribute\('aria-pressed', WIDE\.matches \? String\(miniOn\) : 'false'\)/);
  assert.match(html, /\$\('mmopen'\)\.onclick = openMap; \$\('minicv'\)\.onclick = openMap;/);
  assert.match(css, /#top #mapbtn\[aria-pressed="true"\] \{ background: var\(--ink\); color: var\(--paper\); \}/);
});

test('the panel draws only while it shows, a few times a second', () => {
  assert.match(html, /function miniLoop\(now\) \{ requestAnimationFrame\(miniLoop\);[\s\S]{0,200}?if \(!net \|\| \(!snapping && now - miniT < 250\)\) return; miniT = now;\s*if \(!showMini\(\)\) return;/);
});

test('screens on the map are drawn like the website’s devices; the full map is bigger on wider screens', () => {
  assert.match(html, /function drawDevice\(g, t, kind, mine, lit\) \{/);
  assert.match(html, /const H = drawDevice\(g, t, kind, mine, lit\);/);
  assert.match(css, /@media \(min-width: 700px\) \{ #mapbox \.sheet \{ width: min\(860px, calc\(100vw - 48px\)\) !important; \} #mapcv \{ height: min\(420px, 48vh\); \} \}/);
});

test('the map leaves room round each device and centres the arrangement', () => {
  assert.match(html, /const pad = 14, top = 8, below = \(t\) => t\.y \+ t\.h \+ Math\.min\(t\.w, t\.h\) \* 0\.08;/);
  assert.match(html, /while \(ts\.length && Math\.max\(\.\.\.ts\.map\(below\)\) > r\.height - top - 6 && k > 0\.4\);/, 'smaller until the bottom of every device shows');
});

test('the corner panel redraws only when its screens, their places or its size have changed', () => {
  assert.match(html, /const sig = JSON\.stringify\(\[mapSizes\(\), layout\.pos, layout\.group, \$\('minicv'\)\.clientWidth, \$\('minicv'\)\.clientHeight, devicePixelRatio, !!MAP_A\.path, !!MAP3D\.render\]\);\s*if \(sig === miniSig && !snapping\) return; miniSig = sig;/);
});
