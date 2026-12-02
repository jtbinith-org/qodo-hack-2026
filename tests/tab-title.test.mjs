// #233: the tab title shows how many devices are in the heap, and never the heap's code or names
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as words from '../web/words.js';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');

test('tabTitle: 0 (not in a heap), 1, 2 and 10 devices', () => {
  assert.equal(typeof words.tabTitle, 'function', 'words.js has tabTitle');
  assert.equal(words.tabTitle(0), 'heap · share side by side');
  assert.equal(words.tabTitle(1), 'heap (1) · share side by side');
  assert.equal(words.tabTitle(2), 'heap (2) · share side by side');
  assert.equal(words.tabTitle(10), 'heap (10) · share side by side');
});

test('tabTitle: anything that is not a count of 1 or more is the lobby title', () => {
  assert.equal(typeof words.tabTitle, 'function', 'words.js has tabTitle');
  for (const n of [-1, undefined, null, NaN]) assert.equal(words.tabTitle(n), 'heap · share side by side', String(n));
});

test('the lobby title is the page title, and it is the same as tabTitle(0)', () => {
  assert.equal(typeof words.tabTitle, 'function', 'words.js has tabTitle');
  assert.match(html, /<title>heap · share side by side<\/title>/);
  assert.equal(html.match(/<title>([^<]*)<\/title>/)[1], words.tabTitle(0));
});

test('showWho sets the title from the same devices #inroom lists: this one and others()', () => {
  const who = html.match(/function showWho\(\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(who, /document\.title = tabTitle\(1 \+ rest\.length\)/, 'counted from the same list as #inroom');
  assert.match(html, /import \{[^}]*\btabTitle\b[^}]*\} from '\.\/words\.js'/);
});

test('a join that fails puts the lobby title back', () => {
  const failed = html.match(/failed: \(\) => \{[\s\S]*?\n {4}\},/)?.[0] || '';
  assert.match(failed, /document\.title = tabTitle\(0\)/);
});
