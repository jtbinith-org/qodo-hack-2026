// Unit tests for join results in web/net.js (C15, #68): results count only from the time
// keeper, and a device that pushed gives up by itself when no result names it.
// Several real joinRoom devices share a fake room server, and the clock is mocked so
// seconds pass instantly. The room server takes LAG ms to pass each message on.
import { test, mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const LAG = 100;
// The fake room server is topic-aware: a message reaches only the other channels with the same name, as on
// the real server. Each channel knows its device (`dev`: the presence key of the first channel its client made)
// and its `topic`. `bus.got` records every delivery as { dev, topic, event, payload }. `fetch` is stubbed for
// Supabase's broadcast endpoint (#168): each message in a POST goes to its topic's channels, and the POST is
// answered 202 unless `bus.fetch` answers it. `bus.posts` records every POST, `bus.sent` every send on a channel
let channels = [], presence = {};
function toTopic(topic, event, payload, sender) {
  const copy = JSON.parse(JSON.stringify(payload));
  for (const c of channels) if (c !== sender && c.topic === topic) setTimeout(() => {   // self: false
    bus.got.push({ dev: c.dev, topic, event, payload: copy });
    c.handlers['broadcast:' + event]?.({ payload: copy });
  }, LAG);
}
class FakeChannel {
  handlers = {};
  on(type, filter, h) { this.handlers[type + ':' + filter.event] = h; return this; }
  send({ event, payload }) {
    if (bus.drop?.(event, payload)) return Promise.resolve('ok');
    bus.sent.push({ dev: this.dev, topic: this.topic, event, payload });
    toTopic(this.topic, event, payload, this);
    return Promise.resolve('ok');
  }
  presenceState() { return Object.fromEntries(Object.entries(presence).map(([k, m]) => [k, [m]])); }
  async track(m) { bus.tracks.push(this.key); if (bus.track) return bus.track(this, m); presence[this.key] = m; for (const c of channels) c.handlers['presence:sync']?.(); }
  subscribe(cb) { this.report = cb; cb('SUBSCRIBED'); }   // kept, so a test can report a late status (#204)
}
const fresh = () => ({ drop: null, tracks: [], removed: [], track: null, remove: null, got: [], posts: [], sent: [], fetch: null });
const bus = fresh();
globalThis.window = { supabase: { createClient: () => {
  let dev;
  return {
    channel: (name, { config }) => { const c = new FakeChannel(); c.topic = name; c.config = config; c.key = config.presence?.key; dev ??= c.key; c.dev = dev; channels.push(c); return c; },
    removeChannel(c) { bus.removed.push(c.key ?? c.topic); return bus.remove?.(c); },
  };
} } };
globalThis.fetch = async (url, init = {}) => {
  const post = { url: String(url), method: init.method, headers: init.headers, body: JSON.parse(init.body), signal: init.signal, at: Date.now() };
  bus.posts.push(post);
  if (bus.fetch) return bus.fetch(post);
  for (const m of post.body.messages) if (!bus.drop?.(m.event, m.payload)) toTopic(m.topic, m.event, m.payload, null);
  return { status: 202, ok: true };
};
const realPerformance = globalThis.performance;
const { joinRoom } = await import('../web/net.js');

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
  globalThis.performance = { timeOrigin: 0, now: () => Date.now() };
  channels = []; presence = {}; Object.assign(bus, fresh());
});
afterEach(() => { mock.timers.reset(); globalThis.performance = realPerformance; });

const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
const tick = async (ms) => { for (let k = 0; k < ms; k += 50) { mock.timers.tick(Math.min(50, ms - k)); await settle(); } };

// L arrives first, so it is the time keeper. A, B and C are phones
let start = 0;
async function room() {
  const devs = {};
  for (const [id, w, h] of [['L', 1440, 900], ['A', 400, 800], ['B', 400, 800], ['C', 400, 800]]) {
    const s = joinRoom({ room: 'r', id, name: id.toLowerCase(), size: { w, h } });
    s.heard = []; s.times = [];   // results it heard, and the time of each of its pushes
    s.on((ev, d) => { if (ev === 'pushed') s.times.push(d.t); if (['joined', 'retry', 'nomatch'].includes(ev)) s.heard.push({ ev, d, at: Date.now() - start }); });
    devs[id] = s;
    await tick(1);
  }
  start = Date.now();
  await settle();
  for (const s of Object.values(devs)) assert.equal(s.leader, 'L');
  return devs;
}
const names = (s) => s.heard.map(({ ev, d }) => ev + ' ' + (d.dev || d.devs?.join(',') || d.a + '-' + d.b));
const ownNoMatch = (s) => s.heard.filter(({ ev, d }) => ev === 'nomatch' && d.timedOut);
const joinedAB = (tA, tB) => ({ a: 'A', edgeA: 'R', alongA: 1, tA, b: 'B', edgeB: 'L', alongB: 1, tB });

test('joined, retry and nomatch carry the time keeper id', async () => {
  const { L, A, B, C } = await room();
  const sent = [];
  bus.drop = (event, p) => { if (['joined', 'retry', 'nomatch'].includes(event)) sent.push([event, p]); return false; };
  A.push('L', 400); L.push('R', 450);
  await tick(3000);
  C.push('T', 100);                  // a lone push: nomatch
  await tick(4000);
  L.push('R', 450); A.push('L', 400); B.push('L', 400);   // one laptop push, two phones: retry
  await tick(3000);
  assert.deepEqual(sent.map(([e]) => e).sort(), ['joined', 'nomatch', 'retry']);
  for (const [event, p] of sent) assert.equal(p.from, 'L', `${event} names its sender`);
  // and the pushes it answers, by the time each device put on its push
  const [joined, nomatch, retry] = ['joined', 'nomatch', 'retry'].map((e) => sent.find(([x]) => x === e)[1]);
  assert.deepEqual([joined.tA, joined.tB], [A.times[0], L.times[0]]);
  assert.equal(nomatch.t, C.times[0]);
  assert.deepEqual(retry.pushes, [{ dev: 'L', t: L.times[1] }, { dev: 'A', t: A.times[1] }, { dev: 'B', t: B.times[0] }]);
  assert.deepEqual(names(C), ['joined A-L', 'nomatch C', 'retry L,A,B']);   // the room hears every result
});

test('a joined, retry or nomatch not sent by the time keeper is ignored', async () => {
  const { L, A, B } = await room();
  const fake = channels.find((c) => c.key === 'A');   // A's own channel, sending what only L should
  const forge = (from) => {
    fake.send({ event: 'joined', payload: { ...joinedAB(1, 2), ...(from && { from }) } });
    fake.send({ event: 'retry', payload: { devs: ['B'], pushes: [{ dev: 'B', t: 2 }], ...(from && { from }) } });
    fake.send({ event: 'nomatch', payload: { dev: 'B', t: 2, ...(from && { from }) } });
  };
  forge('A'); forge(undefined);
  await tick(500);
  assert.deepEqual(names(B), [], 'from a device that is not the time keeper, or with no sender');
  assert.deepEqual(names(L), [], 'the time keeper takes results only from itself');
  // This is the rule, not protection: a forged `from` still passes until #24 signs room messages
  forge('L');
  await tick(500);
  assert.deepEqual(names(B), ['joined A-B', 'retry B', 'nomatch B']);
  assert.deepEqual(names(L), [], 'the time keeper ignores results that claim to come from it');
});

test('a push the time keeper drops without a reply ends in this device’s own "No match"', async () => {
  const { A } = await room();
  bus.drop = (event, p) => event === 'push' && p.dev === 'A';   // e.g. a batch that is already full
  A.push('L', 400);
  await tick(5000);
  assert.deepEqual(ownNoMatch(A), [], 'not before the time keeper’s latest possible decision (WINDOW + DEADLINE = 4.5 s) and the network');
  await tick(1000);
  assert.equal(ownNoMatch(A).length, 1, 'by 6 s');
});

test('another pair’s joined doesn’t stop this device’s wait', async () => {
  const { A, B, C } = await room();
  bus.drop = (event, p) => event === 'push' && p.dev === 'A';
  A.push('L', 400); B.push('R', 400); C.push('L', 400);
  await tick(8000);
  assert.deepEqual(names(A).slice(0, 1), ['joined B-C']);
  assert.equal(ownNoMatch(A).length, 1);
});

// A's push is lost, then the time keeper sends one result. Only results naming A stop A's wait
async function waitThen(results) {
  const { A } = await room();
  bus.drop = (event, p) => event === 'push' && p.dev === 'A';
  A.push('L', 400);
  await tick(1000);
  for (const r of results(A.times[0])) channels.find((c) => c.key === 'L').send(r);
  await tick(9000);
  return A;
}
for (const [what, result] of [
  ['a joined naming this push', (t) => ({ event: 'joined', payload: { ...joinedAB(t, 5), from: 'L' } })],
  ['a nomatch naming this push', (t) => ({ event: 'nomatch', payload: { dev: 'A', t, from: 'L' } })],
  ['a retry listing this push', (t) => ({ event: 'retry', payload: { devs: ['B', 'A'], pushes: [{ dev: 'B', t: 5 }, { dev: 'A', t }], from: 'L' } })],
]) test(`${what} stops its wait`, async () => {
  const A = await waitThen((t) => [result(t)]);
  assert.equal(A.heard.length, 1, names(A).join('; '));
  assert.deepEqual(ownNoMatch(A), []);
});
test('a retry or nomatch for other devices doesn’t stop this device’s wait', async () => {
  const A = await waitThen((t) => [{ event: 'retry', payload: { devs: ['B', 'C'], pushes: [{ dev: 'B', t }, { dev: 'C', t }], from: 'L' } },
    { event: 'nomatch', payload: { dev: 'B', t, from: 'L' } }]);
  assert.equal(ownNoMatch(A).length, 1, names(A).join('; '));
});
test('a result for another push from this device doesn’t stop this push’s wait', async () => {
  const A = await waitThen((t) => [{ event: 'joined', payload: { ...joinedAB(t - 1, 5), from: 'L' } },
    { event: 'nomatch', payload: { dev: 'A', t: t - 1, from: 'L' } },
    { event: 'retry', payload: { devs: ['A'], pushes: [{ dev: 'A', t: t - 1 }], from: 'L' } }]);
  assert.equal(ownNoMatch(A).length, 1, names(A).join('; '));
});

