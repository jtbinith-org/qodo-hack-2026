// heap2, the app restyled to match the website (owner, 29 Nov), part 1: the look. Rounded-rectangle buttons
// instead of capsules, Anton capitals on the bar, softer cards, see-through bars, the website's picture for an
// empty heap, and pop-ups centred on wider screens
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const css = (html.match(/<style>([\s\S]*?)<\/style>/) || [, ''])[1];
const POPUPS = ['mapbox', 'askbox', 'keysbox', 'peoplebox', 'personbox', 'checkbox', 'warnbox', 'blockbox', 'leavebox', 'lostbox', 'sharebox', 'textbox', 'previewbox', 'kindbox',
  'arrangebox', 'movebox', 'pairbox', 'rejoinbox', 'hostbox', 'endbox', 'unsavedbox', 'sendbox', 'reviewbox', 'menubox', 'invitebox', 'deckacts'];

test('no capsule buttons: every 999px corner is a rounded rectangle now, except the join strips', () => {
  const round = [...css.matchAll(/([^{}\n]+)\{[^}]*border-radius: 999px/g)].map((m) => m[1].trim());
  assert.deepEqual(round, ['#joinmode .strip']);
});

test('the bar speaks Anton capitals, the cards are softer and the bars are see-through', () => {
  assert.match(css, /#bar label, #bar button \{ font: 400 21px\/1 var\(--display\); text-transform: uppercase;/);
  assert.match(css, /\.card \{ border-radius: 16px; \}/);
  assert.match(css, /#top \{ background: color-mix\(in srgb, var\(--paper\) 94%, transparent\); backdrop-filter: blur\(8px\);/);
  assert.match(css, /#bar \{ background: color-mix\(in srgb, var\(--paper\) 94%, transparent\); backdrop-filter: blur\(8px\);/);
});

test('an empty heap shows the website’s two phones with a photo crossing; name pills are rounded rectangles', () => {
  assert.match(css, /#empty i \{[^}]*background: url\(img\/tile-drag\.png\) center \/ contain no-repeat;/);
  assert.match(html, /rr\(ctx, x - w \/ 2, y - h \/ 2, w, h, 7\);/);
});

test('from 700px up every pop-up opens centred, fully rounded, with no handle', () => {
  for (const id of POPUPS) assert.match(html, new RegExp(`<div id="${id}" class="pop" hidden>`), id);
  assert.match(css, /@media \(min-width: 700px\) \{\s*\.pop \{ align-items: center !important; padding: 24px; box-sizing: border-box; \}/);
  assert.match(css, /\.pop \.sheet \{ border-radius: 22px !important; border-bottom: 2px solid var\(--ink\) !important;/);
  assert.match(css, /\.pop \.handle \{ display: none !important; \}/);
  assert.match(css, /\.pop:not\(\[hidden\]\) \.sheet \{ animation: pop-in/);
  assert.match(css, /@media \(min-width: 700px\) and \(prefers-reduced-motion: reduce\) \{ \.pop:not\(\[hidden\]\) \.sheet, \.pop\.out \.sheet \{ animation: none !important; \} \}/);
});

test('on a narrow phone the bar’s two buttons shrink to fit instead of running off the screen (Qodo on #190)', () => {
  assert.match(css, /#bar label, #bar button \{ min-width: 0; overflow: hidden; text-overflow: ellipsis; \}/);
  assert.match(css, /@media \(max-width: 380px\) \{ #bar label, #bar button \{ font-size: 17px; padding: 13px 12px 12px; \} \}/);
});
