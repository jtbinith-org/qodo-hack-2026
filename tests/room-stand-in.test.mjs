// The room server's stand-in (#180): the browser tests and the device check run against it, so they use none of
// the Supabase free plan's Realtime messages. Here its hub is driven with plain functions and mocked timers, no browser:
// each "page" is a plain object that runs the stand-in's page code, as the routed vendor/supabase.js does in a browser
import { test, mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join as path } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as standIn from '../scripts/room-stand-in.mjs';
import { createHub, pageCode, STAND_IN_LAG, STAND_IN_PRESENCE_LAG, STAND_IN_SUBSCRIBE_LAG, STAND_IN_MAX_BYTES } from '../scripts/room-stand-in.mjs';

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 }));
afterEach(() => mock.timers.reset());

// a page: runs the page code in its own window, wired to the hub the way useStandIn wires a browser page
function page(hub) {
  const win = {};
  const link = hub.connect((list) => win.__roomIn(list));
  win.__roomOut = (m) => link.out(m);
  pageCode(win);
  return { win, link, client: win.supabase.createClient('https://example.supabase.co', 'sb_publishable_x') };
}
// a channel on a topic that keeps what it hears
function join(p, topic, { self = false, key, sync = false } = {}) {
  const config = { broadcast: { self }, ...(key ? { presence: { key } } : {}) };
  const ch = p.client.channel(topic, { config }), heard = [], syncs = [], status = [];
  ch.on('broadcast', { event: 'hi' }, (m) => heard.push(m.payload));
  ch.on('presence', { event: 'sync' }, () => syncs.push(ch.presenceState()));
  ch.subscribe((s) => status.push(s));
  if (sync) mock.timers.tick(STAND_IN_PRESENCE_LAG);   // past the join's own presence sync
  syncs.length = 0;
  return { ch, heard, syncs, status };
}

test('the stand-in has named limits: lag per broadcast, per presence sync, per subscribe, and the free plan\'s message size', () => {
  assert.equal(STAND_IN_LAG, 30);
  assert.equal(STAND_IN_PRESENCE_LAG, 100);
  assert.equal(STAND_IN_SUBSCRIBE_LAG, 10);
  assert.equal(STAND_IN_MAX_BYTES, 256 * 1024);
});

test('a broadcast reaches every other subscriber of its topic after STAND_IN_LAG, never the sender and never another topic', () => {
  const hub = createHub();
  const a = join(page(hub), 'heap:ONE'), b = join(page(hub), 'heap:ONE'), c = join(page(hub), 'heap:ONE'), d = join(page(hub), 'heap:TWO');
  mock.timers.tick(STAND_IN_SUBSCRIBE_LAG);
  a.ch.send({ type: 'broadcast', event: 'hi', payload: { n: 1 } });
  mock.timers.tick(STAND_IN_LAG - 1);
  assert.deepEqual([b.heard, c.heard], [[], []], 'not before STAND_IN_LAG');
  mock.timers.tick(1);
  assert.deepEqual([a.heard, b.heard, c.heard, d.heard], [[], [{ n: 1 }], [{ n: 1 }], []]);
});

test('with self: true the sender hears its own broadcast too', () => {
  const hub = createHub();
  const a = join(page(hub), 'heap:ONE', { self: true }), b = join(page(hub), 'heap:ONE');
  mock.timers.tick(STAND_IN_SUBSCRIBE_LAG);
  a.ch.send({ type: 'broadcast', event: 'hi', payload: { n: 1 } });
  mock.timers.tick(STAND_IN_LAG);
  assert.deepEqual([a.heard, b.heard], [[{ n: 1 }], [{ n: 1 }]]);
});

test('another channel on the sender\'s own page hears it: self: false leaves out only the sending channel', () => {
  const hub = createHub(), p = page(hub);
  const a = join(p, 'heap:ONE'), b = join(p, 'heap:ONE');
  mock.timers.tick(STAND_IN_SUBSCRIBE_LAG);
  a.ch.send({ type: 'broadcast', event: 'hi', payload: { n: 1 } });
  mock.timers.tick(STAND_IN_LAG);
  assert.deepEqual([a.heard, b.heard], [[], [{ n: 1 }]]);
});

