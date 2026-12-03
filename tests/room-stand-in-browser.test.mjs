// The room server's stand-in in a real browser (#180): useStandIn swaps vendor/supabase.js for the stand-in's page
// code, carries messages between pages through the test process and records any attempt to reach Supabase.
// Served from 127.0.0.1. As a safety net under the stand-in, every request and WebSocket to Supabase is also
// blocked by the test itself, so even a broken stand-in reaches nothing
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { serve } from './serve.mjs';
import { createHub, useStandIn, STAND_IN_PRESENCE_LAG } from '../scripts/room-stand-in.mjs';

let server, browser, BASE;
before(async () => {
  server = await serve(0);
  BASE = `http://127.0.0.1:${server.address().port}/index.html`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

async function context(hub) {
  const ctx = await browser.newContext();
  await ctx.route(/\.supabase\.co\//, (r) => r.abort());           // the safety net: registered first, so the stand-in's own handlers win
  await ctx.routeWebSocket(/\.supabase\.co\//, (ws) => ws.close());
  await useStandIn(ctx, hub);
  return ctx;
}
// a page in the room: one channel on `topic` with presence key `key`, keeping what it hears
async function inRoom(ctx, topic, key) {
  const p = await ctx.newPage();
  await p.goto(BASE);
  await p.evaluate(([topic, key]) => {
    const client = window.supabase.createClient('https://example.supabase.co', 'sb_publishable_x');
    const ch = client.channel(topic, { config: { broadcast: { self: false }, presence: { key } } });
    window.__heard = []; window.__keys = []; window.__status = [];
    ch.on('broadcast', { event: 'hi' }, ({ payload }) => window.__heard.push(payload));
    ch.on('presence', { event: 'sync' }, () => window.__keys.push(Object.keys(ch.presenceState()).sort().join()));
    ch.subscribe((s) => { window.__status.push(s); if (s === 'SUBSCRIBED') ch.track({ name: key }); });
    window.__ch = ch;
  }, [topic, key]);
  return p;
}
const lastKeys = (p) => p.evaluate(() => window.__keys.at(-1));
const waitKeys = (p, keys) => p.waitForFunction((k) => window.__keys.at(-1) === k, keys, { timeout: 3000 }).then(() => true, () => false);

test('a page loads the stand-in in place of vendor/supabase.js, and messages and presence pass between pages', async () => {
  const hub = createHub(), ctx = await context(hub);
  const topic = 'heap:BROWSER' + Date.now();
  const a = await inRoom(ctx, topic, 'dev-a'), b = await inRoom(ctx, topic, 'dev-b');
  assert.equal(await waitKeys(a, 'dev-a,dev-b'), true, `a sees both (${await lastKeys(a)})`);
  assert.equal(await waitKeys(b, 'dev-a,dev-b'), true, `b sees both (${await lastKeys(b)})`);
  assert.deepEqual(await a.evaluate(() => window.__status), ['SUBSCRIBED']);
  await a.evaluate(() => { for (let n = 0; n < 20; n++) window.__ch.send({ type: 'broadcast', event: 'hi', payload: { n } }); });
  const all = await b.waitForFunction(() => window.__heard.length === 20, null, { timeout: 3000 }).then(() => true, () => false);
  assert.equal(all, true, 'b heard all 20');
  assert.deepEqual((await b.evaluate(() => window.__heard)).map((m) => m.n), [...Array(20).keys()], 'in the order they were sent');
  assert.deepEqual(await a.evaluate(() => window.__heard), [], 'not the sender');
  assert.deepEqual(hub.problems, []);
  await ctx.close();
});

test('a page that navigates away or closes leaves the room at once', async () => {
  const hub = createHub(), ctx = await context(hub);
  const topic = 'heap:LEAVE' + Date.now();
  const a = await inRoom(ctx, topic, 'dev-a'), b = await inRoom(ctx, topic, 'dev-b'), c = await inRoom(ctx, topic, 'dev-c');
  assert.equal(await waitKeys(a, 'dev-a,dev-b,dev-c'), true, `all three in (${await lastKeys(a)})`);
  await b.goto(BASE + '?again');   // a new document: the old one's channels are gone
  assert.equal(await waitKeys(a, 'dev-a,dev-c'), true, `b navigated away (${await lastKeys(a)})`);
  await c.evaluate(() => history.replaceState(null, '', '?same-page'));   // the same document: c is still here
  await new Promise((r) => setTimeout(r, STAND_IN_PRESENCE_LAG * 3));
  assert.equal(await lastKeys(a), 'dev-a,dev-c', 'a change of address in the same page is not leaving');
  await c.close();
  assert.equal(await waitKeys(a, 'dev-a'), true, `c closed (${await lastKeys(a)})`);
  assert.deepEqual(hub.problems, []);
  await ctx.close();
});

test('any request or WebSocket to *.supabase.co is recorded in hub.problems, and none gets out', async () => {
  const hub = createHub(), ctx = await context(hub);
  const p = await ctx.newPage();
  await p.goto(BASE);
  await p.evaluate(async () => {
    await fetch('https://leak-check.supabase.co/rest/v1/').catch(() => {});
    await fetch('https://leak-port.supabase.co:4443/rest/v1/').catch(() => {});   // an explicit port (Qodo on #223)
    await new Promise((ok) => { const s = document.createElement('script'); s.src = 'https://leak-vendor.supabase.co/vendor/supabase.js'; s.onload = s.onerror = ok; document.head.append(s); setTimeout(ok, 2000); });   // a remote vendor script (Qodo on #223)
    await new Promise((ok) => { const ws = new WebSocket('wss://leak-check.supabase.co/realtime/v1/websocket'); ws.onclose = ws.onerror = () => ok(); setTimeout(ok, 2000); });
  });
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(hub.problems.some((x) => /request/i.test(x) && x.includes('leak-check.supabase.co/rest')), `a request: ${JSON.stringify(hub.problems)}`);
  assert.ok(hub.problems.some((x) => /websocket/i.test(x) && x.includes('leak-check.supabase.co/realtime')), `a WebSocket: ${JSON.stringify(hub.problems)}`);
  assert.ok(hub.problems.some((x) => x.includes('leak-port.supabase.co:4443')), `a request on a port: ${JSON.stringify(hub.problems)}`);
  assert.ok(hub.problems.some((x) => x.includes('leak-vendor.supabase.co/vendor/supabase.js')), `a remote vendor script: ${JSON.stringify(hub.problems)}`);
  await ctx.close();
});

test('a POST to Supabase\'s broadcast endpoint is answered by the stand-in, 202, and reaches the topic; it never leaves the machine (#168)', async () => {
  const hub = createHub(), ctx = await context(hub);
  const topic = 'heap:REST' + Date.now();
  const b = await inRoom(ctx, topic + ':b', 'dev-b'), a = await inRoom(ctx, topic, 'dev-a');
  await new Promise((r) => setTimeout(r, STAND_IN_PRESENCE_LAG * 2));
  const status = await a.evaluate(async (t) => {
    const r = await fetch('https://nyvutckalryqakntkluw.supabase.co/realtime/v1/api/broadcast', { method: 'POST',
      headers: { apikey: 'sb_publishable_x', 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ topic: t, event: 'hi', payload: { n: 7 }, private: false }] }) }).catch((e) => e.message);
    return r.status ?? r;
  }, topic + ':b');
  assert.equal(status, 202);
  const heard = await b.waitForFunction(() => window.__heard.length === 1, null, { timeout: 3000 }).then(() => b.evaluate(() => window.__heard), () => []);
  assert.deepEqual(heard, [{ n: 7 }]);
  assert.deepEqual(hub.problems, [], 'not a leak');
  await a.evaluate(() => fetch('https://nyvutckalryqakntkluw.supabase.co/realtime/v1/api/other', { method: 'POST', body: '{}' }).catch(() => {}));
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(hub.problems.some((x) => x.includes('/realtime/v1/api/other')), `any other address is still a leak: ${JSON.stringify(hub.problems)}`);
  // another Supabase project's broadcast endpoint isn't ours: a leak (Qodo on #279)
  const other = await a.evaluate(async (t) => {
    const r = await fetch('https://otherproject.supabase.co/realtime/v1/api/broadcast', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ topic: t, event: 'hi', payload: { n: 8 }, private: false }] }) }).catch(() => null);
    return r?.status ?? null;
  }, topic + ':b');
  await new Promise((r) => setTimeout(r, 300));
  assert.notEqual(other, 202, 'not answered by the stand-in');
  assert.ok(hub.problems.some((x) => x.includes('otherproject.supabase.co')), `another project's endpoint is a leak: ${JSON.stringify(hub.problems)}`);
  assert.deepEqual(await b.evaluate(() => window.__heard), [{ n: 7 }], 'and nothing reached the topic');
  await ctx.close();
});
