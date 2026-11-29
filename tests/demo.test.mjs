// Demo mode (#210): a pretend second screen, "Sam's phone", on the same page. It joins, sends a photo across and
// takes one back with the real seal.js, check.js and strip.js. Only the network is faked, and nothing is sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

// Strict: anything that could reach the network throws, and is counted, before demo.js is even loaded
const calls = { supabase: 0, socket: 0, rtc: 0, fetch: 0 };
const boom = (k) => function () { calls[k]++; throw new Error(`demo mode must not use ${k}`); };
globalThis.window = { supabase: { createClient: boom('supabase') } };
globalThis.WebSocket = boom('socket');
globalThis.RTCPeerConnection = boom('rtc');
globalThis.fetch = boom('fetch');
// check.js hashes with the vendored hash-wasm, as the page does
const hw = { exports: {} };
new Function('module', 'exports', readFileSync(new URL('../web/vendor/sha256.umd.min.js', import.meta.url), 'utf8'))(hw, hw.exports);
globalThis.hashwasm = hw.exports;

const web = (f) => new URL('../web/' + f, import.meta.url);
const html = readFileSync(web('index.html'), 'utf8');
const css = (html.match(/<style>([\s\S]*?)<\/style>/) || [, ''])[1];
const site = readFileSync(web('site.html'), 'utf8');
const siteJs = readFileSync(web('site.js'), 'utf8');
const src = (() => { try { return readFileSync(web('demo.js'), 'utf8'); } catch { return ''; } })();
// Imported this way so a missing module fails on an assertion, not on the import
const m = await import('../web/demo.js').catch(() => ({}));
const { stripJpeg, isJpeg } = await import('../web/strip.js');
const { WORDS } = await import('../web/seal.js');
const { exifr } = await import('./jpeg-fixtures.mjs');
const has = (name) => assert.equal(typeof m[name], 'function', `web/demo.js exports ${name}()`);
const photo = (f) => new Uint8Array(readFileSync(web('img/demo/' + f)));
const ME = 'me0000000001', SAMID = 'sam000000001';

// two devices joined by the pretend wire: Sam and a stand-in for this screen, each with its own end
async function pair({ tamper = null } = {}) {
  const wire = m.createDemoWire({ table: m.DEMO_ROOM });
  const results = { [ME]: [], [SAMID]: [] };
  const waits = { [ME]: [], [SAMID]: [] };
  const got = (k) => new Promise((res) => waits[k].push(res));
  const onResult = (k) => (r) => { results[k].push(r); waits[k].shift()?.(r); };
  const meEnd = wire.end(ME), samEnd = wire.end(SAMID);
  const me = m.createDevice({ end: meEnd, id: ME, peer: SAMID, onResult: onResult(ME) });
  const sam = m.createDevice({ end: samEnd, id: SAMID, peer: ME, onResult: onResult(SAMID) });
  wire.tamper = tamper;
  meEnd.connect(SAMID); samEnd.connect(ME);
  await until(() => meEnd.linked(SAMID) && samEnd.linked(ME));
  return { wire, me, sam, meEnd, samEnd, results, got };
}
async function until(f, ms = 5000) {
  const t0 = Date.now();
  while (!f()) { if (Date.now() - t0 > ms) throw new Error('timed out waiting'); await new Promise((r) => setTimeout(r, 5)); }
}
const hasBytes = (hay, needle) => Buffer.from(hay).includes(Buffer.from(needle));

test('the home page has Try a demo next to Start a heap, styled like its buttons, and /heap/?demo opens it', () => {
  assert.match(site, /<a class="btn" id="herodemo" href="#demo" data-act="demo"><b>Try a demo<\/b><small>[^<]+<\/small><\/a>/);
  assert.match(site, /id="herostart"[\s\S]*?id="herojoin"[\s\S]*?id="herodemo"/, 'in the hero, with Start a heap and Join with a code');
  assert.match(siteJs, /export async function mountSite\(\{ host, scroller, start, join, demo \}\)/);
  assert.match(siteJs, /else if \(act === 'demo'\) demo\(\);/);
  assert.match(html, /demo: \(\) => location\.assign\(location\.pathname \+ '\?demo'\)/);
  has('isDemo');
  assert.equal(m.isDemo('?demo'), true);
  assert.equal(m.isDemo('?relay&demo'), true);
  assert.equal(m.isDemo(''), false);
  assert.equal(m.isDemo('?room=ABCDEFGHJK&auto'), false);
  assert.match(html, /const DEMO = isDemo\(location\.search\);/);
});

