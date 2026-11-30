// #204: "after leaving, nothing comes in". The presence handler returns if a 'peers' listener
// left ("no held setup ... is passed on"), but the loop that passes on held setup must check
// `left` between messages too: an onSignal that leaves on the first held message gets no more
// (blind review of #209).
import { test } from 'node:test';
import assert from 'node:assert/strict';

let channels = [], presence = {};
class FakeChannel {
  handlers = {};
  on(type, filter, h) { this.handlers[type + ':' + filter.event] = h; return this; }
  send() {}
  presenceState() { return Object.fromEntries(Object.entries(presence).map(([k, m]) => [k, [m]])); }
  track(m) { presence[this.key] = m; return Promise.resolve(); }
  subscribe(cb) { cb('SUBSCRIBED'); }
}
globalThis.window = { supabase: { createClient: () => ({
  channel: (name, { config }) => { const c = new FakeChannel(); c.key = config.presence.key; channels.push(c); return c; },
  removeChannel() {},
}) } };
const { joinRoom } = await import('../web/net.js');
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

test('an onSignal that leaves on the first held setup message gets no more of it (#204)', async () => {
  const got = [];
  let A;
  A = joinRoom({ room: 'r', id: 'A', name: 'a', size: { w: 400, h: 800 },
    onSignal: (from, data) => { got.push(data.cand.candidate); A.leave(); } });
  await settle();
  const ch = channels.find((c) => c.key === 'A');
  // B isn't in presence yet: its setup is held
  for (const n of ['one', 'two', 'three']) ch.handlers['broadcast:sig']({ payload: { from: 'B', to: 'A', data: { cand: { candidate: n } } } });
  assert.deepEqual(got, []);
  presence.B = { name: 'b', w: 400, h: 800, joinedAt: 1 };
  ch.handlers['presence:sync']();
  try {
    assert.deepEqual(got, ['one'], 'held setup was passed on after leave()');
  } finally { A.leave(); }
});