// one wait per push (fix round 1)
test('each push has its own wait, which a later push doesn’t restart or cancel', async () => {
  const { A } = await room();
  bus.drop = (event, p) => event === 'push' && p.dev === 'A';
  A.push('L', 400);
  await tick(2000);
  A.push('L', 400);
  await tick(10000);
  assert.deepEqual(ownNoMatch(A).map(({ d, at }) => [d.t, Math.round(at / 100) * 100]), [[A.times[0], 5500], [A.times[1], 7500]]);
});
test('a later push’s wait survives the join of an earlier push', async () => {
  const { L, A } = await room();
  A.push('L', 400); L.push('R', 450);
  await tick(300);
  bus.drop = (event, p) => event === 'push' && p.dev === 'A';   // A taps again before the join is decided, and this tap is lost
  A.push('L', 400);
  await tick(8000);
  assert.deepEqual(names(A).slice(0, 1), ['joined A-L']);
  assert.ok(A.heard[0].at > 300, 'the join came after the second push');
  assert.deepEqual(ownNoMatch(A).map(({ d }) => d.t), [A.times[1]]);
});
test('a late nomatch for an earlier push doesn’t cancel a later push’s wait', async () => {
  const { A } = await room();
  A.push('T', 100);                  // alone: the time keeper says nomatch at about 2.4 s
  await tick(2000);
  bus.drop = (event, p) => event === 'push' && p.dev === 'A';
  A.push('L', 400);                  // lost
  await tick(10000);
  assert.deepEqual(names(A).slice(0, 1), ['nomatch A']);
  assert.deepEqual(ownNoMatch(A).map(({ d }) => d.t), [A.times[1]]);
});

test('a retry is never followed by this device’s own "No match"', async () => {
  const { L, A, B } = await room();
  L.push('R', 450); A.push('L', 400); B.push('L', 400);   // one laptop push answered by two phones
  await tick(10000);
  for (const s of [L, A, B]) assert.deepEqual(names(s), ['retry L,A,B'], s.id);
});

test('in a busy room a late join shows "Joined", never "No match" first', async () => {
  // A pushes at 0 and L answers at 1.95 s. C pushes an edge nobody answers: its first push
  // makes the burst resolve at 1.75 s, before L's push, so A's push waits and a new burst starts.
  // C's later pushes put the decision back to that burst's DEADLINE, about 4.25 s
  const { L, A, C } = await room();
  const at = (ms, f) => setTimeout(f, ms);
  at(0, () => A.push('L', 400));
  at(1950, () => L.push('R', 450));
  for (const ms of [850, 2700, 3500, 4200]) at(ms, () => C.push('T', 100));
  await tick(12000);
  const joined = A.heard.find(({ ev }) => ev === 'joined');
  assert.ok(joined && joined.at > 4000, `the join is decided late (${joined?.at} ms)`);
  assert.equal(A.heard[0].ev, 'joined', names(A).join('; '));
  assert.deepEqual(ownNoMatch(A), []);
});
test('two pushes in the same millisecond share one wait, which their result stops', async () => {
  const { A } = await room();
  bus.drop = (event, p) => event === 'push' && p.dev === 'A';
  A.push('L', 400); A.push('L', 400);   // the mocked clock doesn't move between them
  assert.equal(A.times[0], A.times[1]);
  await tick(1000);
  channels.find((c) => c.key === 'L').send({ event: 'nomatch', payload: { dev: 'A', t: A.times[0], from: 'L' } });
  await tick(9000);
  assert.deepEqual(ownNoMatch(A), [], names(A).join('; '));
});

// fix round 2: the page acts on a result only when it answers this device's latest push
test('results say whether they answer this device’s latest push', async () => {
  const { L, A, B } = await room();
  A.push('L', 400); L.push('R', 450);
  await tick(300);
  bus.drop = (event, p) => event === 'push' && p.dev === 'A';   // A taps again before the join is decided, and this tap is lost
  A.push('L', 400);
  await tick(8000);
  assert.deepEqual(A.heard.map(({ ev, d }) => [ev, d.latest]), [['joined', false], ['nomatch', true]]);
  assert.equal(L.heard[0].d.latest, true, 'the time keeper’s own result for its latest push');
  // a retry for an earlier push, then the latest push's own wait runs out
  bus.drop = (event, p) => event === 'push' && p.dev === 'B';   // both of B's pushes are lost
  B.push('T', 100);
  const t1 = B.times.at(-1);
  await tick(300);
  B.push('L', 400);
  channels.find((c) => c.key === 'L').send({ event: 'retry', payload: { devs: ['B'], pushes: [{ dev: 'B', t: t1 }], from: 'L' } });
  await tick(9000);
  const mine = B.heard.filter(({ ev, d }) => ev === 'retry' || (ev === 'nomatch' && d.dev === 'B'));
  assert.deepEqual(mine.map(({ ev, d }) => [ev, d.latest]), [['retry', false], ['nomatch', true]], names(B).join('; '));
});

// The time keeper leaves and the others hear it at different times (C5, #61). `leaves` takes
// devices out of the room without telling anyone. `hear` tells the devices it names
function leaves(devs, ...gone) {
  for (const id of gone) { delete presence[id]; devs[id].leave(); channels = channels.filter((c) => c.dev !== id); }
}
const hear = (...ids) => { for (const id of ids) channels.find((c) => c.key === id).handlers['presence:sync'](); };

test('a device that hears late that the time keeper left still ends up with the new time keeper’s layout', async () => {
  const devs = await room(), { A, B, C } = devs;
  leaves(devs, 'L');
  hear('A');                       // A hears first and takes over. B and C still count L
  await tick(100);
  assert.equal(A.leader, 'A'); assert.equal(B.leader, 'L');
  A.push('R', 400); B.push('L', 400);
  await tick(3000);
  assert.equal(A.joins.length, 1, 'A joined B');
  assert.deepEqual([B.joins, C.joins], [[], []], 'B and C, still counting L, did not use it yet');
  hear('C', 'B');                  // the two hear in the opposite order to the one they arrived in
  await settle();
  assert.deepEqual([B.leader, C.leader], ['A', 'A']);
  assert.deepEqual(B.joins, A.joins, 'B holds A’s layout');
  assert.deepEqual(C.joins, A.joins, 'C holds A’s layout');
});

test('a layout from a device that isn’t the time keeper is still dropped (Rule 1)', async () => {
  const devs = await room(), { A, C } = devs;
  const fromB = (joins) => channels.find((c) => c.key === 'B').send({ event: 'layout', payload: { from: 'B', joins } });
  fromB([{ a: 'B', edgeA: 'R', alongA: 1, b: 'C', edgeB: 'L', alongB: 1 }]);
  await tick(500);
  assert.deepEqual([A.joins, C.joins], [[], []], 'not used while L is the time keeper');
  // L's own layout comes after B's, so what B sent is out of date: when L and A leave and B
  // takes over, C doesn't take up B's old layout
  devs.L.push('R', 450); A.push('L', 400);
  await tick(3000);
  assert.equal(C.joins.length, 1, 'C holds L’s layout');
  leaves(devs, 'L', 'A');
  hear('C');
  await settle();
  assert.equal(C.leader, 'B');
  assert.deepEqual(C.joins, [], 'B’s layout from before L’s was not used');
});

test('a layout kept from the next time keeper is checked again when it takes over', async () => {
  const devs = await room(), { B } = devs;
  // A sends a layout naming C while L is the time keeper. Then L and C leave together
  channels.find((c) => c.key === 'A').send({ event: 'layout', payload: { from: 'A', joins: [{ a: 'B', edgeA: 'R', alongA: 1, b: 'C', edgeB: 'L', alongB: 1 }] } });
  await tick(500);
  leaves(devs, 'L', 'C');
  hear('B');
  await settle();
  assert.equal(B.leader, 'A');
  assert.deepEqual(B.joins, [], 'A’s kept layout names C, which has left, so it is not used');
});

// Qodo on #95: the old time keeper's layout can arrive late, after the new time keeper's and
// before the presence update. It is used, as L is still the time keeper then, and clears what was
// kept from A. When C then hears that L left, it asks A for its layout instead of keeping L's
const deliver = (to, event, payload) => channels.find((c) => c.key === to).handlers['broadcast:' + event]?.({ payload });

test('a late layout from the old time keeper doesn’t leave a device with stale joins', async () => {
  const devs = await room(), { A, B, C } = devs;
  leaves(devs, 'L');
  hear('A');
  await tick(100);
  A.push('R', 400); B.push('L', 400);
  await tick(3000);
  assert.equal(A.joins.length, 1, 'A joined B');
  deliver('C', 'layout', { from: 'L', joins: [] });   // L's layout, sent before it left, arrives now
  assert.equal(C.leader, 'L');
  hear('C');
  await tick(2000);
  assert.equal(C.leader, 'A');
  assert.deepEqual(C.joins, A.joins, 'C asked A and holds its layout');
});

// Qodo on #95, round 2: the room server can drop the ask or its answer. C asks again, at a
// capped number of tries, until A's layout arrives
async function lateOldLayout() {
  const devs = await room(), { A, B, C } = devs;
  leaves(devs, 'L');
  hear('A');
  await tick(100);
  A.push('R', 400); B.push('L', 400);
  await tick(3000);
  deliver('C', 'layout', { from: 'L', joins: [] });
  return devs;
}
const asksFrom = (who) => { const asks = []; return { asks, count: (event, p) => event === 'layoutask' && p.from === who && asks.push(Date.now()) }; };

test('a lost layout ask is sent again, and C still ends with the new time keeper’s layout', async () => {
  const { A, C } = await lateOldLayout();
  const { asks, count } = asksFrom('C');
  bus.drop = (event, p) => count(event, p) && asks.length === 1;   // the first ask is lost
  hear('C');
  await tick(6000);
  assert.ok(asks.length >= 2, `asks: ${asks.length}`);
  assert.deepEqual(C.joins, A.joins, 'C holds A’s layout');
});

test('a lost answer to a layout ask is asked for again', async () => {
  const { A, C } = await lateOldLayout();
  let lost = 0;
  bus.drop = (event, p) => event === 'layout' && p.from === 'A' && lost++ === 0;   // A's first answer is lost
  hear('C');
  await tick(6000);
  assert.equal(lost >= 2, true, 'A answered again');
  assert.deepEqual(C.joins, A.joins, 'C holds A’s layout');
});

