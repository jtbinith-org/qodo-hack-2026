// #81 blind review of PR #243: a photo added to my deck after my screen shrinks (deckSpot puts it on that deck's
// spot) has no resize memory, so when the screen grows the old photos went back and the new one stayed: one
// stack became two. A stack someone built on after the shrink goes back as one stack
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

test('a photo added to my deck after a shrink stays in that deck when the screen grows again', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(BASE);
  await page.locator('#demohint').waitFor({ state: 'visible', timeout: 20000 });
  const pids = await page.evaluate(() => {
    const t = window.__t, mine = [...t.prints.values()].filter((p) => p.anchor === t.id && p.owner === t.id);
    const old = mine.slice(0, -1), added = mine.slice(-1);
    for (const p of old) { p.x = 100; p.y = 650; }        // my deck, low on the screen
    for (const p of added) { p.x = 600; p.y = 150; }      // not yet in the deck; a short screen doesn't move it
    return { old: old.map((p) => p.pid), added: added.map((p) => p.pid) };
  });
  assert.ok(pids.old.length && pids.added.length, 'at least two photos of mine');
  await page.setViewportSize({ width: 1280, height: 400 });
  await page.waitForTimeout(300);
  // a new photo goes on my deck at its spot now (deckSpot): it joins the stack the resize moved
  const deck = await page.evaluate((pids) => {
    const t = window.__t, top = t.prints.get(pids.old[0]);
    for (const pid of pids.added) { const p = t.prints.get(pid); p.x = top.x; p.y = top.y; }
    return t.decks().filter((d) => d.anchor === t.id && d.owner === t.id && d.pids.includes(pids.old[0]))[0].pids.length;
  }, pids);
  assert.equal(deck, pids.old.length + pids.added.length, 'one stack on the short screen');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(300);
  const at = await page.evaluate((pids) => Object.fromEntries([...pids.old, ...pids.added].map((pid) => { const p = window.__t.prints.get(pid); return [pid, `${p.x},${p.y}`]; })), pids);
  const spots = new Set(Object.values(at));
  assert.equal(spots.size, 1, `the stack stays one stack when the screen grows: ${JSON.stringify(at)}`);
  assert.deepEqual([...spots], ['100,650'], 'and it goes back where my deck was before the shrink');
  await page.close();
});