test('each receiver gets one topic\'s messages in the order they were sent', () => {
  const hub = createHub();
  const a = join(page(hub), 'heap:ONE'), b = join(page(hub), 'heap:ONE'), c = join(page(hub), 'heap:ONE');
  mock.timers.tick(STAND_IN_SUBSCRIBE_LAG);
  for (let n = 0; n < 5; n++) { (n % 2 ? c : a).ch.send({ type: 'broadcast', event: 'hi', payload: { n } }); mock.timers.tick(n); }
  mock.timers.tick(STAND_IN_LAG);
  assert.deepEqual(b.heard.map((m) => m.n), [0, 1, 2, 3, 4]);
  assert.deepEqual(a.heard.map((m) => m.n), [1, 3]);
  assert.deepEqual(c.heard.map((m) => m.n), [0, 2, 4]);
});

test('the payload arrives as a JSON copy: a change to the sender\'s object afterwards changes nothing, undefined fields are gone', () => {
  const hub = createHub();
  const a = join(page(hub), 'heap:ONE'), b = join(page(hub), 'heap:ONE'), c = join(page(hub), 'heap:ONE');
  mock.timers.tick(STAND_IN_SUBSCRIBE_LAG);
  const payload = { n: 1, gone: undefined, list: [1, 2] };
  a.ch.send({ type: 'broadcast', event: 'hi', payload });
  payload.n = 2; payload.list.push(3);
  mock.timers.tick(STAND_IN_LAG);
  assert.deepEqual(b.heard, [{ n: 1, list: [1, 2] }]);
  assert.equal(Object.hasOwn(b.heard[0], 'gone'), false);
  assert.notEqual(b.heard[0], c.heard[0], 'each receiver has its own copy');
});

test('send and track resolve ok', async () => {
  const hub = createHub(), a = join(page(hub), 'heap:ONE', { key: 'dev-a' });
  mock.timers.tick(STAND_IN_SUBSCRIBE_LAG);
  assert.equal(await a.ch.send({ type: 'broadcast', event: 'hi', payload: {} }), 'ok');
  assert.equal(await a.ch.track({ name: 'A' }), 'ok');
});

test('track adds the device\'s presence and every subscriber, the tracker included, gets sync after STAND_IN_PRESENCE_LAG', () => {
  const hub = createHub();
  const a = join(page(hub), 'heap:ONE', { key: 'dev-a', sync: true }), b = join(page(hub), 'heap:ONE', { key: 'dev-b', sync: true });
  const other = join(page(hub), 'heap:TWO', { key: 'dev-c', sync: true });
  a.ch.track({ name: 'A', w: 900 });
  mock.timers.tick(STAND_IN_PRESENCE_LAG - 1);
  assert.deepEqual([a.syncs, b.syncs], [[], []], 'not before STAND_IN_PRESENCE_LAG');
  mock.timers.tick(1);
  assert.deepEqual(a.syncs, [{ 'dev-a': [{ name: 'A', w: 900 }] }]);
  assert.deepEqual(b.syncs, [{ 'dev-a': [{ name: 'A', w: 900 }] }]);
  assert.deepEqual(other.syncs, [], 'another topic hears nothing');
  assert.deepEqual(b.ch.presenceState(), { 'dev-a': [{ name: 'A', w: 900 }] }, 'presenceState() is { key: [meta] }');
});

test('track again replaces the device\'s presence', () => {
  const hub = createHub();
  const a = join(page(hub), 'heap:ONE', { key: 'dev-a', sync: true }), b = join(page(hub), 'heap:ONE', { key: 'dev-b', sync: true });
  a.ch.track({ name: 'A', w: 900 }); b.ch.track({ name: 'B', w: 390 });
  a.ch.track({ name: 'A', w: 1200 });
  mock.timers.tick(STAND_IN_PRESENCE_LAG);
  assert.deepEqual(b.ch.presenceState(), { 'dev-a': [{ name: 'A', w: 1200 }], 'dev-b': [{ name: 'B', w: 390 }] });
  assert.equal(b.syncs.length, 3, 'a sync for each track');
});