test('C stops asking once the layout arrives', async () => {
  const { A, C } = await lateOldLayout();
  const answered = asksFrom('C');
  bus.drop = (event, p) => { answered.count(event, p); return false; };
  hear('C');
  await tick(20000);
  assert.deepEqual(C.joins, A.joins);
  assert.equal(answered.asks.length, 1, 'answered at once: no more asks');
});

test('when no answer comes, C asks again a capped number of times, then gives up (Rule 3)', async () => {
  const { C: C2 } = await lateOldLayout();
  const ignored = asksFrom('C');
  bus.drop = (event, p) => ignored.count(event, p);   // every ask is lost
  hear('C');
  await tick(30000);
  const n = ignored.asks.length;
  assert.ok(n >= 3 && n <= 6, `asks: ${n}`);
  for (let i = 1; i < n; i++) assert.ok(ignored.asks[i] - ignored.asks[i - 1] >= 1000, 'asks are at least LAYOUT_GAP apart');
  await tick(30000);
  assert.equal(ignored.asks.length, n, 'no asks after giving up');
  assert.equal(C2.leader, 'A');
});

test('only the time keeper answers a layout ask, and a malformed ask is dropped (Rule 1)', async () => {
  await room();
  const sent = [];
  bus.drop = (event, p) => { if (event === 'layout') sent.push(p.from); return false; };
  for (const bad of [null, {}, { from: 'C' }, { from: 'C', to: 7 }, { from: 'x'.repeat(41), to: 'L' }, { from: 'nobody', to: 'L' }])
    deliver('L', 'layoutask', bad);
  deliver('A', 'layoutask', { from: 'C', to: 'A' });   // A isn't the time keeper
  deliver('A', 'layoutask', { from: 'C', to: 'L' });   // not addressed to A
  await tick(3000);
  assert.deepEqual(sent, [], 'nobody answered');
  deliver('L', 'layoutask', { from: 'C', to: 'L' });
  await tick(100);
  assert.deepEqual(sent, ['L'], 'the time keeper answered a well-formed ask');
});

test('a flood of layout asks gets at most one answer per gap, and the last ask is still answered (Rule 3)', async () => {
  await room();
  const sent = [];
  bus.drop = (event, p) => { if (event === 'layout') sent.push(Date.now()); return false; };
  let last = 0;
  for (let i = 0; i < 200; i++) { last = Date.now(); deliver('L', 'layoutask', { from: 'C', to: 'L' }); await tick(10); }   // 2 s of asks
  await tick(2000);
  assert.ok(sent.length >= 2 && sent.length <= 4, `answers: ${sent.length}`);
  for (let i = 1; i < sent.length; i++) assert.ok(sent[i] - sent[i - 1] >= 1000, 'answers are at least 1 s apart');
  assert.ok(sent[sent.length - 1] >= last, 'an answer went out after the last ask');
});

// --- S1.6 (#21): connection setup from devices not in the room opens no connection ---
// Each device here records the setup messages net.js hands to its onSignal.
const net = await import('../web/net.js');
// `linked(from)` stands in for peers.js: whether this device already holds a key for `from`.
// `got` records [from, data] for each message passed on, plus `true` if it was marked away.
// `back` records each id whose return onReturn announced.
async function sigRoom(ids = ['L', 'A'], linked = () => false) {
  const devs = {};
  for (const id of ids) {
    const got = [], back = [];
    devs[id] = joinRoom({ room: 'r', id, name: id.toLowerCase(), size: { w: 400, h: 800 },
      onSignal: (from, data, away) => got.push(away === undefined ? [from, data] : [from, data, away]), onReturn: (from) => back.push(from), linked });
    devs[id].got = got; devs[id].back = back;
    await tick(1);
  }
  await settle();
  return devs;
}
const pub = (n = 0) => ({ pub: 'AAAA' + n });
const offer = { desc: { type: 'offer', sdp: 'v=0' } };
const sig = (from, to, data = pub()) => ({ from, to, data });
const sync = () => { for (const c of channels) c.handlers['presence:sync']?.(); };
// A device joins the room the way a real one does, so every device hears its presence
const arrive = async (id) => { presence[id] = { name: id.toLowerCase(), w: 400, h: 800, joinedAt: Date.now() }; sync(); await settle(); };

test('setup from a device in the room is passed on', async () => {
  const { A } = await sigRoom();
  deliver('A', 'sig', sig('L', 'A'));
  await settle();
  assert.deepEqual(A.got, [['L', pub()]]);
});

test('setup from a device not in the room is never passed on (S1.6)', async () => {
  const { A } = await sigRoom();
  deliver('A', 'sig', sig('stranger', 'A'));
  deliver('A', 'sig', sig('stranger', 'A', offer));
  await tick(60_000);
  assert.deepEqual(A.got, [], 'nothing from the stranger reached onSignal');
});

test('setup that claims to come from this device itself is dropped (S1.6)', async () => {
  const { A } = await sigRoom();
  deliver('A', 'sig', sig('A', 'A'));
  await tick(60_000);
  assert.deepEqual(A.got, []);
});

test('setup that arrives just before its sender’s presence is passed on, in order, once presence lists it', async () => {
  const { A } = await sigRoom();
  deliver('A', 'sig', sig('N', 'A', pub(1)));
  deliver('A', 'sig', sig('N', 'A', offer));
  await tick(500);
  assert.deepEqual(A.got, [], 'held until N is in the room');
  await arrive('N');
  assert.deepEqual(A.got, [['N', pub(1)], ['N', offer]]);
  deliver('A', 'sig', sig('N', 'A', pub(2)));
  await settle();
  assert.equal(A.got.length, 3, 'later setup from N goes straight through');
});

test('held setup is dropped after EARLY_SIG_TTL if its sender doesn’t arrive in time (Rule 3)', async () => {
  assert.equal(typeof net.EARLY_SIG_TTL, 'number', 'EARLY_SIG_TTL is a named constant');
  const { A } = await sigRoom();
  deliver('A', 'sig', sig('N', 'A'));
  await tick(net.EARLY_SIG_TTL + 100);
  await arrive('N');
  assert.deepEqual(A.got, [], 'nothing held past its time is passed on');
});

test('setup held for one sender is capped at EARLY_SIG_HOLD messages (Rule 3)', async () => {
  assert.equal(typeof net.EARLY_SIG_HOLD, 'number', 'EARLY_SIG_HOLD is a named constant');
  const { A } = await sigRoom();
  for (let i = 0; i < net.EARLY_SIG_HOLD + 50; i++) deliver('A', 'sig', sig('N', 'A', pub(i)));
  await arrive('N');
  assert.equal(A.got.length, net.EARLY_SIG_HOLD);
  assert.deepEqual(A.got[0], ['N', pub(0)], 'the first ones are kept');
});

test('setup is held for at most EARLY_SIG_SENDERS unknown senders at once (Rule 3)', async () => {
  assert.equal(typeof net.EARLY_SIG_SENDERS, 'number', 'EARLY_SIG_SENDERS is a named constant');
  const { A } = await sigRoom();
  const n = net.EARLY_SIG_SENDERS + 20;
  for (let i = 0; i < n; i++) deliver('A', 'sig', sig('S' + i, 'A'));
  for (let i = 0; i < n; i++) await arrive('S' + i);
  assert.equal(new Set(A.got.map(([from]) => from)).size, net.EARLY_SIG_SENDERS);
});

test('once a device has left, its setup is dropped again', async () => {
  const { A } = await sigRoom();
  await arrive('N');
  delete presence.N; sync(); await settle();
  deliver('A', 'sig', sig('N', 'A'));
  await tick(60_000);
  assert.deepEqual(A.got, []);
});

test('malformed or misaddressed setup is still dropped', async () => {
  const { A } = await sigRoom();
  for (const bad of [null, {}, sig('L', 'A', {}), sig('L', 'A', { pub: 'AA', r: 'AA' }), sig('L', 'B')]) deliver('A', 'sig', bad);
  await tick(10_000);
  assert.deepEqual(A.got, []);
});

// Qodo's local review of c65f992: held setup also has a byte cap. A relay frame can be 128 KiB, so
// a count cap alone let eight absent ids pin about 30 MiB on a receiver
test('setup held for one sender is capped at EARLY_SIG_BYTES, and a frame too big to hold takes no slot (Rule 3)', async () => {
  assert.equal(typeof net.EARLY_SIG_BYTES, 'number', 'EARLY_SIG_BYTES is a named constant');
  const { A } = await sigRoom();
  const big = { r: 'A'.repeat(128 * 1024) };                       // the biggest relay frame validSignal accepts
  for (let s = 0; s < net.EARLY_SIG_SENDERS; s++) for (let i = 0; i < net.EARLY_SIG_HOLD; i++) deliver('A', 'sig', sig('S' + s, 'A', big));
  deliver('A', 'sig', sig('N', 'A', offer));                       // a real newcomer, just after
  await settle();
  for (let s = 0; s < net.EARLY_SIG_SENDERS; s++) await arrive('S' + s);
  await arrive('N');
  const held = A.got.filter(([from]) => from !== 'N').reduce((n, [, d]) => n + JSON.stringify(d).length, 0);
  assert.equal(held, 0, 'frames bigger than the cap were held');
  assert.deepEqual(A.got.filter(([from]) => from === 'N'), [['N', offer]], 'the oversized frames took the slots');
});

test('setup that fits is held up to EARLY_SIG_BYTES for each sender and the rest is dropped (Rule 3)', async () => {
  const { A } = await sigRoom();
  const cand = (i) => ({ cand: { candidate: String(i).padEnd(1900, 'x') } });
  for (let i = 0; i < net.EARLY_SIG_HOLD; i++) deliver('A', 'sig', sig('N', 'A', cand(i)));
  await settle();
  await arrive('N');
  const bytes = A.got.reduce((n, [, d]) => n + JSON.stringify(d).length, 0);
  assert.ok(A.got.length > 0 && bytes <= net.EARLY_SIG_BYTES, `held ${bytes} bytes in ${A.got.length} messages`);
  assert.ok(bytes + JSON.stringify(cand(0)).length > net.EARLY_SIG_BYTES, 'stopped before the cap was reached');
  assert.deepEqual(A.got[0], ['N', cand(0)], 'the first ones are kept');
});

