// #204: "no timer (pings, asks, NO_MATCH_AFTER waits) can start again" once left.
// A listener that calls leave() during an event stops later listeners, and the handler
// that emitted must stop too: it starts no timer after the leave (blind review of #209).
import { test, mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const LAG = 100;
let channels = [], presence = {};
class FakeChannel {
  handlers = {};
  on(type, filter, h) { this.handlers[type + ':' + filter.event] = h; return this; }
  send({ event, payload }) {
    const copy = JSON.parse(JSON.stringify(payload));
    for (const c of channels) if (c !== this) setTimeout(() => c.handlers['broadcast:' + event]?.({ payload: copy }), LAG);
  }
  presenceState() { return Object.fromEntries(Object.entries(presence).map(([k, m]) => [k, [m]])); }
  async track(m) { presence[this.key] = m; for (const c of channels) c.handlers['presence:sync']?.(); }
  subscribe(cb) { cb('SUBSCRIBED'); }
}
globalThis.window = { supabase: { createClient: () => ({
  channel: (name, { config }) => { const c = new FakeChannel(); c.key = config.presence.key; channels.push(c); return c; },
  removeChannel() {},
}) } };
const realPerformance = globalThis.performance;
const { joinRoom } = await import('../web/net.js');

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
  globalThis.performance = { timeOrigin: 0, now: () => Date.now() };
  channels = []; presence = {};
});
afterEach(() => { mock.timers.reset(); globalThis.performance = realPerformance; });
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
const tick = async (ms) => { for (let k = 0; k < ms; k += 50) { mock.timers.tick(Math.min(50, ms - k)); await settle(); } };

async function room() {
  const devs = {};
  for (const [id, w, h] of [['L', 1440, 900], ['A', 400, 800], ['B', 400, 800]]) {
    devs[id] = joinRoom({ room: 'r', id, name: id.toLowerCase(), size: { w, h } });
    await tick(1);
  }
  await settle();
  return devs;
}
// records each setTimeout call made after `isLeft()` turns true
function timersAfter(isLeft) {
  const real = globalThis.setTimeout, after = [];
  globalThis.setTimeout = (...a) => { if (isLeft()) after.push(new Error().stack); return real(...a); };
  return { after, restore: () => { globalThis.setTimeout = real; } };
}

test('a leave from a "leader" listener: no ask timer starts after it (#204)', async () => {
  const { B } = await room();
  assert.equal(B.leader, 'L');
  let left = false;
  B.on((ev) => { if (ev === 'leader') { B.leave(); left = true; } });
  const t = timersAfter(() => left);
  try {
    delete presence.L;
    channels.find((c) => c.key === 'B').handlers['presence:sync']();   // L goes: A keeps time, B asks it
  } finally { t.restore(); }
  assert.equal(left, true);
  assert.deepEqual(t.after, [], 'a timer started after leave()');
});

test('a leave from a "pushed" listener: the time keeper starts no burst timer after it (#204)', async () => {
  const { L } = await room();
  let left = false;
  L.on((ev) => { if (ev === 'pushed') { L.leave(); left = true; } });
  const t = timersAfter(() => left);
  try { L.push('R', 450); } finally { t.restore(); }
  assert.equal(left, true);
  assert.deepEqual(t.after, [], 'a timer started after leave()');
});