test('a channel that joins gets the room\'s presence in a sync of its own', () => {
  const hub = createHub();
  const a = join(page(hub), 'heap:ONE', { key: 'dev-a', sync: true });
  a.ch.track({ name: 'A' });
  mock.timers.tick(STAND_IN_PRESENCE_LAG);
  const b = join(page(hub), 'heap:ONE', { key: 'dev-b' });
  mock.timers.tick(STAND_IN_PRESENCE_LAG);
  assert.deepEqual(b.ch.presenceState(), { 'dev-a': [{ name: 'A' }] });
});

// found by the two-browser run: the real server sends the room's presence with the join's reply, so a page that
// has just joined learns who is here (and that it keeps time, when alone) at once, not STAND_IN_PRESENCE_LAG later
test('the joining channel\'s own sync comes straight after SUBSCRIBED, not STAND_IN_PRESENCE_LAG later', () => {
  const hub = createHub();
  const a = join(page(hub), 'heap:ONE', { key: 'dev-a', sync: true });
  a.ch.track({ name: 'A' });
  mock.timers.tick(STAND_IN_PRESENCE_LAG);
  const order = [], ch = page(hub).client.channel('heap:ONE', { config: { broadcast: { self: false }, presence: { key: 'dev-b' } } });
  ch.on('presence', { event: 'sync' }, () => order.push(Object.keys(ch.presenceState()).join()));
  ch.subscribe((s) => order.push(s));
  mock.timers.tick(STAND_IN_SUBSCRIBE_LAG);
  assert.deepEqual(order, ['SUBSCRIBED', 'dev-a']);
});

test('a channel without a presence key gets a random one and isn\'t in presence until it tracks', () => {
  const hub = createHub();
  const a = join(page(hub), 'heap:ONE', { key: 'dev-a', sync: true }), s = join(page(hub), 'heap:ONE', { sync: true }), t = join(page(hub), 'heap:ONE', { sync: true });
  a.ch.track({ name: 'A' });
  mock.timers.tick(STAND_IN_PRESENCE_LAG);
  assert.deepEqual(Object.keys(a.ch.presenceState()), ['dev-a'], 'the strangers are not in presence');
  s.ch.track({ name: 'S' }); t.ch.track({ name: 'T' });
  mock.timers.tick(STAND_IN_PRESENCE_LAG);
  const keys = Object.keys(a.ch.presenceState());
  assert.equal(keys.length, 3);
  const random = keys.filter((k) => k !== 'dev-a');
  assert.ok(random.length === 2 && random[0] !== random[1] && random.every((k) => k.length >= 8), `two random keys: ${random}`);
});

test('leaving removes the device from presence and sends sync again', () => {
  const hub = createHub(), pa = page(hub);
  const a = join(pa, 'heap:ONE', { key: 'dev-a', sync: true }), b = join(page(hub), 'heap:ONE', { key: 'dev-b', sync: true });
  a.ch.track({ name: 'A' }); b.ch.track({ name: 'B' });
  mock.timers.tick(STAND_IN_PRESENCE_LAG);
  b.syncs.length = 0;
  pa.client.removeChannel(a.ch);
  mock.timers.tick(STAND_IN_PRESENCE_LAG);
  assert.deepEqual(b.syncs, [{ 'dev-b': [{ name: 'B' }] }]);
});

for (const how of ['a closed page', 'a page that navigates away']) {
  test(`${how} takes all its channels out of the room at once and sends sync again`, () => {
    const hub = createHub(), pa = page(hub);
    const a = join(pa, 'heap:ONE', { key: 'dev-a', sync: true }), a2 = join(pa, 'heap:TWO', { key: 'dev-a', sync: true });
    const b = join(page(hub), 'heap:ONE', { key: 'dev-b', sync: true }), c = join(page(hub), 'heap:TWO', { key: 'dev-c', sync: true });
    a.ch.track({ name: 'A' }); a2.ch.track({ name: 'A' }); b.ch.track({ name: 'B' }); c.ch.track({ name: 'C' });
    mock.timers.tick(STAND_IN_PRESENCE_LAG);
    b.syncs.length = 0; c.syncs.length = 0;
    pa.link.disconnect();   // useStandIn calls this on the page's close and on each main-frame navigation
    mock.timers.tick(STAND_IN_PRESENCE_LAG);
    assert.deepEqual(b.syncs, [{ 'dev-b': [{ name: 'B' }] }]);
    assert.deepEqual(c.syncs, [{ 'dev-c': [{ name: 'C' }] }]);
    b.ch.send({ type: 'broadcast', event: 'hi', payload: { n: 1 } });
    mock.timers.tick(STAND_IN_LAG);
    assert.deepEqual(a.heard, [], 'nothing reaches a page that is gone');
  });
}