// Qodo's local review of 3a2ba3a: the cap counted UTF-16 code units, not bytes, so setup in
// non-ASCII text let one absent sender pin about three times EARLY_SIG_BYTES
test('setup held for one sender is capped at EARLY_SIG_BYTES encoded bytes, even in non-ASCII text (Rule 3)', async () => {
  const { A } = await sigRoom();
  const utf8 = (d) => new TextEncoder().encode(JSON.stringify(d)).length;
  const cand = (i) => ({ cand: { candidate: String(i).padEnd(1900, '€') } });   // '€' is 3 bytes in UTF-8
  for (let i = 0; i < net.EARLY_SIG_HOLD; i++) deliver('A', 'sig', sig('N', 'A', cand(i)));
  await settle();
  await arrive('N');
  const bytes = A.got.reduce((n, [, d]) => n + utf8(d), 0);
  assert.ok(A.got.length > 0 && bytes <= net.EARLY_SIG_BYTES, `held ${bytes} bytes in ${A.got.length} messages`);
  assert.ok(bytes + utf8(cand(0)) > net.EARLY_SIG_BYTES, 'stopped before the cap was reached');
});

// Qodo's review of d264fe6 on #116: a device can drop out of presence for a moment (a phone's
// Wi-Fi blips, its socket rejoins) while a relay transfer to this device is under way. A full
// relay chunk is bigger than EARLY_SIG_BYTES, so it was dropped instead of held.
const chunk = { r: 'A'.repeat(40 * 1024) };                          // a full relay chunk, sealed and base64'd
// Qodo's review of cc2cc80 on #116: passing those frames straight on let a room member replay a
// departed device's recorded frames under its id. Qodo's local review of e006f6c: holding them
// here, before anything checked them, let a member forge the id and fill the hold. So net.js now
// passes them on marked away: peers.js opens each one, holds only the real ones and uses none
// until net.js says presence lists the device again (tests/peers.test.mjs).
const chunks = (n) => Array.from({ length: n }, (_, i) => ({ r: String(i).padStart(4, '0') + 'A'.repeat(chunk.r.length - 4) }));
test('relay frames from a linked device presence doesn’t list are passed on marked away, in order, and its return is announced', async () => {
  const { A } = await sigRoom(['L', 'A'], (from) => from === 'L');
  delete presence.L; sync(); await settle();                        // L drops out of presence for a moment
  for (const c of chunks(3)) deliver('A', 'sig', sig('L', 'A', c));
  await settle();
  assert.deepEqual(A.got.map(([from, d, away]) => [from, d.r.slice(0, 4), away]), [['L', '0000', true], ['L', '0001', true], ['L', '0002', true]], 'not passed on marked away, in order');
  assert.deepEqual(A.back, [], 'announced a return before presence listed L');
  await arrive('L');
  assert.deepEqual(A.back, ['L'], 'L’s return was not announced');
  sync(); await settle();
  assert.deepEqual(A.back, ['L'], 'announced again with nothing marked away since');
  deliver('A', 'sig', sig('L', 'A', chunk));
  await settle();
  assert.equal(A.got.at(-1).length, 2, 'a frame from L once it is back was still marked away');
});

test('a relay frame under the id of a linked device that has left is only ever passed on marked away (replay)', async () => {
  const { A } = await sigRoom(['L', 'A'], (from) => from === 'L');
  delete presence.L; sync(); await settle();                        // L has left; a member replays its frame
  deliver('A', 'sig', sig('L', 'A', { r: 'cmVjb3JkZWQgbW92ZQ==' }));
  await tick(net.EARLY_SIG_TTL + 100);
  assert.ok(A.got.length > 0 && A.got.every((g) => g[2] === true), 'a departed device’s relay frame was passed on as if it were here');
  assert.deepEqual(A.back, [], 'a return was announced for a device that never came back');
});

test('no return is announced for a device that sent nothing while away', async () => {
  const { A } = await sigRoom(['L', 'A'], (from) => from === 'L');
  delete presence.L; sync(); await settle();
  await arrive('L'); await arrive('B');
  assert.deepEqual(A.back, []);
});

// Qodo's local review of 800e113 (#124): an expired hold now stays in peers.js until onReturn. Try
// again keeps the same peers.js but makes a new room connection whose `away` set is empty, so a
// device the old connection marked away got no onReturn from the new one if presence already
// listed it, and its dead hold dropped the relay frames of every later short absence. A retried
// connection (since) can't know what the one before it marked away, so it announces each linked
// device's return the first time its presence lists it.
test('a room connection made by Try again announces each linked device’s return the first time it sees it (#124)', async () => {
  const { A } = await sigRoom(['L', 'A'], (from) => from === 'L');
  delete presence.L; sync(); await settle();                        // L drops out for a moment
  deliver('A', 'sig', sig('L', 'A', chunk));                        // and A's old connection marks it away
  await settle();
  A.leave();                                                        // A loses its connection…
  const back = [];
  const A2 = joinRoom({ room: 'r', id: 'A', name: 'a', size: { w: 400, h: 800 }, since: A.joinedAt,
    onSignal: () => {}, onReturn: (from) => back.push(from), linked: (from) => from === 'L' });   // …and tries again
  await settle();
  await arrive('L');                                                // L is back before the new connection hears anything from it
  assert.deepEqual(back, ['L'], 'the new connection never announced L’s return, so its old hold stays');
  sync(); await settle();
  assert.deepEqual(back, ['L'], 'announced again with nothing marked away since');
  await arrive('N');
  assert.deepEqual(back, ['L'], 'announced a device this one holds no key for');
  A2.leave();
});

test('a first room connection announces no return for a linked device it sees at once (#124)', async () => {
  const { A } = await sigRoom(['L', 'A'], (from) => from === 'L');
  sync(); await settle();
  assert.deepEqual(A.back, [], 'a connection that isn’t a retry announced a return for nothing marked away');
});

test('a relay chunk from an absent device this one holds no key for is still dropped (S1.6)', async () => {
  const { A } = await sigRoom(['L', 'A'], (from) => from === 'L');
  deliver('A', 'sig', sig('stranger', 'A', chunk));
  deliver('A', 'sig', sig('stranger', 'A', { r: 'AAAA' }));
  await tick(60_000);
  await arrive('stranger');
  assert.deepEqual(A.got, [], 'a relay frame from an unlinked absent id got through');
});

test('setup from a linked device that is briefly absent is still held, not passed straight on (S1.6)', async () => {
  const { A } = await sigRoom(['L', 'A'], (from) => from === 'L');
  delete presence.L; sync(); await settle();
  deliver('A', 'sig', sig('L', 'A', offer));
  deliver('A', 'sig', sig('L', 'A', pub(1)));
  await settle();
  assert.deepEqual(A.got, [], 'setup from an absent device went straight through');
  await arrive('L');
  assert.deepEqual(A.got, [['L', offer], ['L', pub(1)]], 'held setup is passed on once L is back');
});

// --- #204: a left room stays left. leave() is safe to call twice, and once a room is left
// nothing comes in or goes out: no late status, no track, no send, no event, no new timer ---
const chOf = (id) => channels.find((c) => c.key === id);
// what a device's channel sends from now on
const outbox = (id) => { const c = chOf(id), out = [], real = c.send.bind(c); c.send = (m) => { out.push(m.event); real(m); }; return out; };
const listen = (s) => { const heard = []; s.on((ev, d) => heard.push(ev === 'status' ? 'status ' + d : ev)); return heard; };
// console.warn calls and unhandled rejections, caught while f runs
async function watching(f) {
  const warned = mock.method(console, 'warn', () => {}), unhandled = [], on = (e) => unhandled.push(e);
  process.on('unhandledRejection', on);
  try { await f(); await settle(); } finally { process.off('unhandledRejection', on); warned.mock.restore(); }
  return { warned: warned.mock.callCount(), unhandled };
}

test('leaving twice runs the cleanup and removeChannel once in total (#204)', async () => {
  const { A } = await room();
  A.leave();
  assert.deepEqual(bus.removed, ['A']);
  const real = { clearInterval: globalThis.clearInterval, clearTimeout: globalThis.clearTimeout };
  let cleared = 0;
  globalThis.clearInterval = (t) => { cleared++; return real.clearInterval(t); };
  globalThis.clearTimeout = (t) => { cleared++; return real.clearTimeout(t); };
  try { A.leave(); A.leave(); } finally { Object.assign(globalThis, real); }
  assert.deepEqual(bus.removed, ['A'], 'removeChannel ran again');
  assert.equal(cleared, 0, 'the cleanup ran again');
});

for (const st of ['SUBSCRIBED', 'CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED']) test(`a ${st} reported after leaving changes nothing (#204)`, async () => {
  const { A } = await room();
  A.leave();
  const heard = listen(A), before = A.status;
  bus.tracks = [];
  chOf('A').report(st);
  await settle();
  assert.equal(A.status, before, 'status changed');
  assert.deepEqual(bus.tracks, [], 'tracked after leaving');
  assert.deepEqual(heard, [], 'an event after leaving');
});

test('a room that hasn’t been left reports statuses as before (#204)', async () => {
  const { A } = await room();
  assert.equal(A.status, 'live');
  const heard = listen(A);
  bus.tracks = [];
  for (const st of ['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED', 'SUBSCRIBED']) { chOf('A').report(st); await settle(); }
  assert.deepEqual(heard.filter((e) => e.startsWith('status')), ['status channel_error', 'status timed_out', 'status closed', 'status live']);
  assert.deepEqual(bus.tracks, ['A'], 'SUBSCRIBED tracks once');
  assert.equal(A.status, 'live');
});

test('a leave while track is under way: no status event once it resolves (#204)', async () => {
  const { A } = await room();
  let done;
  bus.track = () => new Promise((r) => { done = r; });
  const heard = listen(A);
  chOf('A').report('SUBSCRIBED');
  await settle();
  A.leave();
  done();
  await settle();
  assert.deepEqual(heard, [], 'the status after the leave was emitted');
  assert.equal(A.status, 'live', 'status stays what it was');
});

test('a track that rejects after the leave is logged, not left unhandled (#204)', async () => {
  const { A } = await room();
  let fail;
  bus.track = () => new Promise((_, no) => { fail = no; });
  const heard = listen(A);
  const { warned, unhandled } = await watching(async () => {
    chOf('A').report('SUBSCRIBED');
    await settle();
    A.leave();
    fail(new Error('channel gone'));
  });
  assert.deepEqual(unhandled, [], 'an unhandled rejection');
  assert.equal(warned, 1, 'logged with console.warn');
  assert.deepEqual(heard, []);
});

