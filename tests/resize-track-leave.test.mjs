// #204 decision: "a ch.track that rejects after the leave ... is caught and logged with
// console.warn. No unhandled rejections." That covers the track from s.resize too: one
// still under way at the leave has its outcome handled (blind review of #209).
import { test, mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

let channels = [], presence = {}, trackHook = null;
class FakeChannel {
  handlers = {};
  on(type, filter, h) { this.handlers[type + ':' + filter.event] = h; return this; }
  send() {}
  presenceState() { return Object.fromEntries(Object.entries(presence).map(([k, m]) => [k, [m]])); }
  track(m) {
    if (trackHook) return trackHook();
    presence[this.key] = m; for (const c of channels) c.handlers['presence:sync']?.();
    return Promise.resolve();
  }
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
  channels = []; presence = {}; trackHook = null;
});
afterEach(() => { mock.timers.reset(); globalThis.performance = realPerformance; });
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

test('a resize whose track is still under way at the leave has its outcome handled (#204)', async () => {
  const A = joinRoom({ room: 'r', id: 'A', name: 'a', size: { w: 400, h: 800 } });
  await settle();
  assert.equal(A.status, 'live');
  let handled = false;
  trackHook = () => {
    const p = new Promise(() => {});          // still under way; it would reject once the channel is gone
    const then = p.then.bind(p);
    p.then = (...a) => { handled = true; return then(...a); };
    return p;
  };
  A.resize(500, 900);       // in the room: track under way
  A.leave();
  await settle();
  assert.equal(handled, true, 'nothing catches the track from resize: a rejection after the leave is unhandled, not logged');
});

test('a resize whose track rejects after the leave is logged once, with no unhandled rejection (#204)', async (t) => {
  const A = joinRoom({ room: 'r', id: 'A', name: 'a', size: { w: 400, h: 800 } });
  await settle();
  assert.equal(A.status, 'live');
  let reject, p;
  trackHook = () => (p = new Promise((_, no) => { reject = no; }));
  const warn = t.mock.method(console, 'warn', () => {});
  A.resize(500, 900);
  A.leave();
  reject(new Error('channel gone'));
  // still before Node reports unhandled rejections, so a missing handler fails on the assertion
  for (let i = 0; i < 3; i++) await Promise.resolve();
  try {
    assert.equal(warn.mock.callCount(), 1, 'the rejection after the leave was not logged with console.warn');
  } finally { p.catch(() => {}); }   // the test's own handler, added only after the check
});
