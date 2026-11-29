// Qodo's review of #182: the fixes for all 6 findings
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const at = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const js = at('web/site.js'), app = at('web/index.html'), dev = at('tests/two-browser.mjs');

test('1: Skip to content moves keyboard focus to the page’s main content', () => {
  assert.match(js, /if \(id === 'main'\) \{ const m = \$\('main'\); m\.setAttribute\('tabindex', '-1'\); m\.focus\(\{ preventScroll: true \}\); \}/);
});

test('2, 6: the device check uses the home page’s own buttons and checks the home screen really shows', () => {
  assert.doesNotMatch(dev, /click\('#new'/);
  assert.match(dev, /cards: document\.getElementById\('s-home'\)\?\.hidden === false && !!document\.getElementById\('heapsite'\)\?\.shadowRoot\?\.getElementById\('herostart'\)/);
  assert.match(dev, /document\.getElementById\('s-home'\)\?\.hidden === false && !!document\.getElementById\('heapsite'\)\?\.shadowRoot\?\.getElementById\('herostart'\), null, 10000\)/);
});

test('3: the 3D scenes are let go while you are in a heap, and come back on the home screen', () => {
  assert.match(js, /function sleep\(\) \{[\s\S]*?f\.src = 'about:blank'/, 'their WebGL goes with the frame');
  assert.match(js, /function wake\(\) \{[\s\S]*?f\.src = f\.dataset\.src/);
  assert.match(js, /new MutationObserver\(\(\) => \(away\(\) \? sleep\(\) : wake\(\)\)\)\.observe\(scroller, \{ attributes: true, attributeFilter: \['hidden'\], subtree: true \}\)/);
  assert.match(js, /if \(g !== gen\) return;   \/\/ put to sleep: this loop ends/);
});

test('4: if the home page can’t load, plain Start a heap and Join with a code show instead', () => {
  assert.match(js, /if \(!res\.ok\) throw new Error\('site\.html ' \+ res\.status\);/);
  assert.match(app, /\.catch\(\(e\) => \{ console\.warn\('heap: the home page did not load', e\); \$\('choose'\)\.hidden = false; \}\)/);
  assert.match(app, /<button type="button" id="new" class="card solid"><span><b>Start a heap<\/b><small>You get a code to share<\/small><\/span><\/button>/);
  assert.match(app, /<button type="button" id="joinwith" class="card join"><span><b>Join with a code<\/b><small>Someone nearby has one<\/small><\/span><\/button>/);
});

test('5: the tab and link previews say heap, as the home page does', () => {
  assert.match(app, /<title>heap · share side by side<\/title>/);
  assert.match(app, /<meta name="description" content="Put phones, tablets and laptops next to each other\. Drag a photo across, it lands on theirs\.">/);
});
