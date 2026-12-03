// #265: a print is accepted only from its owner, or from a holder once the owner has left the heap (C10, C13, T-S9)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as check from '../web/check.js';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const print = (o) => ({ t: 'print', pid: '0123456789abcdef', owner: 'A', anchor: 'A', name: 'IMG_1.jpeg', type: 'image/jpeg', size: 10,
  sha: 'a'.repeat(64), x: 1, y: 2, w: 150, h: 150, rot: 0, holders: ['A', 'B'], ...o });
const here = (...ids) => (k) => ids.includes(k);
const from = (m, sender, present) => check.printFrom?.(m, sender, present) ?? 'printFrom is missing';

test('B announcing a print owned by A while A is still in the heap is dropped', () => {
  assert.equal(from(print(), 'B', here('A', 'B', 'C')), false);
  assert.equal(from(print({ holders: ['B'] }), 'B', here('A', 'B', 'C')), false, 'even when it lists itself as a holder');
});
test('once A has left, B may announce A’s print if it lists itself as a holder (C13)', () => {
  assert.equal(from(print(), 'B', here('B', 'C')), true);
  assert.equal(from(print({ holders: ['A'] }), 'B', here('B', 'C')), false, 'B doesn’t hold it: dropped');
  assert.equal(from(print({ holders: ['A', 'D'] }), 'B', here('B', 'C', 'D')), false, 'only the sender’s own entry counts');
});
test('A announcing its own print is accepted, as now', () => {
  assert.equal(from(print(), 'A', here('A', 'B', 'C')), true);
  assert.equal(from(print({ holders: ['A'] }), 'A', here('A', 'B', 'C')), true);
});
test('onMessage checks who sent a print before anything is kept', () => {
  const branch = html.match(/function onMessage\(from, m, bytes\) \{\n  if \(m\.t === 'print'\) \{\n([^\n]*\n[^\n]*)\n/)?.[1] || '';
  assert.match(branch, /!validPrint\(m\)[^\n]*\) return;[^\n]*\n    if \(!printFrom\(m, from, inRoomNow\)\) \{[^\n]*return; \}/);   // refused ones only kept aside (Qodo on #271)
});