for (const [how, remove] of [['throws', () => { throw new Error('no socket'); }], ['rejects', () => Promise.reject(new Error('no socket'))]])
  test(`a removeChannel that ${how} is logged, leave() returns and the room still counts as left (#204)`, async () => {
    const { A } = await room();
    bus.remove = remove;
    const heard = listen(A);
    const { warned, unhandled } = await watching(async () => {
      assert.doesNotThrow(() => A.leave());
      await settle();
      A.leave();
      chOf('A').report('CLOSED');
    });
    assert.deepEqual(bus.removed, ['A'], 'removeChannel ran again');
    assert.equal(warned, 1, 'logged with console.warn');
    assert.deepEqual(unhandled, [], 'an unhandled rejection');
    assert.deepEqual(heard, []);
    assert.equal(A.status, 'live');
  });

test('after leaving, no call sends, tracks, emits or starts a timer (#204)', async () => {
  const { L, A } = await room();
  const out = { L: outbox('L'), A: outbox('A') };
  L.leave(); A.leave();
  const heard = { L: listen(L), A: listen(A) };
  bus.tracks = [];
  const j = { a: 'A', edgeA: 'R', alongA: 1, b: 'B', edgeB: 'L', alongB: 1 };
  for (const s of [L, A]) {
    s.push('L', 400); s.resize(500, 900); s.signal('B', pub()); s.unjoin('B'); s.unmove();
    s.askMove(j, 'B'); s.answerMove({ by: 'B', j }, true); s.answerMove({ by: 'B', j }, false); s.pairHello('tok', 'B');
  }
  L.setAdmits({ open: true, ids: [], names: [], no: [] });
  await tick(10000);
  assert.deepEqual(out, { L: [], A: [] }, 'sent after leaving');
  assert.deepEqual(bus.tracks, [], 'tracked after leaving');
  assert.deepEqual(heard, { L: [], A: [] }, 'emitted after leaving');
});

test('a time keeper that leaves mid-burst sends no layout or result afterwards (#204)', async () => {
  const { L, A } = await room();
  A.push('L', 400); L.push('R', 450);
  await tick(150);                       // A's push has reached L; the burst is still waiting
  const out = outbox('L'), heard = listen(L);
  L.leave();
  await tick(5000);
  assert.deepEqual(out, [], 'sent after leaving');
  assert.deepEqual(heard, [], 'emitted after leaving');
});

test('after leaving, nothing that comes in is used (#204)', async () => {
  const { L, A } = await sigRoom(['L', 'A', 'B'], (from) => from === 'B');
  const out = { L: outbox('L'), A: outbox('A') };
  L.leave(); A.leave();                  // their channels still hear the room: late messages
  const heard = { L: listen(L), A: listen(A) };
  bus.tracks = [];
  const j = (x) => ({ a: 'B', edgeA: 'R', alongA: 1, b: x, edgeB: 'L', alongB: 1 });
  for (const x of ['L', 'A']) {
    const now = Date.now();
    for (const [event, payload] of [
      ['ping', { from: 'B', to: x, t0: now }], ['pong', { to: x, t0: now, t1: now }],
      ['push', { dev: 'B', edge: 'L', along: 1, t: now }],
      ['layout', { from: 'L', joins: [] }], ['layout', { from: 'B', joins: [] }], ['layoutask', { from: 'B', to: x }],
      ['joined', { ...j(x), tA: 1, tB: 2, from: 'L' }], ['retry', { devs: ['B'], pushes: [{ dev: 'B', t: 2 }], from: 'L' }],
      ['nomatch', { dev: 'B', t: 2, from: 'L' }], ['unjoin', { a: 'B', b: x, from: 'B' }],
      ['admits', { from: 'L', open: true, ids: [], names: [], no: [] }], ['admitsask', { from: 'B', to: x }],
      ['joinok', { from: 'B', by: 'B', j: j(x) }], ['moveask', { to: x, by: 'B', j: j(x) }], ['moveno', { to: x, from: 'B' }],
      ['moved', { from: 'L', j: j(x) }], ['unmoved', { from: 'L', a: 'B', ok: true }], ['unmove', { from: 'B' }],
      ['pair', { to: x, from: 'B', token: 't' }],
      ['sig', sig('B', x)], ['sig', sig('N', x, offer)], ['sig', sig('gone', x, { r: 'AAAA' })],
    ]) deliver(x, event, payload);
  }
  delete presence.B; sync(); await settle();
  deliver('A', 'sig', sig('B', 'A', { r: 'AAAA' }));   // a linked device away, then back
  await arrive('B'); await arrive('N');
  await tick(30000);
  assert.deepEqual(heard, { L: [], A: [] }, 'emitted after leaving');
  assert.deepEqual(out, { L: [], A: [] }, 'sent after leaving');
  assert.deepEqual([L.got, A.got, L.back, A.back], [[], [], [], []], 'setup passed on after leaving');
  assert.deepEqual(bus.tracks, [], 'tracked after leaving');
});

test('a listener that leaves during an event: listeners after it don’t hear that event (#204)', async () => {
  const { A } = await room();
  const later = [];
  A.on((ev) => { if (ev === 'status') A.leave(); });
  A.on((ev, d) => later.push(ev + ' ' + d));
  chOf('A').report('CLOSED');
  await settle();
  assert.deepEqual(later, [], 'a listener after the leave heard the event');
});

// --- calm clock sync (C3, N3, #169): a device that isn't the time keeper pings it every PING_TICK while
// settling and for JOIN_BURST pings when joining starts from calm, every PING_JOIN while joining, and every
// PING_CALM otherwise. The values are the ticket's, so the test says what the site does
const PING_TICK = 500, SETTLE_PINGS = 20, JOIN_BURST = 4, PING_JOIN = 2000, PING_CALM = 30000, JOIN_LINGER = 10000, JOIN_MAX = 120000;
// every ping sent from now on: { from, to, at }
const pingLog = () => { const log = []; bus.drop = (event, p) => { if (event === 'ping') log.push({ from: p.from, to: p.to, at: Date.now() }); return false; }; return log; };
const pingsOf = (log, who, after = -Infinity) => log.filter((p) => p.from === who && p.at > after).map((p) => p.at);
const gaps = (ts) => ts.slice(1).map((t, i) => t - ts[i]);
const every = (n, gap) => Array(n).fill(gap);
// a ping every PING_JOIN until `until`, the last within PING_JOIN of it, then the next PING_CALM after that one
function fastThenCalm(ts, until, what) {
  const fast = ts.filter((t) => t < until), calm = ts.filter((t) => t >= until);
  assert.ok(fast.length >= 2, what + ': fast pings');
  assert.deepEqual(gaps(fast), every(fast.length - 1, PING_JOIN), what + ': one every PING_JOIN');
  assert.ok(fast.at(-1) >= until - PING_JOIN, what + ': fast until the end');
  assert.equal(calm[0] - fast.at(-1), PING_CALM, what + ': then calm');
}
// a join burst: the first ping within PING_TICK of `t`, then JOIN_BURST in all, PING_TICK apart
function burst(ts, t, what) {
  assert.ok(ts[0] - t <= PING_TICK, what + ': pings within PING_TICK');
  assert.deepEqual(gaps(ts.slice(0, JOIN_BURST)), every(JOIN_BURST - 1, PING_TICK), what + ': JOIN_BURST pings PING_TICK apart');
}
// L keeps time and A has been calm a while
async function calmRoom() {
  const devs = await room();
  await tick(45000);
  assert.equal(typeof devs.A.joining, 'function', 'joinRoom has joining(on)');
  return devs;
}

test('a device that has just arrived pings SETTLE_PINGS times PING_TICK apart, then PING_CALM after the last (C3, #169)', async () => {
  const log = pingLog();
  await room();
  await tick(45000);
  const mine = log.filter((p) => p.from === 'A'), a = mine.map((p) => p.at);
  assert.ok(mine.every((p) => p.to === 'L'), 'to the time keeper');
  assert.deepEqual(gaps(a.slice(0, SETTLE_PINGS)), every(SETTLE_PINGS - 1, PING_TICK), 'SETTLE_PINGS pings PING_TICK apart');
  assert.equal(a[SETTLE_PINGS] - a[SETTLE_PINGS - 1], PING_CALM, 'the next one PING_CALM after the last of them');
});

test('a settled device with nothing joining sends 20 pings in 10 minutes, not 300 (N3, #169)', async () => {
  await room();
  await tick(15000);
  const log = pingLog();
  await tick(600000);
  assert.equal(pingsOf(log, 'A').length, 20);
});

test('joining(true) from calm clears the samples, pings within PING_TICK, JOIN_BURST pings, then one every PING_JOIN (#169)', async () => {
  const { A } = await calmRoom();
  assert.ok(A.samples.length > 0);
  const log = pingLog(), t = Date.now(), offset = A.offset;
  A.joining(true);
  assert.equal(A.samples.length, 0, 'the samples are cleared');
  deliver('A', 'pong', { to: 'A', t0: t - 1000, t1: t + 99999 });   // a reply to a ping sent before the clear
  assert.equal(A.samples.length, 0, 'a reply to a ping from before the clear is dropped');
  assert.equal(A.offset, offset, 'offset keeps its last value until a fresh reply');
  await tick(5000);
  assert.ok(A.samples.length > 0, 'fresh replies are used');
  const n = A.samples.length;
  A.joining(true);   // the same value again changes nothing: no new clear, no new burst
  assert.equal(A.samples.length, n, 'a second joining(true) clears nothing');
  await tick(15000);
  const a = pingsOf(log, 'A', t);
  burst(a, t, 'joining(true)');
  assert.deepEqual(gaps(a.slice(JOIN_BURST - 1)), every(a.length - JOIN_BURST, PING_JOIN), 'then one every PING_JOIN while join mode is open');
  assert.ok(a.length >= 10);
});

test('joining(false) keeps PING_JOIN pings for JOIN_LINGER, then PING_CALM after the last (#169)', async () => {
  const { A } = await calmRoom();
  const log = pingLog();
  A.joining(true);
  await tick(5000);
  const t = Date.now();
  A.joining(false);
  A.joining(false);   // twice changes nothing
  await tick(45000);
  const before = pingsOf(log, 'A').filter((x) => x <= t).at(-1);
  fastThenCalm([before, ...pingsOf(log, 'A', t)], t + JOIN_LINGER, 'after joining(false)');
});

