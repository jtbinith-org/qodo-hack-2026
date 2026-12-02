// #81, jtbinith on PR #243: my window changing size moves none of my prints (D-25 keeps the 40 px rule for when a
// print comes to rest), so two decks low on my screen stay apart and where they are, while it is short and after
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

test('two decks low on my screen stay where they are while my window is short and after it grows', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(BASE);
  await page.locator('#demohint').waitFor({ state: 'visible', timeout: 20000 });
  const pids = await page.evaluate(() => {
    const t = window.__t, mine = [...t.prints.values()].filter((p) => p.anchor === t.id && p.owner === t.id);
    // two decks of mine, one above the other in the same column, both below where a 400 px window ends
    const a = mine.slice(0, 1), b = mine.slice(1);
    for (const p of a) { p.x = 100; p.y = 600; }
    for (const p of b) { p.x = 100; p.y = 700; }
    return { a: a.map((p) => p.pid), b: b.map((p) => p.pid) };
  });
  assert.ok(pids.a.length && pids.b.length, 'two decks of mine');
  const at = () => page.evaluate((pids) => Object.fromEntries([...pids.a, ...pids.b].map((pid) => { const p = window.__t.prints.get(pid); return [pid, { x: p.x, y: p.y }]; })), pids);
  const check = (now, when) => {
    for (const pid of pids.a) assert.deepEqual(now[pid], { x: 100, y: 600 }, `deck A's ${pid} in its place ${when}`);
    for (const pid of pids.b) assert.deepEqual(now[pid], { x: 100, y: 700 }, `deck B's ${pid} in its place ${when}`);
  };
  await page.setViewportSize({ width: 1280, height: 400 });
  await page.waitForTimeout(300);
  check(await at(), 'while the window is short');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(300);
  check(await at(), 'after it grows');
  await page.close();
});
