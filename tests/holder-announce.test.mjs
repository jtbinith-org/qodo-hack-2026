// Qodo on #265 and #271: devices see an owner leave at slightly different times. A holder announces an owner's
// print as soon as it sees the owner gone (C13). A device that still sees the owner refuses it (printFrom) but keeps
// it aside until its own presence shows the owner gone (tests/print-aside.test.mjs). So the holder doesn't wait,
// and no timer from an earlier absence can decide when it announces
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as check from '../web/check.js';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const p = { owner: 'A', holders: ['A', 'B'] };
const says = (...a) => check.announcesPrint?.(...a) ?? 'announcesPrint is missing';

test('the owner announces its own print at once', () => {
  assert.equal(says(p, 'A', true, () => false), true);
});
test('a holder announces once the owner is gone, and only if it holds the file', () => {
  assert.equal(says(p, 'B', true, () => false), false, 'the owner is still here');
  assert.equal(says(p, 'B', true, (k) => k === 'A'), true);
  assert.equal(says(p, 'B', false, (k) => k === 'A'), false, 'B doesn’t hold it');
});
test('what a holder announces, a device that has seen the owner leave accepts', () => {
  assert.equal(says(p, 'B', true, (k) => k === 'A'), true);
  assert.equal(check.printFrom(p, 'B', (k) => k !== 'A'), true);
});
test('the catch-up counts an owner as gone as soon as presence no longer lists it: no settle timer (Qodo on #271)', () => {
  assert.match(html, /const ownerGone = \(k\) => !inRoom\(net\.peers, k\);/);
  assert.match(html, /const catchUp = \(\) => \{\n    tellRemoved\(\);\n    for \(const p of prints\.values\(\)\) \{\n      if \(!announcesPrint\(p, id, files\.has\(p\.pid\), ownerGone\)\) continue;/);
  assert.doesNotMatch(html, /\bsettled\.(add|has|delete)\(/, 'no timer from an earlier absence can mark a returning owner gone');
});
