// Qodo's review of #166: the fixes for all 12 findings
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LIMITS } from '../web/check.js';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const block = (start) => { const i = html.indexOf(start); assert.ok(i >= 0, start); return html.slice(i, html.indexOf('\n      }\n', i) + 8); };

test('1: only the device a photo is coming from can take it back', () => {
  const tb = block("if (m.t === 'takeback')");
  assert.match(tb, /incoming\.get\(p\.pid\)\?\.from === from/);
  assert.match(tb, /landings\.some\(\(b\) => b\.from === from && b\.pids\.includes\(p\.pid\)\)/);
  assert.doesNotMatch(tb, /holders/, 'holding a copy is not enough');
});

test('2: a photo that was stopped or taken back stops waiting for room', () => {
  assert.match(block("if (m.t === 'takeback')"), /memWait\.delete\(p\.pid\)/);
  assert.match(html, /function stopLanding\(b\) \{[\s\S]*?memWait\.delete\(pid\)[\s\S]*?\n\}/);
});

test('3: Take back says what really happened: the other device answers whether it already had it', () => {
  const tb = block("if (m.t === 'takeback')");
  assert.match(tb, /const kept = files\.has\(p\.pid\);/);
  assert.match(tb, /peers\.send\(from, \{ t: 'tookback', pid: p\.pid, kept \}\)/);
  assert.match(html, /if \(m\.t === 'tookback'\) \{[^\n]*m\.kept === true[^\n]*already had it/);
  assert.doesNotMatch(html, /toast\(n \? `Took \$\{n === 1 \? 'it' : 'them'\} back`/, 'not claimed before the answer');
});

test('4: a drop whose only photo was taken back leaves no "0 photos" line or spoken update', () => {
  assert.match(html, /function dropFromLandings\(pid\) \{[\s\S]*?clearTimeout\(b\.sayT\)[\s\S]*?landings = landings\.filter\(\(b\) => b\.pids\.length\)/);
  assert.match(block("if (m.t === 'takeback')"), /dropFromLandings\(p\.pid\)/);
});

test('5: the Stop cap and the room check are named once', () => {
  assert.equal(LIMITS.stops, 1000);
  assert.doesNotMatch(html, /stops\.size < 1000/);
  assert.match(html, /stops\.size < LIMITS\.stops/);
  assert.match(html, /const MEM_POLL = 1000;/);
  assert.match(html, /\}, MEM_POLL\);/);
});

test('6, 8: one Stop line for every send still on its way; it lasts until they arrive', () => {
  assert.match(html, /function showSending\(\) \{[\s\S]*?for \(const s of \[\.\.\.sendsOut\]\) takeBack\(s\)[\s\S]*?, null, 'Stop'\)/);
  assert.match(html, /if \(ms !== null\) snackTimer = setTimeout/, 'null: the line stays');
  assert.doesNotMatch(html, /takeLine/);
});

test('7: a send line does not throw away photos still arriving here', () => {
  const ss = html.slice(html.indexOf('function snackSay('), html.indexOf('\n}', html.indexOf('function snackSay(')));
  assert.doesNotMatch(ss, /landings = \[\]/);
  assert.match(html, /landedSaid = ''; showSending\(\); \}, 6000\);/, 'the send line comes back once an arrival is done');
});

test('9: a photo still being checked counts against the cap', () => {
  assert.match(html, /const verifying = new Set\(\);/);
  assert.match(html, /\[\.\.\.verifying\]\.reduce\(\(a, j\) => a \+ j\.size, 0\)/);
  assert.match(html, /const job = \{ fid: m\.fid, size: inc\.size \|\| 0, cancelled: false \}; verifying\.add\(job\); Promise\.resolve\(done\(m\.fid, inc\.parts, job\)\)\.finally\(\(\) => verifying\.delete\(job\)\)/, 'each transfer is its own record, so a retry is not mixed up with the first copy');
});

test('10: a give that arrives after its take back is ignored', () => {
  assert.match(html, /const seq = \+\+sendSeq;/);
  assert.match(html, /t: 'give', pid: p\.pid, drop, seq/);
  assert.match(html, /peers\.send\(s\.to, \{ t: 'takeback', pid, seq: s\.seq \}\)/);
  assert.match(block("if (m.t === 'give')"), /takenBack\.get\(from \+ '\|' \+ m\.pid\)/);
});

test('11: a photo moved somewhere else after a screen left stays where it was moved', () => {
  assert.match(html, /mineThere\.filter\(\(pid\) => \{ const a = prints\.get\(pid\)\?\.anchor; return a === k \|\| a === id \|\| !net\.peers\[a\]; \}\)/);
});

test('12: a waiting photo whose holder left keeps waiting', () => {
  assert.match(html, /if \(!sourceOf\(p\)\) continue;   \/\/ nobody to ask now: it keeps waiting/);
});

test('re-review 1, 2: a copy taken back while it is still being checked is thrown away; a retry has its own record', () => {
  assert.match(block("if (m.t === 'takeback')"), /for \(const j of verifying\) if \(j\.fid === p\.pid\) j\.cancelled = true;/);
  assert.doesNotMatch(html, /const cancelled = new Set/);
  assert.match(html, /async function done\(fid, parts, job = null\)/);
  assert.match(html, /const ok = await sha256Hex\(parts\) === p\.sha;\n  if \(job\?\.cancelled\) return;[^\n]*\n  if \(!ok\) \{/, 'checked before it is kept, or asked for again');
});