test('a push without join mode pings fast for JOIN_LINGER after it (#169)', async () => {
  const { A } = await calmRoom();
  const log = pingLog(), t = Date.now();
  A.push('L', 400);
  await tick(45000);
  const a = pingsOf(log, 'A', t);
  burst(a, t, 'a push from calm');
  fastThenCalm(a.slice(JOIN_BURST - 1), t + JOIN_LINGER, 'after a push');
});

test('join mode open JOIN_MAX with no push goes calm; a push makes it fast again (#169)', async () => {
  const { A } = await calmRoom();
  const log = pingLog(), t = Date.now();
  A.joining(true);
  await tick(JOIN_MAX + 40000);
  const a = pingsOf(log, 'A', t);
  burst(a, t, 'joining(true)');
  fastThenCalm(a.slice(JOIN_BURST - 1), t + JOIN_MAX, 'join mode left open');
  const t2 = Date.now();
  A.push('L', 400);
  await tick(3000);
  burst(pingsOf(log, 'A', t2), t2, 'a push after JOIN_MAX');
});

test('join mode capped by JOIN_MAX: closing it stays calm, opening it again is fast (#169)', async () => {
  const { A } = await calmRoom();
  A.joining(true);
  await tick(JOIN_MAX + 40000);
  const log = pingLog(), t = Date.now();
  A.joining(false);
  await tick(JOIN_LINGER + 5000);
  assert.ok(pingsOf(log, 'A', t).length <= 1, 'closing a capped join screen: calm, no JOIN_LINGER');
  const t2 = Date.now();
  A.joining(true);
  await tick(3000);
  burst(pingsOf(log, 'A', t2), t2, 'opening join mode again');
});

test('when the time keeper changes, A settles again with the new one: SETTLE_PINGS pings, then calm (#169)', async () => {
  const devs = {};
  for (const id of ['L', 'B', 'A']) { devs[id] = joinRoom({ room: 'r', id, name: id.toLowerCase(), size: { w: 400, h: 800 } }); await tick(1); }
  await tick(45000);
  const { L, A } = devs;
  assert.equal(A.leader, 'L');
  const log = pingLog();
  L.leave(); delete presence.L; sync();
  const t = Date.now();
  assert.equal(A.leader, 'B');
  await tick(45000);
  const mine = log.filter((p) => p.from === 'A' && p.at > t), ts = mine.map((p) => p.at);
  assert.ok(mine.every((p) => p.to === 'B'), 'to the new time keeper');
  assert.deepEqual(gaps(ts.slice(0, SETTLE_PINGS)), every(SETTLE_PINGS - 1, PING_TICK), 'SETTLE_PINGS pings PING_TICK apart');
  assert.equal(ts[SETTLE_PINGS] - ts[SETTLE_PINGS - 1], PING_CALM, 'then calm');
});

test('the time keeper changes during a join burst: SETTLE_PINGS pings to the new one, then one every PING_JOIN, not the rest of the burst (#169)', async () => {
  const devs = {};
  for (const id of ['L', 'B', 'A']) { devs[id] = joinRoom({ room: 'r', id, name: id.toLowerCase(), size: { w: 400, h: 800 } }); await tick(1); }
  await tick(45000);
  const { L, A } = devs;
  A.joining(true);
  await tick(PING_TICK);   // one burst ping sent, JOIN_BURST - 1 still to send
  const log = pingLog();
  L.leave(); delete presence.L; sync();
  const t = Date.now();
  assert.equal(A.leader, 'B');
  await tick(SETTLE_PINGS * PING_TICK + 3 * PING_JOIN);
  const ts = pingsOf(log, 'A', t);
  assert.deepEqual(gaps(ts.slice(0, SETTLE_PINGS)), every(SETTLE_PINGS - 1, PING_TICK), 'SETTLE_PINGS pings PING_TICK apart');
  assert.deepEqual(gaps(ts.slice(SETTLE_PINGS - 1)), every(ts.length - SETTLE_PINGS, PING_JOIN), 'then one every PING_JOIN while joining');
});

test('the time keeper sends no pings, whatever joining says (#169)', async () => {
  const { L } = await calmRoom();
  const log = pingLog();
  L.joining(true); L.push('R', 400);
  await tick(20000);
  L.joining(false);
  await tick(20000);
  assert.deepEqual(pingsOf(log, 'L'), []);
});

test('a device that isn’t live sends no pings, even joining (#169)', async () => {
  const { A } = await calmRoom();
  chOf('A').report('CHANNEL_ERROR');
  assert.notEqual(A.status, 'live');
  const log = pingLog();
  A.joining(true);
  await tick(40000);
  assert.deepEqual(pingsOf(log, 'A'), []);
});

test('after leave() nothing is sent and joining() does nothing (#169, #204)', async () => {
  const { A } = await calmRoom();
  A.leave();
  const log = pingLog(), n = A.samples.length;
  assert.equal(A.joining(true), undefined);
  assert.equal(A.samples.length, n, 'joining after leave clears nothing');
  await tick(40000);
  assert.deepEqual(pingsOf(log, 'A'), []);
});

test('after 5 calm minutes, with a clock gone off while asleep, two devices that open join mode and push 300 ms apart join first try (C3, #169)', async () => {
  const { A, B } = await room();
  await tick(300000);
  assert.equal(typeof A.joining, 'function', 'joinRoom has joining(on)');
  // A's phone slept: its clock samples are 5 s off, and so is its offset
  for (const x of A.samples) x.off += 5000;
  A.offset += 5000;
  A.joining(true); B.joining(true);
  await tick(1000);
  A.push('R', 400);
  await tick(300);
  B.push('L', 400);
  await tick(5000);
  assert.deepEqual(names(A), ['joined A-B']);
  assert.deepEqual(names(B), ['joined A-B']);
});

// --- #168: inbox channels. A message for one device goes only to that device's inbox, heap:<code>:<id>. These
// devices have heap's own kind of id (lowercase letters and digits), so each opens an inbox; the tests above use
// ids like 'A', which INBOX_ID refuses, so they keep to the heap channel as before ---
const INBOX = (id) => 'heap:r:' + id;
const HEAP = 'heap:r';
async function inboxRoom(ids = ['l', 'a', 'c', 'd'], extra = {}) {
  const devs = {};
  for (const id of ids) {
    const got = [], heard = [];
    devs[id] = joinRoom({ room: 'r', id, name: id, size: { w: 400, h: 800 },
      onSignal: (from, data, away) => got.push(away === undefined ? [from, data] : [from, data, away]), ...extra[id] });
    devs[id].got = got; devs[id].heard = heard;
    devs[id].on((ev, d) => heard.push([ev, d]));
    await tick(1);
  }
  await settle();
  return devs;
}
const inboxOf = (id) => channels.find((c) => c.topic === INBOX(id));
const toInbox = (id, event, payload) => inboxOf(id).handlers['broadcast:' + event]?.({ payload });
const cand = (i) => ({ cand: { candidate: 'candidate:' + i } });
const jAB = { a: 'a', edgeA: 'R', alongA: 1, b: 'b', edgeB: 'L', alongB: 1 };
// everything put on the wire, by a channel's send or in a POST
const wire = () => [...bus.sent.map((m) => ({ ...m, how: 'heap' })), ...bus.posts.flatMap((p) => p.body.messages.map((m) => ({ topic: m.topic, event: m.event, payload: m.payload, how: 'post' })))];
const fromAtoB = (m) => (m.payload?.from === 'a' || m.payload?.by === 'a') && m.payload?.to === 'b';

test('inbox names and ids: heap:<code>:<id>, for heap’s own kind of id (#168)', () => {
  assert.equal(net.inboxName?.('photo-r', 'b'), 'heap:r:b');
  assert.ok(net.INBOX_ID instanceof RegExp, 'INBOX_ID is a named constant');
  for (const ok of ['b', 'k3x9a0', 'a'.repeat(40)]) assert.ok(net.INBOX_ID.test(ok), ok);
  for (const no of ['', 'B', 'a'.repeat(41), 'a:b', 'a b', 'zz-stranger', '__proto__']) assert.ok(!net.INBOX_ID.test(no), no);
});

test('each device listens on its own inbox, with no presence, and says so in its presence (#168)', async () => {
  await inboxRoom(['l', 'a']);
  assert.deepEqual(inboxOf('a')?.config, { broadcast: { self: false } }, 'heap:r:a, broadcast only');
  assert.equal(inboxOf('a').key, undefined, 'no presence on the inbox');
  assert.equal(presence.a.inbox, 1);
  assert.equal(presence.l.inbox, 1);
});

test('a message for one device reaches its inbox once, and no other device on any channel (#168)', async () => {
  const devs = await inboxRoom();
  // b comes last but has been here longest (Try again), so it becomes the time keeper: a's pings and asks go to it
  Object.assign(devs, await inboxRoom(['b'], { b: { since: 1 } }));
  const { a, b } = devs;
  assert.equal(a.leader, 'b');
  await tick(12_000);   // a settles its clock with b
  for (let i = 0; i < 10; i++) a.signal('b', cand(i));
  a.askMove(jAB, 'b'); a.answerMove({ by: 'b', j: jAB }, false); a.pairHello('tok', 'b');
  await tick(2000);
  const sent = wire().filter(fromAtoB), got = bus.got.filter(fromAtoB);
  const kinds = [...new Set(sent.map((m) => m.event))].sort();
  assert.deepEqual(kinds, ['admitsask', 'layoutask', 'moveask', 'moveno', 'pair', 'ping', 'sig']);
  assert.deepEqual(sent.filter((m) => m.how !== 'post' || m.topic !== INBOX('b')), [], 'every one of them went to b’s inbox');
  assert.equal(sent.filter((m) => m.event === 'sig').length, 10);
  assert.deepEqual(got.filter((m) => m.dev !== 'b' || m.topic !== INBOX('b')), [], 'c, d and l received none of them on any channel');
  assert.equal(got.length, sent.length, 'b got each one once');
  assert.deepEqual(b.got, Array.from({ length: 10 }, (_, i) => ['a', cand(i)]), 'b used the setup');
  assert.deepEqual(b.heard.map(([ev]) => ev).filter((ev) => ['moveask', 'moveno', 'pair'].includes(ev)), ['moveask', 'moveno', 'pair']);
  const pongs = bus.got.filter((m) => m.event === 'pong' && m.payload.to === 'a');
  assert.ok(pongs.length > 0 && pongs.every((m) => m.dev === 'a' && m.topic === INBOX('a')), 'b’s replies reach only a’s inbox');
  assert.ok(a.rtt !== null, 'a’s clock synced');
});