test('subscribe(cb) calls cb(\'SUBSCRIBED\') after STAND_IN_SUBSCRIBE_LAG', () => {
  const hub = createHub(), a = join(page(hub), 'heap:ONE');
  mock.timers.tick(STAND_IN_SUBSCRIBE_LAG - 1);
  assert.deepEqual(a.status, []);
  mock.timers.tick(1);
  assert.deepEqual(a.status, ['SUBSCRIBED']);
});

test('removeChannel calls cb(\'CLOSED\') and delivers nothing to or from that channel afterwards', async () => {
  const hub = createHub(), pa = page(hub);
  const a = join(pa, 'heap:ONE', { key: 'dev-a', sync: true }), b = join(page(hub), 'heap:ONE', { key: 'dev-b', sync: true });
  b.ch.send({ type: 'broadcast', event: 'hi', payload: { n: 1 } });   // on its way when a leaves
  assert.equal(await pa.client.removeChannel(a.ch), 'ok');
  assert.deepEqual(a.status, ['SUBSCRIBED', 'CLOSED']);
  b.ch.track({ name: 'B' });
  assert.equal(await a.ch.send({ type: 'broadcast', event: 'hi', payload: { n: 2 } }), 'error');
  assert.equal(await a.ch.track({ name: 'A' }), 'error');
  mock.timers.tick(STAND_IN_PRESENCE_LAG);
  assert.deepEqual(a.heard, [], 'nothing delivered to it, not even what was on its way');
  assert.deepEqual(a.syncs, []);
  assert.deepEqual(b.heard, [], 'nothing from it');
  assert.deepEqual(Object.keys(b.ch.presenceState()), ['dev-b'], 'its track after leaving did nothing');
});

test(`a payload over STAND_IN_MAX_BYTES (${STAND_IN_MAX_BYTES}) is not delivered and is recorded in hub.problems`, () => {
  const hub = createHub();
  const a = join(page(hub), 'heap:ONE'), b = join(page(hub), 'heap:ONE');
  mock.timers.tick(STAND_IN_SUBSCRIBE_LAG);
  a.ch.send({ type: 'broadcast', event: 'hi', payload: { s: 'x'.repeat(STAND_IN_MAX_BYTES / 2) } });
  a.ch.send({ type: 'broadcast', event: 'hi', payload: { s: 'é'.repeat(STAND_IN_MAX_BYTES / 2) } });   // 2 bytes each in UTF-8
  mock.timers.tick(STAND_IN_LAG);
  assert.equal(b.heard.length, 1, 'the one under the limit arrives');
  assert.equal(hub.problems.length, 1);
  assert.match(hub.problems[0], /hi/);
  assert.match(hub.problems[0], /bytes/);
});

test('hub.counts() counts like Supabase: one send to N receivers is 1 + N messages, per event and per device', () => {
  const hub = createHub();
  const a = join(page(hub), 'heap:ONE', { key: 'dev-a', sync: true }), b = join(page(hub), 'heap:ONE', { key: 'dev-b', sync: true });
  join(page(hub), 'heap:ONE', { key: 'dev-c', sync: true });
  const before = hub.counts();
  a.ch.send({ type: 'broadcast', event: 'hi', payload: {} });   // 1 in + 2 out
  a.ch.send({ type: 'broadcast', event: 'hi', payload: {} });   // 1 in + 2 out
  b.ch.send({ type: 'broadcast', event: 'ping', payload: {} }); // 1 in + 2 out
  a.ch.track({ name: 'A' });                                    // 1 in + 3 syncs out
  mock.timers.tick(STAND_IN_PRESENCE_LAG);
  const after = hub.counts();
  assert.equal(after.total - before.total, 6 + 3 + 4);
  assert.equal(after.byEvent.hi, 6);
  assert.equal(after.byEvent.ping, 3);
  assert.equal(after.byEvent.presence - (before.byEvent.presence || 0), 4);
  assert.equal(after.byDevice['dev-a'] - (before.byDevice['dev-a'] || 0), 6 + 4);
  assert.equal(after.byDevice['dev-b'] - (before.byDevice['dev-b'] || 0), 3);
});

