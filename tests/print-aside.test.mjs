// Qodo on #271: a holder's announce that comes while its owner still looks present here is refused (printFrom)
// but kept aside, capped by LIMITS.asidePrints and dropped after LIMITS.asideMs. Once this device's presence
// shows the owner gone, it goes through every check again and is accepted
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as check from '../web/check.js';

const { LIMITS } = check;
const PER = LIMITS.asidePerDevice ?? 100, CAP = LIMITS.asidePrints ?? 1500, MS = LIMITS.asideMs ?? 60000;   // the values the first test checks
const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const clock = () => { let t = 0; const now = () => t; now.at = (ms) => { t = ms; }; return now; };
const pidOf = (i) => i.toString(16).padStart(16, '0');
const print = (o = {}) => ({ t: 'print', pid: pidOf(1), owner: 'A', anchor: 'A', name: 'IMG_1.jpeg', type: 'image/jpeg', size: 10,
  sha: 'a'.repeat(64), x: 1, y: 2, w: 150, h: 150, rot: 0, holders: ['A', 'B'], ...o });
const here = (...ids) => (k) => ids.includes(k);
const make = (now) => check.printsAside?.(now) ?? { keep: () => 'printsAside is missing', take: () => ['printsAside is missing'] };

test('the limits are named: LIMITS.asidePerDevice (100) per device, LIMITS.asidePrints for every device a room holds, each for LIMITS.asideMs (60 s)', () => {
  assert.equal(LIMITS.asidePerDevice, 100);
  assert.equal(LIMITS.asidePrints, LIMITS.asidePerDevice * LIMITS.devices, 'so no device can crowd out the others (Rule 3)');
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
test('one device keeps at most LIMITS.asidePerDevice aside; another device still has its own room (Qodo on #271)', () => {
  const aside = make(clock()), all = here('A', 'B', 'C');
  for (let i = 0; i < PER; i++) assert.equal(aside.keep(print({ pid: pidOf(i) }), 'B', all), true, String(i));
  assert.equal(aside.keep(print({ pid: pidOf(PER) }), 'B', all), false, 'B is full: refused, never pushing one out');
  assert.equal(aside.keep(print({ pid: pidOf(PER + 1), holders: ['A', 'C'] }), 'C', all), true, 'C isn’t crowded out');
  assert.equal(aside.take(here('B', 'C')).length, PER + 1);
});
test('at most LIMITS.asidePrints at once, LIMITS.asidePerDevice from each device', () => {
  const devs = Array.from({ length: CAP / PER + 1 }, (_, d) => 'd' + d), aside = make(clock()), all = here('A', ...devs);
  let n = 0;
  for (const d of devs) for (let i = 0; i < PER; i++) if (aside.keep(print({ pid: pidOf(n++), holders: ['A', d] }), d, all) === true) continue; else break;
  assert.equal(aside.take(here(...devs)).length, CAP, 'the device past a full room is refused');
});
test('a print kept aside longer than LIMITS.asideMs is dropped, and its place is free again', () => {
  const now = clock(), aside = make(now), all = here('A', 'B');
  for (let i = 0; i < PER; i++) aside.keep(print({ pid: pidOf(i) }), 'B', all);
  now.at(MS);
  assert.equal(aside.keep(print({ pid: pidOf(PER) }), 'B', all), true, 'the old ones went');
  assert.deepEqual(aside.take(here('B')).map((h) => h?.m?.pid), [pidOf(PER)]);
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
  assert.ok(changed.includes('releaseAside();') && changed.indexOf('releaseAside();') < changed.indexOf('catchUp()'), 'before the catch-up, so what it accepted is passed on too');
});
test('a print whose sender is away when its owner goes stays aside until the sender is back (Qodo on #271)', () => {
  const aside = make(clock());
  aside.keep(print(), 'B', here('A', 'B'));
  assert.deepEqual(aside.take(here(), () => false), [], 'the holder is away too: not given back yet');
  assert.equal(aside.take(here('B'), (k) => k === 'B').length, 1, 'back: given back');
});
test('only prints whose sender is in the heap and not blocked are given back, on every change in who is here and when a holder is unblocked (Qodo on #271)', () => {
  assert.match(html, /function releaseAside\(\) \{ for \(const \{ from, m \} of aside\.take\(inRoomNow, \(k\) => inHeap\(k\) && !blocked\.has\(k\)\)\) onMessage\(from, m\); \}/);
  assert.match(html, /if \(blocked\.has\(personK\)\) \{ blocked\.delete\(personK\); releaseAside\(\);/);
});

// Qodo on #271 (d68cb9d): an unshared photo came back from aside once its owner left. Anything that withdraws a
// print drops it from aside too, and an owner's unshare that comes first stops a later holder's announce being kept
const api = (aside, k) => (typeof aside[k] === 'function' ? aside[k] : () => `${k} is missing`);
test('an owner’s unshare drops its print from aside: it can’t come back when the owner leaves', () => {
  const aside = make(clock());
  aside.keep(print(), 'B', here('A', 'B'));
  api(aside, 'withdraw')(pidOf(1), 'A');
  assert.deepEqual(aside.take(here('B')), [], 'withdrawn: nothing comes back');
});
test('an unshare that comes before the holder’s announce stops it being kept', () => {
  const aside = make(clock());
  api(aside, 'withdraw')(pidOf(1), 'A');
  assert.equal(aside.keep(print(), 'B', here('A', 'B')), false);
  assert.deepEqual(aside.take(here('B')), []);
});
test('only the owner can withdraw a print from aside', () => {
  const aside = make(clock());
  aside.keep(print(), 'B', here('A', 'B', 'C'));
  api(aside, 'withdraw')(pidOf(1), 'C');
  assert.equal(aside.take(here('B', 'C')).length, 1, 'C isn’t the owner: it stays');
});
test('a holder that lets its copy go or takes it back drops its own entry, nobody else’s', () => {
  const aside = make(clock());
  aside.keep(print(), 'B', here('A', 'B', 'C'));
  api(aside, 'forget')(pidOf(1), 'C');
  aside.keep(print({ pid: pidOf(2) }), 'B', here('A', 'B', 'C'));
  api(aside, 'forget')(pidOf(2), 'B');
  assert.deepEqual(aside.take(here('B', 'C')).map((h) => h?.m?.pid), [pidOf(1)]);
});
test('blocking a device drops what it has aside and what is aside of its own', () => {
  const aside = make(clock()), all = here('A', 'B', 'C', 'D');
  aside.keep(print(), 'B', all);                                                   // B's, owned by A
  aside.keep(print({ pid: pidOf(2), owner: 'D', holders: ['D', 'C'] }), 'C', all);  // C's, owned by D
  aside.keep(print({ pid: pidOf(3), owner: 'D', holders: ['D', 'B'] }), 'B', all);  // B's, owned by D
  api(aside, 'forgetDevice')('B');
  api(aside, 'forgetDevice')('D');
  assert.deepEqual(aside.take(here('B', 'C')), []);
});
test('withdrawals are remembered for LIMITS.asideMs, at most LIMITS.asideWithdrawnPerDevice from one owner', () => {
  const now = clock(), aside = make(now);
  api(aside, 'withdraw')(pidOf(1), 'A');
  now.at(MS);
  assert.equal(aside.keep(print(), 'B', here('A', 'B')), true, 'long past: forgotten');
  const full = make(clock());
  for (let i = 0; i < (LIMITS.asideWithdrawnPerDevice ?? CAP); i++) api(full, 'withdraw')(pidOf(100 + i), 'A');
  api(full, 'withdraw')(pidOf(1), 'A');
  assert.equal(full.keep(print(), 'B', here('A', 'B')), true, 'full: a new withdrawal isn’t remembered, never pushing one out');
});
test('unshare, gone, takeback and a block drop the print from aside in index.html', () => {
  assert.match(html, /if \(m\.t === 'unshare'\) \{[^\n]*\n(?:        [^\n]*\n){5}        if \(validPidMsg\(m\)\) aside\.withdraw\(m\.pid, from\);[^\n]*\n        return;/);
  assert.match(html, /\} else if \(m\.t === 'gone'\) \{[^\n]*\n    if \(validPidMsg\(m\)\) aside\.forget\(m\.pid, from\);/);
  assert.match(html, /if \(m\.t === 'takeback'\) \{[^\n]*\n        if \(validPidMsg\(m\)\) aside\.forget\(m\.pid, from\);/);
  assert.match(html, /function blockNow\(k\) \{ blocked\.add\(k\); aside\.forgetDevice\(k\);/);
});

// Qodo on #271 (6d66494): one device's fake withdrawals filled the list, so a real one wasn't remembered
test('withdrawals are capped per device by LIMITS.asideWithdrawnPerDevice, so fake ones can’t crowd out a real one', () => {
  assert.equal(LIMITS.asideWithdrawnPerDevice, LIMITS.prints, 'every print an owner can share can also be withdrawn (Qodo on #271)');
  assert.equal(LIMITS.asideWithdrawn, LIMITS.asideWithdrawnPerDevice * LIMITS.devices, 'every device’s share fits in all');
  const aside = make(clock()), W = LIMITS.asideWithdrawnPerDevice;
  for (let i = 0; i < W + 1; i++) api(aside, 'withdraw')(pidOf(100 + i), 'C');   // C claims far more than its share
  api(aside, 'withdraw')(pidOf(1), 'A');
  assert.equal(aside.keep(print(), 'B', here('A', 'B', 'C')), false, 'A’s real withdrawal is still remembered');
  assert.equal(aside.keep(print({ pid: pidOf(100 + W), owner: 'C', holders: ['C', 'B'] }), 'B', here('A', 'B', 'C')), true, `past its ${W}, C’s aren’t remembered`);
  assert.equal(aside.keep(print({ pid: pidOf(100 + W - 1), owner: 'C', holders: ['C', 'B'] }), 'B', here('A', 'B', 'C')), false, `its ${W}th still is`);
});
test('a fake withdrawal of someone else’s print first doesn’t stop the owner’s being remembered', () => {
  const aside = make(clock());
  api(aside, 'withdraw')(pidOf(1), 'C');
  api(aside, 'withdraw')(pidOf(1), 'A');
  assert.equal(aside.keep(print(), 'B', here('A', 'B', 'C')), false);
});