test('to a device whose presence has no inbox (an old tab), messages go on the heap channel, and its sig there is used (#168)', async () => {
  const { a } = await inboxRoom(['l', 'a', 'b']);
  delete presence.b.inbox; sync(); await settle();
  a.signal('b', cand(1));
  a.pairHello('tok', 'b');
  await tick(500);
  const sent = wire().filter(fromAtoB);
  assert.deepEqual(sent.map((m) => [m.event, m.how, m.topic]), [['sig', 'heap', HEAP], ['pair', 'heap', HEAP]]);
  chOf('b').send({ event: 'sig', payload: sig('b', 'a', cand(2)) });
  await tick(500);
  assert.deepEqual(a.got, [['b', cand(2)]]);
});

test('to an id INBOX_ID refuses, or one not in presence, messages go on the heap channel (#168)', async () => {
  const { a } = await inboxRoom(['l', 'a']);
  presence.Q = { name: 'q', w: 400, h: 800, joinedAt: Date.now(), inbox: 1 }; sync(); await settle();
  assert.ok(a.peers.Q, 'Q is in the room');
  a.signal('Q', cand(1)); a.signal('zz', cand(2));
  await tick(500);
  assert.deepEqual(wire().filter((m) => m.event === 'sig' && m.how === 'post'), [], 'no setup was posted');
  assert.deepEqual(bus.sent.filter((m) => m.event === 'sig').map((m) => [m.topic, m.payload.to]), [[HEAP, 'Q'], [HEAP, 'zz']]);
});

test('a presence meta whose inbox is anything but missing or 1 isn’t counted (#168, Rule 1)', async () => {
  const { a } = await inboxRoom(['l', 'a']);
  const bad = [true, '1', 2, 0, null, {}];
  bad.forEach((inbox, i) => { presence['x' + i] = { name: 'x', w: 400, h: 800, joinedAt: Date.now(), inbox }; });
  presence.ok = { name: 'ok', w: 400, h: 800, joinedAt: Date.now() };
  sync(); await settle();
  assert.deepEqual(Object.keys(a.peers).sort(), ['a', 'l', 'ok']);
});

test('presence says inbox: 1 only while the inbox is subscribed, and its status changes nothing else (#168)', async () => {
  const { l, a } = await inboxRoom(['l', 'a']);
  assert.ok(inboxOf('a'), 'a has an inbox');
  a.resize(500, 900); await settle();
  const said = [];
  a.on((ev, d) => said.push([ev, d]));
  for (const st of ['CHANNEL_ERROR', 'SUBSCRIBED', 'TIMED_OUT', 'SUBSCRIBED', 'CLOSED']) {
    inboxOf('a').report(st); await settle();
    const { name, w, h, joinedAt, inbox } = presence.a;
    assert.deepEqual({ name, w, h, joinedAt, inbox }, { name: 'a', w: 500, h: 900, joinedAt: a.joinedAt, inbox: st === 'SUBSCRIBED' ? 1 : undefined }, st);
    assert.equal(a.status, 'live', st);
  }
  assert.deepEqual(said.filter(([ev]) => ev === 'status'), [], 'the inbox’s status is never emitted');
  // while it is down, messages to a go on the heap channel
  l.signal('a', cand(1));
  await tick(500);
  assert.deepEqual(bus.sent.filter((m) => m.event === 'sig').map((m) => m.topic), [HEAP]);
  assert.deepEqual(a.got, [['l', cand(1)]]);
});

// --- #168: the POSTs to each inbox (Rule 3). Per recipient: in order, one POST in flight, at most INBOX_BATCH
// messages and INBOX_BATCH_BYTES of JSON in each, at most INBOX_QUEUE waiting, each POST gives up after INBOX_SEND_TIMEOUT ---
// POSTs to `topic` wait until the test answers them; an abort rejects one, as fetch does
function holdPosts(topic) {
  const held = [];
  bus.fetch = (p) => {
    if (!p.body.messages.every((m) => m.topic === topic)) return { status: 202, ok: true };
    return new Promise((ok, no) => {
      held.push({ p, ok: () => ok({ status: 202, ok: true }), fail: (status = 500) => ok({ status, ok: false }), throw: () => no(new TypeError('Failed to fetch')) });
      p.signal?.addEventListener('abort', () => no(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })));
    });
  };
  return held;
}
const state = (p) => { const r = { done: false, value: undefined }; p?.then?.((v) => { r.done = true; r.value = v; }); return r; };
const postsTo = (id) => bus.posts.filter((p) => p.body.messages.every((m) => m.topic === INBOX(id)));

test('the inbox limits are named constants (Rule 3, #168)', () => {
  assert.deepEqual([net.INBOX_QUEUE, net.INBOX_BATCH, net.INBOX_BATCH_BYTES, net.INBOX_SEND_TIMEOUT], [64, 10, 200 * 1024, 5000]);
});

test('a message to an inbox is one POST to the broadcast endpoint, as supabase-js sends it, and 202 resolves true (#168)', async () => {
  const { a } = await inboxRoom(['l', 'a', 'b']);
  const done = state(a.signal('b', cand(1)));
  await tick(200);
  const [p] = postsTo('b');
  assert.equal(p?.url, 'https://nyvutckalryqakntkluw.supabase.co/realtime/v1/api/broadcast');
  assert.equal(p.method, 'POST');
  assert.deepEqual(p.headers, { apikey: 'sb_publishable_WWjUYI8jl1F4_yvW43gjmw_D85r44LV', 'Content-Type': 'application/json' }, 'no Authorization until #176');
  assert.deepEqual(p.body, { messages: [{ topic: 'heap:r:b', event: 'sig', payload: { from: 'a', to: 'b', data: cand(1) }, private: false }] });
  assert.deepEqual(done, { done: true, value: true });
});

test('messages to one inbox go in order, one POST in flight, at most INBOX_BATCH in each (#168)', async () => {
  const { a } = await inboxRoom(['l', 'a', 'b']);
  const held = holdPosts(INBOX('b'));
  const done = Array.from({ length: 25 }, (_, i) => state(a.signal('b', cand(i))));
  await tick(200);
  assert.equal(held.length, 1, 'one POST in flight');
  for (let n = 0; n < 3; n++) { held[n]?.ok(); await tick(200); }
  assert.deepEqual(held.map((h) => h.p.body.messages.length), [10, 10, 5]);
  assert.deepEqual(held.flatMap((h) => h.p.body.messages.map((m) => m.payload.data.cand.candidate)), Array.from({ length: 25 }, (_, i) => 'candidate:' + i), 'in order');
  assert.ok(done.every((d) => d.done && d.value === true));
});

test('a POST carries at most INBOX_BATCH_BYTES of JSON (#168)', async () => {
  const { a } = await inboxRoom(['l', 'a', 'b']);
  const held = holdPosts(INBOX('b'));
  for (let i = 0; i < 5; i++) a.signal('b', { r: String(i).repeat(70 * 1024) });
  for (let n = 0; n < 4; n++) { await tick(200); held[n]?.ok(); }
  await tick(200);
  assert.deepEqual(held.map((h) => h.p.body.messages.length), [2, 2, 1]);
  for (const h of held) assert.ok(Buffer.byteLength(JSON.stringify(h.p.body)) <= 200 * 1024, 'the whole body, wrapper and commas included');
});

// a sig from a to b whose whole JSON message (topic, event, payload, private) is exactly `bytes` long
const sizedSig = (bytes) => {
  const item = (r) => Buffer.byteLength(JSON.stringify({ topic: INBOX('b'), event: 'sig', payload: { from: 'a', to: 'b', data: { r } }, private: false }));
  return { r: 'x'.repeat(bytes - item('')) };
};
const WRAP = Buffer.byteLength(JSON.stringify({ messages: [] }));   // {"messages":[]}

test('the byte cap counts the whole POST body: two messages that fit only without the wrapper and comma go in two POSTs (#168, Qodo on #279)', async () => {
  const { a } = await inboxRoom(['l', 'a', 'b']);
  const held = holdPosts(INBOX('b'));
  const half = (200 * 1024) / 2 - 3;   // two of them: 6 bytes under the cap, but over it with {"messages":[…,…]}
  a.signal('b', sizedSig(half)); a.signal('b', sizedSig(half));
  for (let n = 0; n < 3; n++) { await tick(200); held[n]?.ok(); }
  await tick(200);
  assert.deepEqual(held.map((h) => h.p.body.messages.length), [1, 1]);
  for (const h of held) assert.ok(Buffer.byteLength(JSON.stringify(h.p.body)) <= 200 * 1024);
});

test('a message too big for a POST on its own resolves false, is logged and is never posted; the next one goes (#168, Qodo on #279)', async () => {
  const { a } = await inboxRoom(['l', 'a', 'b']);
  let big, fits, next;
  const { warned } = await watching(async () => {
    big = state(a.signal('b', sizedSig(200 * 1024 - WRAP + 1)));   // its body would be 1 byte over
    fits = state(a.signal('b', sizedSig(200 * 1024 - WRAP)));      // exactly the cap
    next = state(a.signal('b', cand(1)));
    await tick(500);
  });
  assert.deepEqual(big, { done: true, value: false });
  assert.deepEqual([fits.value, next.value], [true, true]);
  const sent = postsTo('b').map((p) => p.body.messages.length);
  assert.deepEqual(sent, [1, 1], 'the one that fits alone, then the next; never the one too big');
  for (const p of postsTo('b')) assert.ok(Buffer.byteLength(JSON.stringify(p.body)) <= 200 * 1024);
  assert.equal(warned, 1);
});

test('at most INBOX_QUEUE messages wait for one inbox; more resolve false at once (#168)', async () => {
  const { a } = await inboxRoom(['l', 'a', 'b']);
  const held = holdPosts(INBOX('b'));
  const first = state(a.signal('b', cand(0)));
  await tick(200);
  assert.equal(held.length, 1, 'the first is in flight');
  const waiting = Array.from({ length: 64 }, (_, i) => state(a.signal('b', cand(i + 1))));
  const over = state(a.signal('b', cand(99)));
  await settle();
  assert.deepEqual(over, { done: true, value: false }, 'the 65th waiting resolves false at once');
  assert.ok(waiting.every((d) => !d.done) && !first.done);
  for (let n = 0; n < 8; n++) { held[n]?.ok(); await tick(200); }
  assert.ok(first.value === true && waiting.every((d) => d.value === true), 'the rest go');
  assert.ok(!held.some((h) => h.p.body.messages.some((m) => m.payload.data.cand.candidate === 'candidate:99')), 'the one over the cap is never sent');
});