test('demo mode creates no Supabase client, no WebSocket and no RTCPeerConnection', async () => {
  has('createDemoWire'); has('createDemoNet'); has('createDevice');
  // demo.js never reaches for the real room or links
  assert.doesNotMatch(src, /from '\.\/net\.js'|from '\.\/peers\.js'|supabase|WebSocket|RTCPeerConnection|fetch\(/);
  // the page uses the pretend room and links in demo mode, not net.js's client or peers.js
  assert.match(html, /const attempt = net = \(DEMO \? demo\.joinRoom : joinRoom\)\(\{/);
  assert.match(html, /const createPeers = \(o\) => \(DEMO \? demo\.createPeers\(o\) : realPeers\(o\)\);/);
  assert.match(html, /const demo = DEMO \? createDemo\(\) : null;/);
  // a whole demo, both ways, with every network door rigged to throw
  const net = m.createDemoNet({ room: 'photo-' + m.DEMO_ROOM, id: ME, name: 'You', size: { w: 1000, h: 800 } });
  const seen = []; net.on((ev, d) => seen.push([ev, d]));
  net.live(); net.arrive(SAMID, m.SAM);
  net.join({ a: ME, edgeA: 'R', alongA: 400, b: SAMID, edgeB: 'L', alongB: 422 });
  assert.equal(net.status, 'live');
  assert.deepEqual(Object.keys(net.peers).sort(), [ME, SAMID].sort());
  assert.equal(net.leader, ME);
  assert.deepEqual(seen.map(([ev]) => ev), ['status', 'peers', 'joined']);
  assert.deepEqual(seen[2][1], { a: ME, edgeA: 'R', alongA: 400, b: SAMID, edgeB: 'L', alongB: 422, from: ME, latest: false });
  const { me, sam, got } = await pair();
  const p = await sam.add('ramen.jpg', m.addDemoExif(photo('ramen.jpg')));
  const arrived = got(ME); sam.drop(p.pid, { anchor: ME, x: 300, y: 200 }); await arrived;
  const q = await me.add('pizza.jpg', m.addDemoExif(photo('pizza.jpg')));
  const back = got(SAMID); me.drop(q.pid, { anchor: SAMID, x: 100, y: 300 }); await back;
  assert.deepEqual(calls, { supabase: 0, socket: 0, rtc: 0, fetch: 0 });
});

test('a made-up EXIF block (clearly a demo value) goes on before the real stripJpeg, which takes it off', async () => {
  has('addDemoExif');
  for (const f of readdirSync(web('img/demo')).filter((f) => f.endsWith('.jpg'))) {
    const plain = photo(f), fake = m.addDemoExif(plain);
    assert.ok(isJpeg(fake), f);
    assert.equal((await exifr.parse(fake, { tiff: true })).Make, 'Demo camera', f);
    const gps = await exifr.gps(fake);
    assert.deepEqual([gps.latitude, gps.longitude], [0, 0], `${f}: location 0, 0`);
    const clean = stripJpeg(fake);
    assert.ok(clean.length < fake.length, `${f}: stripJpeg changed the bytes`);
    assert.ok(!hasBytes(clean, 'Demo camera'), f);
    assert.equal(await exifr.gps(clean), undefined, f);
  }
});

test('the pretend screen joins and its first photo arrives sealed, checked and opened by the real seal.js and check.js', async () => {
  const { wire, me, sam, got } = await pair();
  const fake = m.addDemoExif(photo('ramen.jpg'));
  const p = await sam.add('ramen.jpg', fake);
  assert.equal(p.anchor, SAMID, 'on Sam’s screen first');
  assert.equal(sam.stripped(p.pid), true, 'stripJpeg changed it');
  await until(() => me.prints.has(p.pid));   // announced once linked
  const arrived = got(ME);
  sam.drop(p.pid, { anchor: ME, x: 300, y: 200 });
  const r = await arrived;
  const clean = stripJpeg(fake);
  assert.deepEqual(me.files.get(p.pid), clean, 'the cleaned photo, byte for byte');
  assert.deepEqual({ sealed: r.sealed > 0, broken: r.broken, size: r.size, type: r.type, hash: r.hash, kept: r.kept }, { sealed: true, broken: 0, size: true, type: true, hash: true, kept: true });
  // the wire only ever carried sealed boxes and public keys: no piece of the photo in the clear
  const boxes = wire.carried.filter((c) => c.kind === 'box');
  assert.ok(boxes.length >= Math.ceil(clean.length / (24 * 1024)));
  for (const at of [0, 5000, clean.length - 64]) assert.ok(boxes.every((c) => !hasBytes(c.data, clean.subarray(at, at + 32))), `bytes at ${at} never in the clear`);
  has('panelLines');
  const lines = m.panelLines({ ...r, stripped: sam.stripped(p.pid), to: 'your screen' });
  assert.deepEqual(lines, [
    { ok: true, text: 'Sealed with a fresh key' },
    { ok: true, text: 'Checked: right size, right type, hash matches' },
    { ok: true, text: 'Opened on your screen' },
    { ok: true, text: 'Details removed: location and camera' },
  ]);
});

test('a byte changed on the way: that piece doesn’t open, it is thrown away and asked for again, and the panel says so', async () => {
  let n = 0, hit = false;
  const { me, sam, got } = await pair({ tamper: (box) => { if (++n === 4) { hit = true; const b = box.slice(); b[20] ^= 1; return b; } return box; } });
  const p = await sam.add('rice.jpg', m.addDemoExif(photo('rice.jpg')));
  const arrived = got(ME);
  sam.drop(p.pid, { anchor: ME, x: 300, y: 200 });
  const r = await arrived;
  assert.ok(hit);
  assert.equal(r.broken, 1);
  assert.equal(r.kept, true, 'the piece came again and the whole file checked out');
  const lines = m.panelLines({ ...r, stripped: true, to: 'your screen' });
  assert.ok(lines.some((l) => !l.ok && /changed on the way/.test(l.text)), JSON.stringify(lines));
  assert.ok(me.files.has(p.pid));
});

test('a tampered byte makes the check fail and the panel says so: the photo isn’t kept', async () => {
  const { me, sam, got } = await pair();
  const p = await sam.add('poke.jpg', m.addDemoExif(photo('poke.jpg')));
  sam.files.get(p.pid)[3000] ^= 0xff;   // changed after its hash was sent with the print
  const arrived = got(ME);
  sam.drop(p.pid, { anchor: ME, x: 300, y: 200 });
  const r = await arrived;
  assert.deepEqual({ size: r.size, type: r.type, hash: r.hash, kept: r.kept }, { size: true, type: true, hash: false, kept: false });
  assert.ok(!me.files.has(p.pid), 'not kept');
  const lines = m.panelLines({ ...r, stripped: true, to: 'your screen' });
  assert.deepEqual(lines.filter((l) => !l.ok), [{ ok: false, text: 'Check failed: the hash didn’t match. Not kept' }]);
  assert.ok(!lines.some((l) => /^Opened/.test(l.text)), 'not opened');
});

test('a photo dropped on the seam reaches Sam’s screen; one left on mine isn’t fetched', async () => {
  const { me, sam, got } = await pair();
  const stay = await me.add('poke.jpg', m.addDemoExif(photo('poke.jpg')));
  me.drop(stay.pid, { anchor: ME, x: 40, y: 200 });
  const p = await me.add('pizza.jpg', m.addDemoExif(photo('pizza.jpg')));
  const back = got(SAMID);
  me.drop(p.pid, { anchor: SAMID, x: 120, y: 300 });
  const r = await back;
  assert.equal(r.kept, true);
  assert.deepEqual(sam.files.get(p.pid), me.files.get(p.pid));
  const onSam = sam.screen().map((q) => q.pid);
  assert.ok(onSam.includes(p.pid), 'on Sam’s screen');
  assert.ok(!onSam.includes(stay.pid), 'the other is still on mine');
  assert.ok(!sam.files.has(stay.pid), 'and Sam didn’t ask for it');
  assert.deepEqual(m.panelLines({ ...r, stripped: me.stripped(p.pid), to: 'Sam’s phone' }).map((l) => l.text), [
    'Sealed with a fresh key', 'Checked: right size, right type, hash matches', 'Opened on Sam’s phone', 'Details removed: location and camera']);
});

test('Sam’s phone checks what it is sent, like any device: a bad print or a piece it didn’t ask for is dropped', async () => {
  const { sam, meEnd } = await pair();
  await meEnd.send(SAMID, { t: 'print', pid: '00000000000000aa', owner: ME, anchor: ME, name: 'x.jpg', type: 'image/jpeg', size: 10, sha: 'nope', x: 0, y: 0, w: 150, h: 150, rot: 0, holders: [ME] });
  await meEnd.send(SAMID, { t: 'chunk', fid: '00000000000000bb', i: 0, n: 1, cs: 24 * 1024 }, new Uint8Array(10));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(sam.prints.size, 0);
  assert.equal(sam.files.size, 0);
});

test('the check words both screens would compare are worked out by the real seal.js and match', async () => {
  const { meEnd, samEnd } = await pair();
  const [a, b] = await Promise.all([meEnd.words(SAMID), samEnd.words(ME)]);
  assert.equal(a.length, 4);
  assert.ok(a.every((w) => WORDS.includes(w)));
  assert.deepEqual(a, b);
  assert.match(html, /demoWords\(\)/, 'the panel shows them');
});

test('the panel is built from the real results: the page reports what its own checks found', () => {
  // the page's own receive path (validChunk, then sha256Hex against the print) tells the demo what happened
  assert.match(html, /const ok = await sha256Hex\(parts\) === p\.sha;[\s\S]{0,200}if \(!ok\) \{\n    if \(DEMO\) demo\.arrived\(p, false, parts\);/);
  assert.match(html, /files\.set\(fid, file\);\n  if \(DEMO\) demo\.arrived\(p, true, parts\);/);
  assert.match(html, /<aside id="demopanel"[^>]*hidden/);
});

test('the banner shows the whole time, over everything', () => {
  assert.equal(m.BANNER, 'Demo: a pretend second screen on this device. Nothing is sent.');
  assert.match(html, new RegExp(`<div id="demobanner" role="note"><span>${m.BANNER.replace(/\./g, '\\.')}</span>`));
  assert.match(css, /body\.demo #demobanner \{ display: flex; \}/);
  assert.doesNotMatch(html, /demobanner'\)\.hidden|demobanner'\)\.remove|body\.demo[^{]*#demobanner[^{]*\{[^}]*display: none/);
  const z = (sel) => Number((css.match(new RegExp(`${sel} \\{[^}]*z-index: (\\d+)`)) || [, NaN])[1]);
  const top = z('#demobanner');
  const others = [...css.matchAll(/z-index: (\d+)/g)].map((x) => Number(x[1]));
  assert.ok(top > 0 && others.every((v) => v <= top), 'nothing covers it, not even the ending');
});

test('leaving the demo leaves nothing behind: no stored room, name or key', () => {
  has('keepStorage');
  const store = () => { const d = new Map(); return { get length() { return d.size; }, key: (i) => [...d.keys()][i] ?? null, getItem: (k) => (d.has(k) ? d.get(k) : null), setItem: (k, v) => d.set(k, String(v)), removeItem: (k) => d.delete(k), dump: () => Object.fromEntries(d) }; };
  const ss = store(), ls = store();
  ls.setItem('heap-name', 'Jo'); ls.setItem('heap-minimap', 'on');
  const restore = m.keepStorage([ss, ls]);
  ss.setItem('room', 'ABCDEFGHJK'); ss.setItem('heap-me-before', '["x"]'); ls.setItem('heap-name', 'Sam'); ls.setItem('heap-minimap', 'off'); ls.setItem('heap-open', 'DEMO');
  restore();
  assert.deepEqual(ss.dump(), {});
  assert.deepEqual(ls.dump(), { 'heap-name': 'Jo', 'heap-minimap': 'on' });
  // a storage that throws (turned off) doesn't stop the page
  const off = { get length() { throw new Error('off'); } };
  assert.doesNotThrow(() => m.keepStorage([off])());
  // the page takes the snapshot before it writes anything, never stores the demo's room, and puts it back on the way out
  assert.ok(html.indexOf('const restoreStorage = DEMO ? keepStorage(') > 0 && html.indexOf('const restoreStorage = DEMO ? keepStorage(') < html.indexOf('sessionStorage.setItem(PREV_KEY'));
  assert.match(html, /if \(!DEMO\) stored\.set\(room\);/);
  assert.match(html, /addEventListener\('pagehide', restoreStorage\)/);
  assert.match(html, /function leaveAndClear\(\) \{\n  if \(DEMO\) return demo\.leave\(\);/);
});

test('bundled photos have a licence file entry each', () => {
  const lic = readFileSync(web('img/demo/LICENSE.md'), 'utf8');
  const jpgs = readdirSync(web('img/demo')).filter((f) => f.endsWith('.jpg'));
  assert.ok(jpgs.length >= 3 && jpgs.length <= 4);
  for (const f of jpgs) assert.match(lic, new RegExp(`^- \`${f.replace('.', '\\.')}\`: `, 'm'), f);
  assert.match(lic, /owner’s own photos/i);
  assert.match(lic, /permission/);
  assert.match(lic, /no people/i);
  assert.ok(m.PHOTOS, 'web/demo.js exports PHOTOS');
  for (const f of [...m.PHOTOS.mine, ...m.PHOTOS.sam]) assert.ok(jpgs.includes(f), f);
});

test('within 15 s and without input: Sam’s phone appears, joins with the real snap and sends its first photo', () => {
  const s = m.STEPS;
  assert.ok(s && s.arrives < s.joins && s.joins < s.sends, 'in that order');
  assert.ok(s.sends + s.slide + 3000 < 15000, 'with time left for the transfer');
  assert.match(html, /net\.join\(\{ a: id, edgeA: 'R'/, 'the join goes through the page’s own joined handler (snapJoin)');
});

test('reduced motion: no bump or slide, the line and the panel stay', () => {
  has('slidePath');
  const path = m.slidePath({ x: 120, y: 330 }, { x: -260, y: 300 }, false);
  assert.ok(path.length > 5);
  assert.deepEqual(path.at(-1), { x: -260, y: 300 });
  assert.deepEqual(m.slidePath({ x: 120, y: 330 }, { x: -260, y: 300 }, true), [{ x: -260, y: 300 }], 'it jumps');
  const rm = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\) \{([^@]*?)\}\s*\}/g)].map((x) => x[1]).join('\n');
  assert.match(rm, /#demophone[^{]*\{[^}]*(animation|transition): none/);
  assert.doesNotMatch(rm, /#demopanel[^{]*\{[^}]*display: none/, 'the panel stays');
  assert.doesNotMatch(rm, /\.seam[^{]*\{[^}]*display: none/, 'the line stays');
});

test('the phone stands beside the table and the table keeps its own width', () => {
  has('phoneBox');
  const big = m.phoneBox(1280, 800), small = m.phoneBox(390, 844);
  assert.ok(big.side > 200 && big.side < 360);
  assert.ok(small.side < big.side && small.side >= 110, 'scaled down on a phone');
  for (const b of [big, small]) assert.ok(Math.abs(b.screenH / b.screenW - m.SAM.h / m.SAM.w) < 0.01);
  assert.match(html, /W = innerWidth - \(DEMO \? phoneBox\(innerWidth, innerHeight\)\.side : 0\);/);
});
