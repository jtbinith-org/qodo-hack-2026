// #215: demo mode teaches sending one photo. Tap my stack to open it, then drag one photo out of it onto
// Sam's phone, and only that one goes across. These run the real page in a real browser with a real
// mouse drag. Demo mode makes no network requests, so any request off 127.0.0.1 fails the test.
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

// the page once Sam's first photo is in and the hint is showing
async function demo(viewport = { width: 1280, height: 800 }) {
  const page = await browser.newPage({ viewport });
  const off = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (/^(https?|wss?):$/.test(u.protocol) && u.hostname !== '127.0.0.1') off.push(r.url()); });   // blob: and data: are the page's own
  await page.goto(BASE);
  await page.locator('#demohint').waitFor({ state: 'visible', timeout: 20000 });
  return { page, off };
}
const hint = (page) => page.locator('#demohint span').textContent();
// is the middle of this element the thing on top there (nothing covering it)?
const onTop = (page, sel) => page.locator(sel).first().evaluate((el) => {
  const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
  const was = el.style.pointerEvents; el.style.pointerEvents = 'auto';   // the hint lets clicks through, so make it findable for this look
  const top = document.elementFromPoint(x, y); el.style.pointerEvents = was;
  return x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight && !!top && (el === top || el.contains(top));
});
// my stack, where demo mode puts it (addMine): on a laptop at (400, max(150, H - 340)) in table space
async function openStack(page) {
  const { width, height } = page.viewportSize();
  const at = width < 700 ? { x: 16, y: 262 } : { x: 400, y: Math.max(150, height - 340) };
  await page.mouse.click(at.x + 70, at.y + 70);
  await page.locator('#deckbox').waitFor({ state: 'visible', timeout: 5000 });
  await page.locator('#deckbox .sheet').evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));   // the sheet has slid up
}
// press on a tile, move to a point (an element's middle, or x/y), then let go; midway() runs halfway, still held
async function dragOut(page, tileSel, to, midway = async () => {}) {
  const t = await page.locator(tileSel).boundingBox();
  const end = typeof to === 'string' ? await page.locator(to).boundingBox() : { x: to.x, y: to.y, width: 0, height: 0 };
  const sx = t.x + t.width / 2, sy = t.y + t.height / 2, ex = end.x + end.width / 2, ey = end.y + end.height / 2;
  await page.mouse.move(sx, sy); await page.mouse.down();
  for (let i = 1; i <= 30; i++) { await page.mouse.move(sx + (ex - sx) * i / 30, sy + (ey - sy) * i / 30); await page.waitForTimeout(16); if (i === 15) await midway(); }
  await page.mouse.up();
}

test('the hint first says to tap my stack, then once it is open to drag one photo onto Sam’s phone', async () => {
  const { page, off } = await demo();
  assert.equal(await hint(page), 'Your turn: tap your stack to open it');
  await openStack(page);
  assert.equal(await hint(page), 'Now drag one photo onto Sam’s phone. Only that one goes across');
  assert.ok(await onTop(page, '#demohint'), 'the second hint shows over the open stack');
  assert.ok(await onTop(page, '#demophone .ph'), 'Sam’s phone stays in sight while my stack is open');
  for (const pid of await page.locator('#decktiles [data-pid]').evaluateAll((els) => els.map((e) => e.dataset.pid)))
    assert.ok(await onTop(page, `#decktiles [data-pid="${pid}"]`), 'nothing covers a photo in my open stack');
  assert.deepEqual(off, []);
  await page.close();
});

test('closing my stack without dragging takes the hint back to the first step', async () => {
  const { page } = await demo();
  await openStack(page);
  await page.keyboard.press('Escape');
  await page.locator('#deckbox').waitFor({ state: 'hidden', timeout: 5000 });
  assert.equal(await hint(page), 'Your turn: tap your stack to open it');
  await page.close();
});

test('one photo dragged out of my open stack onto Sam’s phone goes across alone, then the ending shows', async () => {
  const { page, off } = await demo();
  await openStack(page);
  const tiles = page.locator('#decktiles [data-pid]');
  assert.equal(await tiles.count(), 2);
  const name = (await tiles.first().getAttribute('aria-label')).split(',')[0];
  const onSam = await page.locator('#demoscreen > *').count();
  await dragOut(page, '#decktiles [data-pid] >> nth=0', '#demophone .ph');
  await page.locator('#demoend').waitFor({ state: 'visible', timeout: 15000 });
  assert.equal(await page.locator('#demowhat').textContent(), `${name}, from your screen to Sam’s phone`);
  assert.equal(await page.locator('#demoscreen > *').count(), onSam + 1, 'only the dragged photo reaches Sam’s phone');
  assert.deepEqual(off, []);
  await page.close();
});

test('on a narrow phone the hint fits on screen in both steps', async () => {
  const { page } = await demo({ width: 390, height: 844 });
  const fits = () => page.locator('#demohint').evaluate((el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; });
  assert.ok(await fits(), 'step 1 fits');
  await openStack(page);
  assert.equal(await hint(page), 'Now drag one photo onto Sam’s phone. Only that one goes across');
  assert.ok(await fits(), 'step 2 fits');
  assert.ok(await onTop(page, '#demohint'), 'step 2 shows over the open stack');
  await page.close();
});

test('while I drag a photo out of my stack the hint still says to drag it onto Sam’s phone, and goes back if I drop it on my table (Qodo on #216)', async () => {
  const { page } = await demo();
  await openStack(page);
  let during = '';
  await dragOut(page, '#decktiles [data-pid] >> nth=0', { x: 300, y: 300 }, async () => { during = await hint(page); });
  assert.equal(during, 'Now drag one photo onto Sam’s phone. Only that one goes across');
  await page.waitForTimeout(300);
  assert.equal(await hint(page), 'Your turn: tap your stack to open it');
  assert.ok(await page.locator('#demoend').isHidden(), 'nothing went to Sam');
  await page.close();
});
