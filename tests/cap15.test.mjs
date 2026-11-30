// #170: a heap holds 15 devices, and shows how full it is ("4/15").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LIMITS } from '../web/check.js';
import * as words from '../web/words.js';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');

test('a heap holds 15 devices', () => {
  assert.equal(LIMITS.devices, 15);
});

test('the header says how full the heap is, out of 15', () => {
  assert.equal(words.heapSub(4, 3, 15), '4/15 here · 3 shared');
  assert.equal(words.heapSub(1, 0, 15), '1/15 here · 0 shared');
});

test('the invite sheet says how many are in, and says the heap is full instead of showing the code', () => {
  assert.deepEqual(words.inviteRoom(4, 15), { full: false, line: '4 of 15 in this heap' });
  assert.deepEqual(words.inviteRoom(14, 15), { full: false, line: '14 of 15 in this heap' });
  assert.deepEqual(words.inviteRoom(15, 15), { full: true, line: '15 of 15 in this heap' });
  assert.deepEqual(words.inviteRoom(16, 15), { full: true, line: '15 of 15 in this heap' }, 'never more than the cap');
  assert.match(html, /<h3 class="who" id="whohead">In this heap<\/h3>/);
  assert.match(html, /<p id="invfull" hidden><b>This heap is full\.<\/b> 15 screens is the most a heap holds\. Someone has to leave before anyone else can join\.<\/p>/);
  assert.match(html, /\$\('invitebox'\)\.classList\.toggle\('full', room\.full\);/, 'a full heap hides its code, link and QR code');
  assert.match(html, /#invitebox\.full \.qrrow, #invitebox\.full \.copyrow, #invitebox\.full \.warn \{ display: none; \}/);
});

test('Invite in the menu says when the heap is full', () => {
  assert.match(html, /<small id="invitesub">QR code and link, also for your own other device<\/small>/);
  assert.match(html, /\$\('invitesub'\)\.textContent = room\.full \? 'This heap is full' : 'QR code and link, also for your own other device';/);
});

test('the 16th device is told the heap is full, with 15 in the message', () => {
  assert.match(html, /<b>This heap is full\.<\/b> 15 screens is the most a heap holds\. Ask someone to leave, or start a new heap\./);
  assert.doesNotMatch(html, /20 screens/);
});

test('how full the heap is counts every device the room counts, as the check that turns the 16th away does (Qodo on #220)', async () => {
  const gate = await import('../web/gate.js');
  // 15 in the heap and 1 waiting: the room holds 16 devices, so the next one is turned away and the sheet must say full
  const peers = Object.fromEntries(Array.from({ length: 16 }, (_, i) => ['d' + String(i).padStart(2, '0'), { joinedAt: 1000 + i }]));
  assert.equal(gate.overLimit('d15', peers, 15), true, 'the 16th is turned away');
  assert.deepEqual(words.inviteRoom(Object.keys(peers).length, 15), { full: true, line: '15 of 15 in this heap' });
  assert.match(html, /const seats = \(\) => Math\.max\(1, Object\.keys\(net\?\.peers \|\| \{\}\)\.length\);/, 'waiting and blocked devices take a seat too');
  assert.match(html, /const room = inviteRoom\(seats\(\), LIMITS\.devices\);/);
  assert.match(html, /heapSub\(seats\(\), prints\.size, LIMITS\.devices\)/);
});

test('the header redraws when a waiting or blocked device takes or frees a seat (Qodo on #220)', () => {
  assert.match(html, /const was = \[keeper, prints\.size, seats\(\), name,/, 'the seat count is part of what the header was drawn from');
});