test('a failed POST resolves its batch false, logs once, and the next batch to that device still goes (#168)', async () => {
  const { a } = await inboxRoom(['l', 'a', 'b']);
  const held = holdPosts(INBOX('b'));
  let one, two, three;
  const { warned } = await watching(async () => {
    one = state(a.signal('b', cand(1)));
    await tick(200);
    two = [state(a.signal('b', cand(2))), state(a.signal('b', cand(3)))];
    held[0].fail(500); await tick(200);
    three = state(a.signal('b', cand(4)));
    held[1].throw(); await tick(200);
    held[2]?.ok(); await tick(200);
  });
  assert.deepEqual(one, { done: true, value: false }, 'a 500');
  assert.ok(two.every((d) => d.done && d.value === false), 'a network error');
  assert.deepEqual(three, { done: true, value: true }, 'the next batch went');
  assert.equal(warned, 2, 'one log for each failed batch');
});

test('a POST that hangs gives up after INBOX_SEND_TIMEOUT and resolves false; the next one to that device still goes (#168)', async () => {
  const { a } = await inboxRoom(['l', 'a', 'b']);
  const held = holdPosts(INBOX('b'));
  let one, next;
  const { warned } = await watching(async () => {
    one = state(a.signal('b', cand(1)));
    await tick(200);
    next = state(a.signal('b', cand(2)));
    await tick(4700);
    assert.equal(one.done, false, 'not before INBOX_SEND_TIMEOUT');
    await tick(200);
    assert.deepEqual(one, { done: true, value: false });
    assert.equal(held[0].p.signal?.aborted, true, 'the POST was aborted');
    await tick(200);
    held[1]?.ok(); await tick(200);
  });
  assert.deepEqual(next, { done: true, value: true });
  assert.equal(warned, 1);
});

test('one device’s stuck POST doesn’t delay sends to another device (Rule 3, #168)', async () => {
  const { a } = await inboxRoom(['l', 'a', 'b', 'c']);
  holdPosts(INBOX('b'));
  const toB = state(a.signal('b', cand(1)));
  await tick(200);
  const toC = state(a.signal('c', cand(2)));
  await tick(200);
  assert.deepEqual(toC, { done: true, value: true });
  assert.equal(toB.done, false);
});

// --- #168: the Stranger Rule on the inbox. Anyone with the room code can post to any inbox, so what arrives there
// goes through the same checks as on the room's channel, and only the inbox's events are heard there ---
test('on a device’s inbox, setup for another id, from itself or malformed is dropped (Rule 1, #168)', async () => {
  const { a } = await inboxRoom(['l', 'a', 'b']);
  toInbox('a', 'sig', sig('b', 'c', cand(1)));
  toInbox('a', 'sig', sig('a', 'a', cand(2)));
  toInbox('a', 'sig', { from: 'b', to: 'a', data: { cand: {}, pub: 'AAAA' } });
  toInbox('a', 'sig', { from: 'b', to: 'a' });
  await tick(60_000);
  assert.deepEqual(a.got, []);
  toInbox('a', 'sig', sig('b', 'a', cand(3)));
  assert.deepEqual(a.got, [['b', cand(3)]], 'good setup from a device in the room is used');
});

test('on a device’s inbox, setup from an id not in the room is held and dropped as on the room’s channel (S1.6, #168)', async () => {
  const { a } = await inboxRoom(['l', 'a']);
  toInbox('a', 'sig', sig('n', 'a', cand(1)));
  toInbox('a', 'sig', sig('zz', 'a', cand(2)));
  await tick(500);
  assert.deepEqual(a.got, [], 'held');
  await arrive('n');
  assert.deepEqual(a.got, [['n', cand(1)]], 'passed on once presence lists n');
  await tick(net.EARLY_SIG_TTL + 100);
  await arrive('zz');
  assert.deepEqual(a.got, [['n', cand(1)]], 'dropped after EARLY_SIG_TTL');
});

test('on a device’s inbox, room-wide and time-keeper events are not used (Rule 1, #168)', async () => {
  const { l, a, b } = await inboxRoom(['l', 'a', 'b']);
  await tick(1000);
  const j = { a: 'a', edgeA: 'R', alongA: 1, b: 'b', edgeB: 'L', alongB: 1 };
  const now = Date.now();
  for (const x of [a, b]) x.heard.length = 0;
  for (const [to, event, payload] of [
    ['a', 'layout', { from: 'l', joins: [j] }], ['a', 'joined', { ...j, tA: 1, tB: 2, from: 'l' }],
    ['a', 'retry', { devs: ['a'], pushes: [{ dev: 'a', t: 2 }], from: 'l' }], ['a', 'nomatch', { dev: 'a', t: 2, from: 'l' }],
    ['a', 'admits', { from: 'l', open: true, ids: ['zz'], names: ['z'], no: [] }], ['a', 'moved', { from: 'l', j, by: 'l' }],
    ['a', 'unmoved', { from: 'l', a: 'a', ok: true }],
    // to the time keeper: pushes, unjoins, yeses and undos stay on the room's channel
    ['l', 'push', { dev: 'b', edge: 'L', along: 1, t: now }], ['l', 'unjoin', { a: 'a', b: 'b', from: 'b' }],
    ['l', 'joinok', { from: 'b', by: 'b', j }], ['l', 'unmove', { from: 'b' }],
  ]) toInbox(to, event, payload);
  await tick(3000);
  assert.deepEqual(a.joins, [], 'no layout or join from the inbox');
  assert.deepEqual(a.heard.filter(([ev]) => ['layout', 'joined', 'retry', 'nomatch', 'admits', 'moved', 'unmoved'].includes(ev)), []);
  assert.deepEqual(a.admits.ids, [], 'no list of who is in from the inbox');
  assert.deepEqual(l.joins, [], 'the time keeper took no push, yes or undo from its inbox');
});

test('on a device’s inbox, a ping or ask not for it, or malformed, is dropped (Rule 1, #168)', async () => {
  await inboxRoom(['l', 'a']);
  await tick(12_000);
  bus.posts.length = 0; bus.sent.length = 0;
  const now = Date.now();
  for (const [event, payload] of [
    ['ping', { from: 'a', to: 'x', t0: now }], ['ping', { from: 'a', t0: now }], ['ping', { from: 'a', to: 'l', t0: 'soon' }],
    ['layoutask', { from: 'a', to: 'x' }], ['layoutask', { from: 'zz', to: 'l' }], ['admitsask', { from: 'zz', to: 'l' }],
  ]) toInbox('l', event, payload);
  await tick(1100);
  assert.deepEqual(wire().filter((m) => ['pong', 'layout', 'admits'].includes(m.event)).map((m) => m.event), [], 'nothing answered');
});

// --- #168, #204: leaving. Both channels are removed once; nothing is posted after; what waits resolves false ---
test('leave() removes the room’s channel and the inbox once, posts nothing after and settles every waiting message false (#168)', async () => {
  const { a } = await inboxRoom(['l', 'a', 'b']);
  const held = holdPosts(INBOX('b'));
  const flying = state(a.signal('b', cand(1)));
  await tick(200);
  const waiting = [state(a.signal('b', cand(2))), state(a.signal('b', cand(3)))];
  const fromA = () => bus.posts.filter((p) => p.body.messages.some((m) => m.payload?.from === 'a')).length;
  const before = fromA();
  const { warned, unhandled } = await watching(async () => {
    a.leave(); a.leave();
    await settle();
    const after = state(a.signal('b', cand(4)));
    await tick(10_000);
    assert.deepEqual(after, { done: true, value: false }, 'a send after leaving');
  });
  assert.deepEqual(bus.removed, ['a', 'heap:r:a'], 'each channel removed once');
  assert.equal(held[0].p.signal?.aborted, true, 'the POST in flight was aborted');
  assert.deepEqual(flying, { done: true, value: false });
  assert.ok(waiting.every((d) => d.done && d.value === false), 'queued messages resolve false');
  assert.equal(fromA(), before, 'nothing posted after leaving');
  assert.deepEqual([warned, unhandled], [0, []], 'a leave isn’t a failure to log');
});

test('after leaving, nothing on the inbox is used and a late inbox status tracks nothing (#168, #204)', async () => {
  const { a } = await inboxRoom(['l', 'a', 'b']);
  a.leave();
  bus.tracks = [];
  const heard = listen(a);
  toInbox('a', 'sig', sig('b', 'a', cand(1)));
  toInbox('a', 'moveask', { to: 'a', by: 'b', j: jAB });
  for (const st of ['CHANNEL_ERROR', 'SUBSCRIBED']) inboxOf('a').report(st);
  await tick(1000);
  assert.deepEqual([a.got, heard, bus.tracks], [[], [], []]);
});

test('an inbox removeChannel that throws or rejects on leave is logged, not left unhandled (#168, #204)', async () => {
  for (const remove of [() => { throw new Error('no socket'); }, () => Promise.reject(new Error('no socket'))]) {
    channels = []; presence = {}; Object.assign(bus, fresh());
    const { a } = await inboxRoom(['l', 'a']);
    bus.remove = (c) => (c.topic === INBOX('a') ? remove() : undefined);
    const { warned, unhandled } = await watching(async () => { a.leave(); });
    assert.deepEqual(bus.removed, ['a', 'heap:r:a']);
    assert.deepEqual([warned, unhandled.length], [1, 0]);
  }
});

test('an older tab in the heap: its ping on the heap channel gets a pong on the heap channel, and its asks are answered (#168)', async () => {
  await inboxRoom(['l', 'a']);
  presence.o = { name: 'o', w: 400, h: 800, joinedAt: Date.now() }; sync(); await settle();   // an older tab: no inbox
  bus.sent.length = 0; bus.posts.length = 0;
  const now = Date.now();
  deliver('l', 'ping', { from: 'o', to: 'l', t0: now });
  deliver('l', 'layoutask', { from: 'o', to: 'l' });
  await tick(1500);
  const out = wire().filter((m) => (m.event === 'pong' && m.payload.to === 'o') || m.event === 'layout');
  assert.deepEqual(out.map((m) => [m.event, m.how, m.topic]).sort(), [['layout', 'heap', HEAP], ['pong', 'heap', HEAP]]);
});