test('anything the stand-in doesn\'t fake fails loudly', () => {
  const hub = createHub(), p = page(hub);
  const ch = p.client.channel('heap:ONE', { config: { broadcast: { self: false } } });
  assert.throws(() => ch.on('postgres_changes', { event: '*' }, () => {}), /postgres_changes/);
  assert.throws(() => ch.on('presence', { event: 'join' }, () => {}), /join/);
  assert.equal(typeof ch.unsubscribe, 'undefined');
  assert.throws(() => ch.send({ type: 'presence', event: 'x', payload: {} }), /presence/);
  ch.subscribe(() => {});
  assert.throws(() => ch.subscribe(() => {}), /subscribe/, 'subscribing twice');
});

test('a send on a channel that never subscribed is recorded in hub.problems (supabase-js would use REST: not faked, #168)', () => {
  const hub = createHub(), p = page(hub);
  const ch = p.client.channel('heap:ONE', { config: { broadcast: { self: false } } });
  ch.send({ type: 'broadcast', event: 'hi', payload: {} });
  assert.equal(hub.problems.length, 1);
  assert.match(hub.problems[0], /subscribe/);
});

// Qodo on #223 (4): a page that is navigating away can still send for a moment; its channels left
// with it, so that isn't a problem. A channel that never joined still is
test('a send from a channel that left with its document is dropped quietly; one that never joined is a problem', () => {
  const hub = createHub(), p = page(hub);
  const ch = p.client.channel('heap:ONE', { config: { broadcast: { self: false } } });
  ch.subscribe(() => {}); mock.timers.tick(STAND_IN_SUBSCRIBE_LAG);
  p.link.disconnect();
  ch.send({ type: 'broadcast', event: 'hi', payload: {} });
  assert.deepEqual(hub.problems, [], 'a late send from a page that is going away');
  p.link.out({ op: 'send', ch: 'never-joined', event: 'hi', payload: '{}' });
  assert.equal(hub.problems.length, 1);
});
// Qodo on #223 (5): anything the stand-in doesn't fake is a stand-in problem (a STOP in the device check), not only a page error
test('a call the stand-in doesn\'t fake is recorded in hub.problems as well as thrown', () => {
  const hub = createHub(), p = page(hub);
  assert.throws(() => p.client.channel('heap:ONE', { config: {} }).on('postgres_changes', {}, () => {}), /doesn't fake/);
  assert.ok(hub.problems.some((x) => /doesn't fake/.test(x) && /postgres_changes/.test(x)), JSON.stringify(hub.problems));
});
// The live site gets no test-only code path, and the default runs never reach the real project
const root = fileURLToPath(new URL('../', import.meta.url));
const files = (dir) => readdirSync(dir).flatMap((f) => { const p = path(dir, f); return statSync(p).isDirectory() ? files(p) : [p]; });
test('nothing under web/ mentions the stand-in', () => {
  for (const f of files(path(root, 'web')).filter((f) => /\.(js|mjs|html|css|json)$/.test(f))) {
    assert.doesNotMatch(readFileSync(f, 'utf8'), /room-stand-in|room server's stand-in|STAND_IN_|useStandIn|createHub|__roomOut|__roomIn/i, f);   // demo.js's own "stand-in for this screen" is a different thing
  }
});

test('package.json: test and test:browsers never use --live, test:browsers:live does, direct then relay', () => {
  const { scripts } = JSON.parse(readFileSync(path(root, 'package.json'), 'utf8'));
  assert.doesNotMatch(scripts.test, /--live|test:browsers:live/);
  assert.doesNotMatch(scripts['test:browsers'], /--live/);
  assert.match(scripts['test:browsers'], /two-browser\.mjs && node tests\/two-browser\.mjs --relay/);
  assert.equal(scripts['test:browsers:live'], 'node tests/two-browser.mjs --live && node tests/two-browser.mjs --live --relay');
});

test('both browser runners use the stand-in unless --live and fail on its problems; the runner copies it with the checker', () => {
  const tb = readFileSync(path(root, 'tests/two-browser.mjs'), 'utf8'), gc = readFileSync(path(root, 'scripts/group-check.mjs'), 'utf8');
  const watch = readFileSync(path(root, 'scripts/agent-watch.mjs'), 'utf8');
  assert.match(tb, /from '\.\.\/scripts\/room-stand-in\.mjs'/);
  assert.match(gc, /from '\.\/room-stand-in\.mjs'/);
  for (const src of [tb, gc]) {
    assert.match(src, /const LIVE = process\.argv\.includes\('--live'\)/);
    assert.match(src, /hub\.problems/);
  }
  assert.match(watch, /for \(const f of \['group-check\.mjs', 'group-check-lib\.mjs', 'room-stand-in\.mjs'\]\) cpSync/);
  assert.doesNotMatch(watch, /--live/, 'an unattended run never goes live');
});

// #168: inbox messages are POSTed to Supabase's broadcast endpoint. The stand-in answers that route itself: each
// message goes to its topic's subscribers after STAND_IN_LAG, the POST is answered 202, and each message counts
// 1 + receivers, like a broadcast
const restBody = (messages) => JSON.stringify({ messages });
test('a POST to the broadcast endpoint hands each message to its topic\'s subscribers and answers 202 (#168)', () => {
  const hub = createHub(), poster = page(hub);
  const b = join(page(hub), 'heap:ONE:b', { sync: true }), other = join(page(hub), 'heap:ONE:c', { sync: true });
  join(poster, 'heap:ONE', { key: 'dev-a', sync: true }).ch.track({ name: 'a' });
  mock.timers.tick(STAND_IN_PRESENCE_LAG);
  const before = hub.counts();
  const status = poster.link.rest?.(restBody([{ topic: 'heap:ONE:b', event: 'hi', payload: { n: 1 }, private: false }, { topic: 'heap:ONE:b', event: 'hi', payload: { n: 2 }, private: false }]));
  assert.equal(status, 202);
  mock.timers.tick(STAND_IN_LAG - 1);
  assert.deepEqual(b.heard, [], 'not before STAND_IN_LAG');
  mock.timers.tick(1);
  assert.deepEqual([b.heard, other.heard], [[{ n: 1 }, { n: 2 }], []], 'only the topic named, in order');
  const after = hub.counts();
  assert.equal(after.total - before.total, 4, 'each message is 1 + its 1 receiver');
  assert.equal(after.byEvent.hi, 4);
  assert.equal(after.byDevice['dev-a'] - (before.byDevice['dev-a'] || 0), 4, 'counted to the device that posted');
  assert.deepEqual(hub.problems, []);
});

test('a POST the stand-in can\'t read, a private message or one over STAND_IN_MAX_BYTES is a problem (#168)', () => {
  const hub = createHub(), p = page(hub), b = join(page(hub), 'heap:ONE:b', { sync: true });
  assert.notEqual(p.link.rest?.('not json'), 202);
  assert.notEqual(p.link.rest?.(JSON.stringify({ nope: [] })), 202);
  p.link.rest?.(restBody([{ topic: 'heap:ONE:b', event: 'hi', payload: {}, private: true }]));
  p.link.rest?.(restBody([{ topic: 'heap:ONE:b', event: 'hi', payload: { x: 'x'.repeat(STAND_IN_MAX_BYTES) }, private: false }]));
  mock.timers.tick(STAND_IN_LAG);
  assert.deepEqual(b.heard, []);
  assert.equal(hub.problems.length, 4, JSON.stringify(hub.problems));
});

test('the stand-in answers only this project\'s broadcast endpoint, the host in web/net.js (Qodo on #279)', () => {
  const host = new URL(readFileSync(new URL('../web/net.js', import.meta.url), 'utf8').match(/SUPABASE_URL = '([^']+)'/)[1]).hostname;
  assert.equal(standIn.PROJECT_HOST, host);
  assert.equal(standIn.isBroadcast?.(`https://${host}/realtime/v1/api/broadcast`), true);
  for (const no of ['https://otherproject.supabase.co/realtime/v1/api/broadcast', `https://${host}/realtime/v1/api/other`, `https://${host}.evil.example/realtime/v1/api/broadcast`])
    assert.equal(standIn.isBroadcast?.(no), false, no);
});
