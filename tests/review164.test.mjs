// Qodo's review of #164: the fixes for findings 1–7 (8, forged approvals, waits on the owner)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSaveAll } from '../web/saveall.js';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const net = readFileSync(new URL('../web/net.js', import.meta.url), 'utf8');

test('1: a member who isn’t the host can still let their own other device in: they vouch, the host admits', () => {
  assert.match(html, /if \(net\.leader === id\) admitDevice\(d\.from\); else peers\.send\(net\.leader, \{ t: 'vouch', who: d\.from \}\);/);   // over the encrypted link since round 2
});

test('2: Undo after a move puts back the joins the move replaced', () => {
  assert.match(net, /lastMoves\.set\(j\.a, \{ j, before, after: JSON\.stringify\(s\.joins\) \}\)/);   // both screens since round 2
  assert.match(net, /s\.unmove = \(\) =>/);
  assert.match(html, /net\.unmove\(\); toast\('Moving back…'\)/);   // the result is said when it comes (round 3)
});

test('3: nothing new goes on the table once the heap has ended', () => {
  assert.match(html, /if \(net\?\.admits\?\.ended\) \{ toast\('This heap has ended\. Nothing new can be added'\); break; \}/);
});

test('4: the other device keeps saying hello until it’s joined to the screen that showed the code', () => {
  assert.match(html, /net\.joins\.some\(\(j\) => \(j\.a === id && j\.b === pairing\.by\) \|\| \(j\.b === id && j\.a === pairing\.by\)\)/);
  assert.doesNotMatch(html, /inHeap\(id\) && net\.joins\.length\)\) return clearInterval\(hi\)/);
});

test('5: the heap waits for a save that is still going before it closes (at most 30 s)', async () => {
  const s = createSaveAll({ batch: () => ({ ready: [{ pid: 'a', file: {} }], arriving: 0 }), canShare: () => true, share: () => new Promise(() => {}), download: () => {}, toast: () => {}, wait: () => new Promise(() => {}) });
  assert.equal(s.saving(), false);
  s.tap();
  assert.equal(s.saving(), true);
  assert.match(html, /if \(left <= 0\) \{ if \(\(pickSave\.saving\(\) \|\| sharingOne\.size\) && left > -END_WAIT\) return; endNow\(\); \}/);
});

test('6: replacing a side ends every join on that side', () => {
  assert.match(html, /sides\[l\.side\] = \[\.\.\.\(sides\[l\.side\] \|\| \[\]\), l\.id\]/);
  assert.match(html, /for \(const k of r\.ks\) net\.unjoin\(k\);/);
});

test('7: the Picked panel lets go of its old thumbnails each time it redraws', () => {
  assert.match(html, /for \(const u of ppUrls\.splice\(0\)\) URL\.revokeObjectURL\(u\);/);
  assert.match(html, /ppUrls\.push\(u\)/);
});

// the second look at #164
test('round 2: a vouch comes over the encrypted link from a member, not as a room broadcast anyone could write', () => {
  assert.doesNotMatch(net, /event: 'vouch'/);
  assert.match(html, /peers\.send\(net\.leader, \{ t: 'vouch', who: d\.from \}\)/);
  assert.match(html, /if \(m\.t === 'vouch'\) \{ if \(net\.leader === id && inHeap\(from\) && isDevId\(m\.who\)\) vouched\(m\.who\); return; \}/);   // checked, and waits (round 4)
});

test('round 2: Undo after a move restores both screens’ joins, and only if nothing has moved since', () => {
  assert.match(net, /const before = s\.joins\.filter\(\(x\) => \[x\.a, x\.b\]\.some\(\(k\) => k === j\.a \|\| k === j\.b\)\)/);
  assert.match(net, /after: JSON\.stringify\(s\.joins\)/);
  assert.match(net, /const ok = !!m && JSON\.stringify\(s\.joins\) === m\.after;/);   // and says so either way (round 3)
});

// the third look at #164
test('round 3: Undo says Moved back only once the time keeper has done it', () => {
  assert.match(net, /announce\('unmoved', \{ a, ok, from: id \}\)/);
  assert.match(net, /ch\.on\('broadcast', \{ event: 'unmoved' \}/);
  assert.match(html, /if \(ev === 'unmoved' && d\.a === id\) toast\(d\.ok \? 'Moved back' : 'Couldn’t move back: the screens changed since'\);/);
  assert.doesNotMatch(html, /net\.unmove\(\); toast\('Moved back'\)/);
});

// the fourth look at #164
import { validVouch } from '../web/check.js';
test('round 4: a vouch is checked like every other message, and waits a minute for the device it names', () => {
  const peers = { a: {}, b: {} };
  assert.equal(validVouch({ t: 'vouch', who: 'b' }, peers), true);
  for (const who of ['constructor', '__proto__', 'toString', 'nobody', 5, '', 'x'.repeat(41)]) assert.equal(validVouch({ t: 'vouch', who }, peers), false, String(who));
  assert.match(html, /if \(m\.t === 'vouch'\) \{ if \(net\.leader === id && inHeap\(from\) && isDevId\(m\.who\)\) vouched\(m\.who\); return; \}/);
  assert.match(html, /const vouches = new Map\(\);/);
  assert.match(html, /for \(const \[k, t\] of vouches\) \{ if \(performance\.now\(\) - t > 60000\) vouches\.delete\(k\); else if \(validVouch\(\{ t: 'vouch', who: k \}, net\.peers\)\) \{ vouches\.delete\(k\); admitDevice\(k\); \} \}/);
});

// the fifth look at #164
test('round 5: waiting vouches have named limits, and never let anyone into an ended heap or on a removed member’s word', () => {
  assert.match(html, /const VOUCH_WAIT = 60000, VOUCH_MAX = 50;/);
  assert.match(html, /const vouchOk = \(k, by\) => !net\.admits\.ended && inHeap\(by\) && validVouch\(\{ t: 'vouch', who: k \}, net\.peers\);/);
  assert.match(html, /vouches\.set\(k, \{ by, t: performance\.now\(\) \}\)/);
  assert.match(html, /if \(performance\.now\(\) - v\.t > VOUCH_WAIT \|\| net\.admits\.ended \|\| !inHeap\(v\.by\)\) vouches\.delete\(k\);/);
});
