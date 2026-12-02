// #81 blind review of PR #243: two of my decks that a shrinking screen pushes to the same spot become one deck, so
// when the screen grows again they don't each go back where they were (the resize remembers by place, not by deck)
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

test('two decks in one column, pushed in by a short screen, each go back to their own place when it grows', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(BASE);
  await page.locator('#demohint').waitFor({ state: 'visible', timeout: 20000 });
  const pids = await page.evaluate(() => {
    const t = window.__t, mine = [...t.prints.values()].filter((p) => p.anchor === t.id && p.owner === t.id);
    // two decks of mine, one above the other in the same column, both low on the screen
    const a = mine.slice(0, 1), b = mine.slice(1);
    for (const p of a) { p.x = 100; p.y = 600; }
    for (const p of b) { p.x = 100; p.y = 700; }
    return { a: a.map((p) => p.pid), b: b.map((p) => p.pid) };
  });
  assert.ok(pids.a.length && pids.b.length, 'two decks of mine');
  await page.setViewportSize({ width: 1280, height: 400 });
  await page.waitForTimeout(300);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(300);
  const at = await page.evaluate((pids) => Object.fromEntries([...pids.a, ...pids.b].map((pid) => { const p = window.__t.prints.get(pid); return [pid, { x: p.x, y: p.y }]; })), pids);
  for (const pid of pids.a) assert.deepEqual(at[pid], { x: 100, y: 600 }, `deck A's ${pid} back at its place`);
  for (const pid of pids.b) assert.deepEqual(at[pid], { x: 100, y: 700 }, `deck B's ${pid} back at its place`);
  await page.close();
});
