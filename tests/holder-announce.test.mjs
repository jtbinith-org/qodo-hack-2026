// Qodo's local review of #265: devices see an owner leave at slightly different times. A holder that announced
// a print the moment it saw the owner go could reach a device that still saw the owner there. That device drops it
// (printFrom), the holder counts it as announced and the print never arrives. So a holder waits until the owner
// has been gone for LEFT_AFTER, as long as a blip, before it announces (C13)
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
test('a holder announces only once the owner counts as gone, and only if it holds the file', () => {
  assert.equal(says(p, 'B', true, () => false), false, 'the owner is still here, or only just left');
  assert.equal(says(p, 'B', true, (k) => k === 'A'), true);
  assert.equal(says(p, 'B', false, (k) => k === 'A'), false, 'B doesn’t hold it');
});
test('what a holder announces, a device that has seen the owner leave accepts', () => {
  assert.equal(says(p, 'B', true, (k) => k === 'A'), true);
  assert.equal(check.printFrom(p, 'B', (k) => k !== 'A'), true);
});
test('the catch-up waits for the owner to have been gone LEFT_AFTER before a holder announces', () => {
  assert.match(html, /const ownerGone = \(k\) => !inRoom\(net\.peers, k\) && \(!known\.has\(k\) \|\| settled\.has\(k\)\);/);
  assert.match(html, /const catchUp = \(\) => \{\n    tellRemoved\(\);\n    for \(const p of prints\.values\(\)\) \{\n      if \(!announcesPrint\(p, id, files\.has\(p\.pid\), ownerGone\)\) continue;/);
  assert.match(html, /setTimeout\(\(\) => \{ if \(!net\.peers\[k\]\) \{ settled\.add\(k\); catchUp\(\); \} \}, LEFT_AFTER\);/, 'checked again once it has been gone that long');
  assert.match(html, /for \(const k of Object\.keys\(net\.peers\)\) if \(k !== id\) \{ seen\[k\] = deviceName\(k\); settled\.delete\(k\); \}/, 'back again: it counts as here');
});
