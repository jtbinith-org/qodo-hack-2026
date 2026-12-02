// #266: a screen join is accepted only on facing edges (C10, C15)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValidJoins, OPPOSITE } from '../web/layout.js';

const ids = ['A', 'B'];
const join = (edgeA, edgeB) => ({ a: 'A', edgeA, alongA: 10, b: 'B', edgeB, alongB: 20 });

test('a join on facing edges is accepted, for every edge', () => {
  for (const [a, b] of [['L', 'R'], ['R', 'L'], ['T', 'B'], ['B', 'T']]) {
    assert.equal(OPPOSITE[a], b);
    assert.equal(isValidJoins([join(a, b)], ids), true, `${a}-${b}`);
  }
});
test('a join on edges that don’t face each other is rejected', () => {
  for (const [a, b] of [['L', 'T'], ['L', 'L'], ['T', 'R'], ['B', 'B'], ['R', 'T']])
    assert.equal(isValidJoins([join(a, b)], ids), false, `${a}-${b}`);
});
test('one bad join drops the whole layout', () => {
  assert.equal(isValidJoins([join('R', 'L'), { ...join('L', 'T'), a: 'B', b: 'A' }], ids), false);
});
