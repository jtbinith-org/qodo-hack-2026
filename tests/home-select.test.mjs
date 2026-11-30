// #218: the home page's words can be selected and copied, while the table still never highlights text on a drag.
// A real browser on the page served from 127.0.0.1; the room server is blocked, nothing here needs it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from './serve.mjs';

let server, browser, BASE;
before(async () => {
  server = await serve(0);
  BASE = `http://127.0.0.1:${server.address().port}/index.html`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

async function page(url) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await p.route(/supabase\.co/, (r) => r.abort());
  await p.goto(url);
  return p;
}

test('dragging across the home page’s headline selects its words', async () => {
  const p = await page(BASE);
  const h1 = p.locator('#heapsite h1');
  await h1.waitFor({ state: 'visible', timeout: 15000 });
  const b = await h1.boundingBox();
  await p.mouse.move(b.x + 4, b.y + b.height / 2); await p.mouse.down();
  await p.mouse.move(b.x + b.width - 4, b.y + b.height / 2, { steps: 12 }); await p.mouse.up();
  const picked = await p.evaluate(() => String(document.getElementById('heapsite').shadowRoot.getSelection?.() || document.getSelection()).trim());
  assert.ok(picked.length > 5, `some of the headline is selected (got "${picked}")`);
  await p.close();
});

test('dragging a photo across the table highlights no text (Qodo on #219)', async () => {
  const p = await page(BASE + '?demo');
  await p.locator('#demohint').waitFor({ state: 'visible', timeout: 20000 });   // Sam's photo is on my table
  const { width, height } = p.viewportSize();
  const at = { x: 400 + 70, y: Math.max(150, height - 340) + 70 };   // my stack (demo mode's addMine)
  await p.mouse.move(at.x, at.y); await p.mouse.down();
  await p.mouse.move(at.x - 300, at.y - 250, { steps: 20 });   // across the panel's words and the top bar
  await p.mouse.up();
  assert.equal(await p.evaluate(() => String(document.getSelection()).trim()), '', 'nothing is highlighted');
  assert.equal(await p.evaluate(() => getComputedStyle(document.body).userSelect), 'none');
  await p.close();
});

test('selected home page words copy to the clipboard (Qodo on #219)', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const p = await ctx.newPage();
  await p.route(/supabase\.co/, (r) => r.abort());
  await p.goto(BASE);
  const h1 = p.locator('#heapsite h1');
  await h1.waitFor({ state: 'visible', timeout: 15000 });
  await h1.dblclick();
  await p.keyboard.press('Control+C');
  const copied = (await p.evaluate(() => navigator.clipboard.readText())).trim();
  assert.ok(copied.length > 2 && (await h1.textContent()).toUpperCase().includes(copied.toUpperCase()), `a word of the headline is copied (got "${copied}")`);
  await ctx.close();
});
