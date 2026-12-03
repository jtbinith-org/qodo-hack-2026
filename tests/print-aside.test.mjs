// Qodo on #271: a holder's announce that comes while its owner still looks present here is refused (printFrom)
// but kept aside, capped by LIMITS.asidePrints and dropped after LIMITS.asideMs. Once this device's presence
// shows the owner gone, it goes through every check again and is accepted
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as check from '../web/check.js';

const { LIMITS } = check;
const CAP = LIMITS.asidePrints ?? 500, MS = LIMITS.asideMs ?? 60000;   // the values the first test checks
const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const clock = () => { let t = 0; const now = () => t; now.at = (ms) => { t = ms; }; return now; };
const pidOf = (i) => i.toString(16).padStart(16, '0');
const print = (o = {}) => ({ t: 'print', pid: pidOf(1), owner: 'A', anchor: 'A', name: 'IMG_1.jpeg', type: 'image/jpeg', size: 10,
  sha: 'a'.repeat(64), x: 1, y: 2, w: 150, h: 150, rot: 0, holders: ['A', 'B'], ...o });
const here = (...ids) => (k) => ids.includes(k);
const make = (now) => check.printsAside?.(now) ?? { keep: () => 'printsAside is missing', take: () => ['printsAside is missing'] };

test('the limits are named: at most LIMITS.asidePrints (500) prints aside, each for LIMITS.asideMs (60 s)', () => {
  assert.equal(LIMITS.asidePrints, 500);
  assert.equal(LIMITS.asideMs, 60000);
});
test('a holder’s announce refused because the owner still looks present is kept, and accepted once the owner is gone', () => {
  const aside = make(clock()), m = print();
  assert.equal(aside.keep(m, 'B', here('A', 'B', 'C')), true);
  assert.deepEqual(aside.take(here('A', 'B', 'C')), [], 'the owner still looks present: it stays aside');
  assert.deepEqual(aside.take(here('B', 'C')), [{ from: 'B', m }], 'presence shows the owner gone');
  assert.deepEqual(aside.take(here('B', 'C')), [], 'given back once only');
});
test('nothing else is kept aside', () => {
  const aside = make(clock()), all = here('A', 'B', 'C');
  assert.equal(aside.keep(print(), 'A', all), false, 'the owner’s own announce isn’t refused, so isn’t kept');
  assert.equal(aside.keep(print({ holders: ['A'] }), 'B', all), false, 'the sender doesn’t list itself as a holder');
  assert.equal(aside.keep(print(), 'B', here('B', 'C')), false, 'the owner is already gone: printFrom would have accepted it');
  assert.equal(aside.keep(print({ sha: 'nope' }), 'B', all), false, 'a malformed print');
  assert.equal(aside.keep(print(), 'B', all), true);
  assert.equal(aside.keep(print(), 'D', all), false, 'one per print: the first holder’s');
});
test('at most LIMITS.asidePrints at once; when full a new one is refused, never pushing one out', () => {
  const aside = make(clock()), all = here('A', 'B');
  for (let i = 0; i < CAP; i++) assert.equal(aside.keep(print({ pid: pidOf(i) }), 'B', all), true, String(i));
  assert.equal(aside.keep(print({ pid: pidOf(CAP) }), 'B', all), false);
  assert.equal(aside.take(here('B')).length, CAP);
});
test('a print kept aside longer than LIMITS.asideMs is dropped, and its place is free again', () => {
  const now = clock(), aside = make(now), all = here('A', 'B');
  for (let i = 0; i < CAP; i++) aside.keep(print({ pid: pidOf(i) }), 'B', all);
  now.at(MS);
  assert.equal(aside.keep(print({ pid: pidOf(CAP) }), 'B', all), true, 'the old ones went');
  assert.deepEqual(aside.take(here('B')).map((h) => h?.m?.pid), [pidOf(CAP)]);
});
test('a returning owner: its print stays aside while it is back, and is accepted if it leaves again in time', () => {
  const now = clock(), aside = make(now);
  aside.keep(print(), 'B', here('A', 'B'));
  now.at(1000); assert.deepEqual(aside.take(here('A', 'B')), [], 'back (or never gone here): the owner announces it itself');
  now.at(2000); assert.equal(aside.take(here('B')).length, 1, 'gone again: the holder’s announce stands');
});
test('onMessage keeps a refused holder’s print aside, and presence changes give it back through onMessage', () => {
  assert.match(html, /if \(m\.t === 'print'\) \{\n    if \(prints\.has\(m\.pid\) \|\| prints\.size >= LIMITS\.prints \|\| !validPrint\(m\) \|\| refused\(m\.name, m\.type\)\) return;[^\n]*\n    if \(!printFrom\(m, from, inRoomNow\)\) \{ aside\.keep\(m, from, inRoomNow\); return; \}/);
  assert.match(html, /const aside = printsAside\(\);/);
  assert.match(html, /const inRoomNow = \(k\) => inRoom\(net\?\.peers, k\);/);
  const changed = html.match(/const roomChanged = \(\) => \{[\s\S]*?\n  \};/)?.[0] || '';
  assert.ok(changed.indexOf('aside.take') < changed.indexOf('catchUp()'), 'before the catch-up, so what it accepted is passed on too');
});
test('a print whose sender is away when its owner goes stays aside until the sender is back (Qodo on #271)', () => {
  const aside = make(clock());
  aside.keep(print(), 'B', here('A', 'B'));
  assert.deepEqual(aside.take(here(), () => false), [], 'the holder is away too: not given back yet');
  assert.equal(aside.take(here('B'), (k) => k === 'B').length, 1, 'back: given back');
});
test('roomChanged gives back only prints whose sender is in the heap now', () => {
  const changed = html.match(/const roomChanged = \(\) => \{[\s\S]*?\n  \};/)?.[0] || '';
  assert.match(changed, /for \(const \{ from, m \} of aside\.take\(inRoomNow, \(k\) => inHeap\(k\) && !blocked\.has\(k\)\)\) onMessage\(from, m\);/);
});
