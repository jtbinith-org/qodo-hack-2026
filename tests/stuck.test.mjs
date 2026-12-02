// F16 (#81): a print can't get stuck. These run the real page in demo mode (?demo: my screen joined at its right
// edge to Sam's pretend phone, nothing sent) with a real mouse, and read where prints are from window.__t.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from './serve.mjs';

let server, browser, BASE;
before(async () => {
  server = await serve(0);
  BASE = `http://127.0.0.1:${server.address().port}/index.html?demo`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

async function demo(viewport = { width: 1280, height: 800 }) {
  const page = await browser.newPage({ viewport });
  await page.goto(BASE);
  await page.locator('#demohint').waitFor({ state: 'visible', timeout: 20000 });
  await page.evaluate(() => addEventListener('pointerdown', (e) => { window.__pid = e.pointerId; }, true));
  return page;
}
// my screen, Sam's screen (world rects) and my stack: its pids, its top print's world place and the middle of it on screen
const look = (page) => page.evaluate(() => {
  const t = window.__t, sam = Object.keys(t.net.peers).find((k) => k !== t.id);
  const [mx, my] = t.layout.pos[t.id] || [0, 0], [sx, sy] = t.layout.pos[sam] || [0, 0];
  const deck = t.decks().find((d) => d.top.owner === t.id && d.top.anchor === t.id), p = deck.top, [x, y] = t.world(p);
  return { me: t.id, sam, mine: { x: mx, y: my, w: t.net.peers[t.id].w, h: t.net.peers[t.id].h }, them: { x: sx, y: sy, w: t.net.peers[sam].w, h: t.net.peers[sam].h },
    pids: deck.pids, top: p.pid, at: { x, y }, w: p.w, h: p.h, screen: { x: x - mx + p.w / 2, y: y - my + p.h / 2 } };
});
const printAt = (page, pid) => page.evaluate((pid) => { const t = window.__t, p = t.prints.get(pid), [x, y] = t.world(p); return { anchor: p.anchor, x: p.x, y: p.y, wx: x, wy: y, w: p.w, h: p.h }; }, pid);
// press at a screen point and move by dx, dy in steps, still held
async function press(page, from, dx, dy, steps = 20) {
  await page.mouse.move(from.x, from.y); await page.mouse.down();
  for (let i = 1; i <= steps; i++) { await page.mouse.move(from.x + dx * i / steps, from.y + dy * i / steps); await page.waitForTimeout(10); }
}
// let go still, so it lands rather than glides
async function letGoStill(page) { await page.waitForTimeout(120); await page.mouse.up(); await page.waitForTimeout(100); }
// sends from this page, so a test can see the final move
const spySends = (page) => page.evaluate(() => { const t = window.__t, send = t.peers.send; window.__sent = []; t.peers.send = (k, m, ...r) => { window.__sent.push(m); return send.call(t.peers, k, m, ...r); }; });
const sent = (page) => page.evaluate(() => window.__sent);
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.5, `${msg}: ${a} vs ${b}`);

test('a drag ended by pointercancel puts the print back where it started, with no Send to…', async () => {
  const page = await demo();
  const s = await look(page);
  await spySends(page);
  await press(page, s.screen, -200, -120);
  const mid = await printAt(page, s.top);
  assert.ok(Math.abs(mid.wx - s.at.x) > 100, 'it moved during the drag');
  await page.evaluate(() => document.getElementById('c').dispatchEvent(new PointerEvent('pointercancel', { pointerId: window.__pid, bubbles: true })));
  for (const pid of s.pids) { const q = await printAt(page, pid); near(q.wx, s.at.x, 'x back'); near(q.wy, s.at.y, 'y back'); }
  await page.mouse.up(); await page.waitForTimeout(150);
  const after = await printAt(page, s.top);
  near(after.wx, s.at.x, 'still back after the button comes up'); near(after.wy, s.at.y, 'still back after the button comes up');
  assert.ok(await page.locator('#sendbox').isHidden(), 'no Send to… sheet: the drop was not the person\'s choice');
  const last = (await sent(page)).filter((m) => m.t === 'move' || m.t === 'moves').at(-1);
  assert.equal(last?.final, true, 'the others are told it is back, as a final move');
  near(last.x, after.x, 'the final move says where'); near(last.y, after.y, 'the final move says where');
  await page.close();
});

test('a drag that loses pointer capture puts the print back where it started', async () => {
  const page = await demo();
  const s = await look(page);
  await press(page, s.screen, -200, -120);
  await page.evaluate(() => document.getElementById('c').releasePointerCapture(window.__pid));
  await page.waitForTimeout(50);
  await page.mouse.up(); await page.waitForTimeout(150);
  const q = await printAt(page, s.top);
  near(q.wx, s.at.x, 'x back'); near(q.wy, s.at.y, 'y back');
  await page.close();
});

test('a normal drop stays where it was dropped: the lost capture after pointerup does nothing', async () => {
  const page = await demo();
  const s = await look(page);
  await press(page, s.screen, -200, -120);
  await letGoStill(page);
  const q = await printAt(page, s.top);
  near(q.wx, s.at.x - 200, 'x where dropped'); near(q.wy, s.at.y - 120, 'y where dropped');
  await page.close();
});

test('a photo pulled out of the deck sheet and cancelled goes back to its deck', async () => {
  const page = await demo();
  const s = await look(page);
  await page.mouse.click(s.screen.x, s.screen.y);
  await page.locator('#deckbox').waitFor({ state: 'visible', timeout: 5000 });
  await page.locator('#deckbox .sheet').evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const tile = page.locator('#decktiles [data-pid] >> nth=0'), pid = await tile.getAttribute('data-pid'), box = await tile.boundingBox();
  const home = await printAt(page, pid);
  await press(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, -250, -10, 30);
  await page.waitForTimeout(50);
  const mid = await printAt(page, pid);
  assert.ok(mid.x !== home.x || mid.y !== home.y, 'it was pulled out');
  await page.evaluate(() => document.getElementById('c').dispatchEvent(new PointerEvent('pointercancel', { pointerId: window.__pid, bubbles: true })));
  await page.mouse.up(); await page.waitForTimeout(100);
  const q = await printAt(page, pid);
  assert.deepEqual({ anchor: q.anchor, x: q.x, y: q.y }, { anchor: home.anchor, x: home.x, y: home.y }, 'back on its deck');
  await page.close();
});

test('dragged across the shared edge, a print changes screen only once its centre is the buffer past it', async () => {
  const page = await demo();
  const s = await look(page);
  const seam = s.them.x;   // Sam's left edge, in world x
  const toCentre = (wx) => wx - (s.at.x + s.w / 2);
  await press(page, s.screen, toCentre(seam + 10), 0);
  assert.equal((await printAt(page, s.top)).anchor, s.me, '10 px past the seam: still mine');
  await page.mouse.move(s.screen.x + toCentre(seam + 40), s.screen.y); await page.waitForTimeout(30);
  assert.equal((await printAt(page, s.top)).anchor, s.sam, '40 px past: Sam\'s');
  await page.mouse.move(s.screen.x + toCentre(seam - 10), s.screen.y); await page.waitForTimeout(30);
  assert.equal((await printAt(page, s.top)).anchor, s.sam, '10 px back: no flick back');
  await page.mouse.move(s.screen.x + toCentre(seam - 40), s.screen.y); await page.waitForTimeout(30);
  assert.equal((await printAt(page, s.top)).anchor, s.me, '40 px back: mine again');
  await letGoStill(page);
  await page.close();
});

test('let go with its centre just over Sam\'s screen, a print snaps fully onto Sam\'s screen', async () => {
  const page = await demo();
  const s = await look(page);
  await press(page, s.screen, s.them.x + 30 - (s.at.x + s.w / 2), 0);
  await letGoStill(page);
  const q = await printAt(page, s.top);
  assert.equal(q.anchor, s.sam);
  assert.ok(q.x >= 0 && q.x + q.w <= s.them.w && q.y >= 0 && q.y + q.h <= s.them.h, `fully on Sam's screen: ${JSON.stringify(q)}`);
  await page.close();
});

test('let go with its centre just inside my screen but over the edge, a print snaps fully onto mine', async () => {
  const page = await demo();
  const s = await look(page);
  await press(page, s.screen, s.them.x - 20 - (s.at.x + s.w / 2), 0);
  await letGoStill(page);
  const q = await printAt(page, s.top);
  assert.equal(q.anchor, s.me);
  assert.ok(q.x >= 0 && q.x + q.w <= s.mine.w, `fully on my screen: ${JSON.stringify(q)}`);
  await page.close();
});

test('if Sam\'s screen is smaller than the print it can\'t take it: the print snaps back, with Send to…', async () => {
  const page = await demo();
  const s = await look(page);
  await page.evaluate((sam) => { window.__t.net.peers[sam].w = 100; }, s.sam);
  await press(page, s.screen, s.them.x + 30 - (s.at.x + s.w / 2), 0);
  await letGoStill(page);
  const q = await printAt(page, s.top);
  assert.equal(q.anchor, s.me, 'back on my screen');
  near(q.wx, s.at.x, 'back where it started'); near(q.wy, s.at.y, 'back where it started');
  await page.locator('#sendbox').waitFor({ state: 'visible', timeout: 3000 });
  await page.close();
});

// jtbinith on PR #243: the 40 px rule is kept only when a print comes to rest (D-25), so my window shrinking or
// growing moves none of my prints and tells nobody anything; Tidy up brings back any it leaves out of view
const places = (page) => page.evaluate(() => Object.fromEntries([...window.__t.prints.values()].map((p) => [p.pid, `${p.anchor}|${p.x}|${p.y}`])));
test('when my window shrinks and grows again, none of my prints moves and no move is sent', async () => {
  const page = await demo();
  const s = await look(page);
  assert.ok(s.at.y - s.mine.y > 400 - 40, 'my stack is low enough that a 400 px window would leave less than 40 px of it');
  const before = await places(page);
  await spySends(page);
  await page.setViewportSize({ width: 1280, height: 400 });
  await page.waitForTimeout(300);
  assert.deepEqual(await places(page), before, 'nothing moved when the window shrank');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(300);
  assert.deepEqual(await places(page), before, 'nothing moved when it grew again');
  assert.deepEqual((await sent(page)).filter((m) => m.t === 'move' || m.t === 'moves'), [], 'no move sent');
  await page.close();
});

test('Tidy up, in the menu\'s View group, brings every print of my screen back fully into view and tells the others', async () => {
  const page = await demo();
  const s = await look(page);
  const btn = page.locator('#menubox .mcard #tidy');
  assert.equal(await btn.count(), 1, 'a Tidy up item in the menu');
  assert.equal(await btn.locator('b').textContent(), 'Tidy up');
  assert.equal(await btn.locator('small').textContent(), 'Bring every photo back onto this screen');
  assert.ok(await page.evaluate(() => { const b = document.getElementById('tidy'), g = [...document.querySelectorAll('#menubox .mgroup')].find((x) => x.textContent === 'View'); return b.classList.contains('item') && g.nextElementSibling.contains(b); }), 'an .item in the View group');
  const samPrint = await page.evaluate((sam) => { const p = [...window.__t.prints.values()].find((q) => q.anchor === sam); return p && { pid: p.pid, x: p.x, y: p.y }; }, s.sam);
  await page.evaluate((pids) => { for (const pid of pids) { const p = window.__t.prints.get(pid); p.x = -3000; p.y = 5000; } }, s.pids);
  await spySends(page);
  await page.locator('#menu').click();
  await page.locator('#menubox .sheet').evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  await btn.click();
  await page.waitForTimeout(400);
  for (const pid of s.pids) {
    const q = await printAt(page, pid);
    assert.equal(q.anchor, s.me);
    assert.ok(q.x >= 0 && q.x + q.w <= s.mine.w && q.y >= 0 && q.y + q.h <= s.mine.h, `fully in view: ${JSON.stringify(q)}`);
  }
  const moves = (await sent(page)).filter((m) => (m.t === 'move' && s.pids.includes(m.pid)) || (m.t === 'moves' && m.pids.includes(s.top)));
  assert.equal(moves.length, 1, 'one final move for the deck');
  assert.equal(moves[0].final, true);
  if (samPrint) { const q = await printAt(page, samPrint.pid); assert.deepEqual({ x: q.x, y: q.y }, { x: samPrint.x, y: samPrint.y }, 'a print on Sam\'s screen is Sam\'s to tidy'); }
  await page.close();
});

// Qodo on #81: a deck can hold prints of different sizes, so Tidy up fits the whole deck, not just one of them
test('Tidy up brings every member of a deck of different sizes fully into view', async () => {
  const page = await demo();
  const s = await look(page);
  assert.ok(s.pids.length >= 2, 'my stack holds more than one print');
  // the first of the deck in the page's order is a short one, as a file with no thumbnail is
  await page.evaluate((pids) => {
    const ps = [...window.__t.prints.values()].filter((p) => pids.includes(p.pid));
    ps[0].h = 110; for (const p of ps) { p.x = 5000; p.y = 5000; }
  }, s.pids);
  await page.locator('#menu').click();
  await page.locator('#menubox .sheet').evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  await page.locator('#tidy').click();
  await page.waitForTimeout(400);
  for (const pid of s.pids) {
    const q = await printAt(page, pid);
    assert.ok(q.x >= 0 && q.x + q.w <= s.mine.w && q.y >= 0 && q.y + q.h <= s.mine.h, `fully in view: ${JSON.stringify(q)}`);
  }
  await page.close();
});

// Qodo on #81: my own screen always takes a print let go on it, even one bigger than it (up to 400 px from another device)
test('a print taller than my screen, let go on my screen, stays there with no Send to…', async () => {
  const page = await demo();
  const s = await look(page);
  const mid = await page.evaluate(({ pids, H }) => {
    const t = window.__t;
    for (const pid of pids) { const p = t.prints.get(pid); p.h = H + 40; p.y = -20; }
    const p = t.prints.get(pids[0]), [x] = t.world(p), [mx] = t.layout.pos[t.id] || [0, 0];
    return { x: x - mx + p.w / 2, y: H / 2 };
  }, { pids: s.pids, H: s.mine.h });
  const before = await printAt(page, s.top);
  await press(page, mid, -200, 0);
  await letGoStill(page);
  const q = await printAt(page, s.top);
  assert.equal(q.anchor, s.me);
  near(q.wx, before.wx - 200, 'it stays where it was let go');
  assert.ok(await page.locator('#sendbox').isHidden(), 'no Send to…: my screen took it');
  await page.close();
});
