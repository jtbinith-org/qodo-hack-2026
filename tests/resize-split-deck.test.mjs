// #81, jtbinith on PR #243: my window changing size moves none of my prints (D-25 keeps the 40 px rule for when a
// print comes to rest), so a photo added to my deck while the window is short stays one stack with it after it grows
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

test('a photo added to my deck while my window is short stays in that deck, in its place, after it grows', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(BASE);
  await page.locator('#demohint').waitFor({ state: 'visible', timeout: 20000 });
  const pids = await page.evaluate(() => {
    const t = window.__t, mine = [...t.prints.values()].filter((p) => p.anchor === t.id && p.owner === t.id);
    const old = mine.slice(0, -1), added = mine.slice(-1);
    for (const p of old) { p.x = 100; p.y = 650; }        // my deck, below where a 400 px window ends
    for (const p of added) { p.x = 600; p.y = 150; }      // not yet in the deck
    return { old: old.map((p) => p.pid), added: added.map((p) => p.pid) };
  });
  assert.ok(pids.old.length && pids.added.length, 'at least two photos of mine');
  await page.setViewportSize({ width: 1280, height: 400 });
  await page.waitForTimeout(300);
  // a new photo goes on my deck at its spot (deckSpot): the short window hasn't moved the deck
  const deck = await page.evaluate((pids) => {
    const t = window.__t, top = t.prints.get(pids.old[0]), spot = `${top.x},${top.y}`;
    for (const pid of pids.added) { const p = t.prints.get(pid); p.x = top.x; p.y = top.y; }
    return { spot, n: t.decks().filter((d) => d.anchor === t.id && d.owner === t.id && d.pids.includes(pids.old[0]))[0].pids.length };
  }, pids);
  assert.equal(deck.spot, '100,650', 'the short window left my deck where it was');
  assert.equal(deck.n, pids.old.length + pids.added.length, 'one stack on the short window');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(300);
  const at = await page.evaluate((pids) => Object.fromEntries([...pids.old, ...pids.added].map((pid) => { const p = window.__t.prints.get(pid); return [pid, `${p.x},${p.y}`]; })), pids);
  assert.deepEqual([...new Set(Object.values(at))], ['100,650'], `one stack, where my deck always was: ${JSON.stringify(at)}`);
  await page.close();
});
