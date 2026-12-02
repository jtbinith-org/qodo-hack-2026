// #267: every limit is a named constant (Rule 3), with the same values as before (S1)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LIMITS, validPrint } from '../web/check.js';

const src = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const print = (n) => ({ pid: '0123456789abcdef', owner: 'd0', anchor: 'd0', name: 'IMG_1.jpeg', type: 'image/jpeg', size: 10,
  sha: 'a'.repeat(64), x: 1, y: 2, w: 150, h: 150, rot: 0, holders: Array.from({ length: n }, (_, i) => 'd' + i) });

test('a print lists at most LIMITS.holders holders, still 50', () => {
  assert.equal(LIMITS.holders, 50);
  assert.equal(validPrint(print(50)), true);
  assert.equal(validPrint(print(51)), false);
});
test('validPrint reads its holders cap from LIMITS.holders', () => {
  const was = LIMITS.holders;
  try { LIMITS.holders = 2; assert.equal(validPrint(print(3)), false, 'a lower cap in LIMITS is the cap validPrint uses'); }
  finally { LIMITS.holders = was; }
});
test('index.html caps a print’s holders with the same LIMITS.holders', () => {
  const html = src('web/index.html');
  assert.match(html, /if \(p && !p\.holders\.includes\(from\) && p\.holders\.length < LIMITS\.holders\) p\.holders\.push\(from\);/);
  assert.doesNotMatch(html, /holders\.length < \d/);
});
test('the ICE candidates queued before a description are capped by a named constant, still 50', () => {
  const js = src('web/peers.js');
  assert.match(js, /^const ICE_QUEUE = 50;/m);
  assert.match(js, /if \(L\.pending\.length < ICE_QUEUE\) L\.pending\.push\(data\.cand\);/);
  assert.doesNotMatch(js, /pending\.length < \d/);
});
test('the runner’s gh helper takes its retries and delays from LIMITS: still 2 retries, 5 s then 15 s', () => {
  const js = src('scripts/agent-watch.mjs');
  const limits = js.match(/^const LIMITS = \{[\s\S]*?^\};/m)?.[0] || '';
  assert.match(limits, /^ {2}ghRetries: 2,/m);
  assert.match(limits, /^ {2}ghRetryMs: \[5000, 15000\],/m);
  const gh = js.match(/^const gh = .*$/m)?.[0] || '';
  assert.match(gh, /i >= LIMITS\.ghRetries/);
  assert.match(gh, /0, 0, LIMITS\.ghRetryMs\[i\]\)/);
  assert.doesNotMatch(gh, /\b(2|5000|15000)\b/);
});
