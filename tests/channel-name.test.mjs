// A heap's room channel is named heap:<code>, not stitch: (shared with the frozen universal sharing app at the root)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const net = readFileSync(new URL('../web/net.js', import.meta.url), 'utf8');
const tb = readFileSync(new URL('./two-browser.mjs', import.meta.url), 'utf8');

test('the room channel is heap:<code>', () => {
  assert.match(net, /export const channelName = \(room\) => 'heap:' \+ String\(room\)\.replace\(\/\^photo-\/, ''\);/);
  assert.match(net, /client\.channel\(channelName\(room\),/);
  assert.doesNotMatch(net, /'stitch:'/);
});

test('the device check opens the same channel as the page', () => {
  assert.doesNotMatch(tb, /stitch:/);
  assert.match(tb, /channel\('heap:' \+ room,/);
});

test('the name keeps the code and drops the photo- prefix', async () => {
  const { channelName } = await import('../web/net.js');
  assert.equal(channelName('photo-ABCDE12345'), 'heap:ABCDE12345');
});
