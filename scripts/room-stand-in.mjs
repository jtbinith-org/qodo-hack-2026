// A stand-in for the room server (#180), so the two-browser test and the device check use none of the Supabase
// free plan's Realtime messages. It lives in the test process: nothing listens on a port and web/ doesn't change.
// Each test browser context gets the page code below in place of the vendored supabase.js; the page code passes
// what heap sends to the test process through a binding (__roomOut), and the hub answers with page.evaluate (__roomIn).
//
// It fakes only what heap calls today (web/net.js): createClient(url, key), client.channel(name, { config }),
// client.removeChannel(ch), and on a channel on('broadcast', { event }), on('presence', { event: 'sync' }),
// presenceState(), track(meta), send({ type: 'broadcast', event, payload }) and subscribe(cb), and a POST to
// Supabase's broadcast endpoint (/realtime/v1/api/broadcast), which heap uses for inbox messages (#168). Anything
// else fails loudly. What it can't show (real delays, dropped messages, rate limits, reconnects, the real library) stays in
// `npm run test:browsers:live`.
//
//   createHub()              the room server: topics, presence, counts and problems (anything a run must fail on)
//   useStandIn(context, hub) wires a Playwright browser context to the hub, and records any request or
//                            WebSocket to *.supabase.co in hub.problems (and lets none of them out)
//   pageCode(win)            what the page runs in place of vendor/supabase.js: sets win.supabase = { createClient }

export const STAND_IN_LAG = 30;               // ms from a broadcast to each receiver
export const STAND_IN_PRESENCE_LAG = 100;     // ms from a change in presence to each subscriber's sync
export const STAND_IN_SUBSCRIBE_LAG = 10;     // ms from subscribe to SUBSCRIBED
export const STAND_IN_MAX_BYTES = 256 * 1024; // the free plan's largest message (UTF-8 JSON)

// any address on a *.supabase.co host, with or without a port (Qodo on #223): by host, not by text
const SUPABASE = (url) => { try { const h = new URL(String(url)).hostname; return h === 'supabase.co' || h.endsWith('.supabase.co'); } catch { return false; } };
// Supabase's REST broadcast endpoint on this project's own host, the one web/net.js uses (#168). Another project's
// endpoint is a leak like any other *.supabase.co address (Qodo on #279)
// A constant, not read from web/: the runner runs a copy of this file outside the repo (scripts/agent-watch.mjs).
// tests/room-stand-in.test.mjs keeps it the same as web/net.js's SUPABASE_URL
export const PROJECT_HOST = 'nyvutckalryqakntkluw.supabase.co';
export const isBroadcast = (url) => { try { const u = new URL(String(url)); return u.protocol === 'https:' && u.hostname === PROJECT_HOST && u.pathname === '/realtime/v1/api/broadcast'; } catch { return false; } };
const bytes = (s) => Buffer.byteLength(s, 'utf8');

export function createHub() {
  const topics = new Map();   // topic -> Set of joined channels, in the order they joined
  const problems = [];
  const tally = { total: 0, byEvent: {}, byDevice: {}, bySecond: new Map() };
  const count = (event, device, n) => {
    tally.total += n;
    tally.byEvent[event] = (tally.byEvent[event] || 0) + n;
    tally.byDevice[device] = (tally.byDevice[device] || 0) + n;
    const s = Math.floor(Date.now() / 1000);
    tally.bySecond.set(s, (tally.bySecond.get(s) || 0) + n);
  };
  const members = (topic) => topics.get(topic) || new Set();
  const stateOf = (topic) => {
    const st = {};
    for (const c of members(topic)) if (c.meta !== undefined) (st[c.key] ||= []).push(c.meta);
    return JSON.stringify(st);
  };

  // One lane per page and kind of message, each with a fixed lag: a lane's messages are delivered in the order
  // they were sent, each no sooner than its lag. Presence has its own slower lane, so a broadcast can arrive
  // before a sync sent just before it, as on the real server (#92). A channel that has left gets nothing more
  function lane(deliver, lag) {
    const queue = []; let timer = null;
    const drain = () => {
      timer = null;
      const now = Date.now(), due = [];
      while (queue.length && queue[0].at <= now) { const { c, m } = queue.shift(); if (!c.left) due.push(m); }
      if (due.length) deliver(due);
      if (queue.length) timer = setTimeout(drain, queue[0].at - now);
    };
    return (c, m) => { queue.push({ at: Date.now() + lag, c, m }); timer ??= setTimeout(drain, lag); };
  }
  function syncAll(topic, device, extra = 0) {
    const state = stateOf(topic), to = [...members(topic)];
    for (const r of to) r.page.presence(r, { ch: r.id, type: 'sync', state });
    count('presence', device, extra + to.length);
  }
  function remove(c) {
    c.left = true;
    const m = topics.get(c.topic);
    m?.delete(c);
    if (m && !m.size) topics.delete(c.topic);
  }
  function leave(c) { if (c.left) return; remove(c); if (c.meta !== undefined) syncAll(c.topic, c.key); }

  function connect(deliver) {
    const page = {
      channels: new Map(),   // channel id -> channel, for this page's documents
      gone: new Set(),       // channel ids that left with a document that went away
      broadcast: lane(deliver, STAND_IN_LAG),
      presence: lane(deliver, STAND_IN_PRESENCE_LAG),
      status: lane(deliver, STAND_IN_SUBSCRIBE_LAG),
    };
    const ops = {
      join({ ch, topic, self, key }) {
        if (page.channels.has(ch)) return problems.push(`channel ${ch} subscribed twice`);
        const c = { id: ch, page, topic: String(topic), self: !!self, key: String(key), meta: undefined, left: false };
        page.channels.set(ch, c);
        if (!topics.has(c.topic)) topics.set(c.topic, new Set());
        topics.get(c.topic).add(c);
        page.status(c, { ch, type: 'status', status: 'SUBSCRIBED' });
        // the room's presence comes with the join's reply, as from the real server: right after SUBSCRIBED, in the same lane
        page.status(c, { ch, type: 'sync', state: stateOf(c.topic) });
        count('presence', c.key, 1);
      },
      send(c, { event, payload }) {
        const size = bytes(event) + bytes(payload);
        if (size > STAND_IN_MAX_BYTES) return problems.push(`a ${event} message of ${size} bytes on ${c.topic} is over the room server's ${STAND_IN_MAX_BYTES} bytes, so it wasn't delivered`);
        const to = [...members(c.topic)].filter((r) => r !== c || c.self);
        for (const r of to) r.page.broadcast(r, { ch: r.id, type: 'broadcast', event, payload });
        count(event, c.key, 1 + to.length);
      },
      track(c, { meta }) { c.meta = JSON.parse(meta); syncAll(c.topic, c.key, 1); },
      // a POST to the broadcast endpoint: each message goes to every subscriber of its topic (the POST has no
      // channel of its own), counted 1 + receivers to the device that posted (#168)
      rest(text) {
        let list;
        try { list = JSON.parse(text)?.messages; } catch {}
        if (!Array.isArray(list)) return problems.push(`a POST to the broadcast endpoint the stand-in can't read: ${String(text).slice(0, 200)}`), 400;
        const device = [...page.channels.values()].find((c) => c.meta !== undefined && !c.left)?.key ?? 'rest';
        for (const m of list) {
          if (typeof m?.topic !== 'string' || typeof m.event !== 'string' || m.private !== false) { problems.push(`a POSTed message the stand-in doesn't fake: ${JSON.stringify(m)?.slice(0, 200)}`); continue; }
          const payload = JSON.stringify(m.payload ?? null), size = bytes(m.event) + bytes(payload);
          if (size > STAND_IN_MAX_BYTES) { problems.push(`a POSTed ${m.event} message of ${size} bytes on ${m.topic} is over the room server's ${STAND_IN_MAX_BYTES} bytes, so it wasn't delivered`); continue; }
          const to = [...members(m.topic)];
          for (const r of to) r.page.broadcast(r, { ch: r.id, type: 'broadcast', event: m.event, payload });
          count(m.event, device, 1 + to.length);
        }
        return 202;
      },
      leave(c) { leave(c); },
    };
    return {
      // a message from the page code. A page's own mistakes are problems, never a crash of the test process
      out(m) {
        if (m?.op === 'refused') return problems.push(`the page asked for something the stand-in doesn't fake: ${String(m.what).slice(0, 200)}`);
        const op = m && Object.hasOwn(ops, m.op) ? m.op : null;
        if (!op) return problems.push(`the page sent something the stand-in doesn't know: ${JSON.stringify(m)?.slice(0, 200)}`);
        if (op === 'join') return ops.join(m);
        if (op === 'rest') return problems.push('a POST must come through the broadcast route');
        const c = page.channels.get(m.ch);
        if (!c && page.gone.has(m.ch)) return;   // its document is going away: the channel left with it (Qodo on #223)
        if (!c) return problems.push(`${op} on a channel that never subscribed (supabase-js would POST it to the broadcast endpoint; heap posts there itself only for inboxes, #168)`);
        if (!c.left) ops[op](c, m);
      },
      // a POST to the broadcast endpoint from this page: the HTTP status to answer with
      rest: (text) => ops.rest(text),
      // the page's socket closed: it closed, or its main frame went to a new document
      // all its channels leave at once, and each room it was in gets one sync
      disconnect() {
        const gone = [...page.channels.values()].filter((c) => !c.left), rooms = new Map();
        for (const id of page.channels.keys()) page.gone.add(id);
        page.channels.clear();
        for (const c of gone) { remove(c); if (c.meta !== undefined) rooms.set(c.topic, c.key); }
        for (const [topic, key] of rooms) syncAll(topic, key);
      },
    };
  }

  function counts() {
    let busiestSecond = { at: null, messages: 0 };
    for (const [s, n] of tally.bySecond) if (n > busiestSecond.messages) busiestSecond = { at: new Date(s * 1000).toISOString(), messages: n };
    return { total: tally.total, byEvent: { ...tally.byEvent }, byDevice: { ...tally.byDevice }, busiestSecond };
  }
  return { problems, connect, counts };
}

// Runs in the page, serialised with toString(): it may use nothing from this module. `win` is the page's window
// (a plain object in the unit tests). Payloads and presence go as JSON text, so each receiver gets its own copy
export function pageCode(win) {
  const doc = Math.random().toString(36).slice(2);   // this document: the next one never reuses a channel id
  const open = new Map();                            // channel id -> what it does with what arrives
  let n = 0;
  const out = (m) => { try { Promise.resolve(win.__roomOut(m)).catch(() => {}); } catch {} };   // a page that is going away can't send
  // a handler that throws is reported as the page's own error, as a real socket's would be
  const run = (f, ...a) => { try { f(...a); } catch (e) { setTimeout(() => { throw e; }); } };
  win.__roomIn = (list) => { for (const m of list) open.get(m.ch)?.(m); };
  // thrown in the page and recorded as a stand-in problem, so a device check STOPs rather than FAILs (Qodo on #223)
  const fake = (what) => { out({ op: 'refused', what }); return new Error(`the room server's stand-in doesn't fake ${what} (scripts/room-stand-in.mjs)`); };

  function createClient(url, key) {
    if (typeof url !== 'string' || typeof key !== 'string') throw fake('createClient without a url and a key');
    const mine = new WeakMap();   // channel -> its leave, for removeChannel
    function channel(name, { config = {} } = {}) {
      const id = `${doc}:${++n}`, self = !!config.broadcast?.self;
      // Supabase gives a channel without a presence key a random one; it isn't in presence until it tracks
      const key = typeof config.presence?.key === 'string' && config.presence.key ? config.presence.key : 'anon-' + Math.random().toString(36).slice(2, 12);
      const heard = new Map(), syncs = [];
      let state = {}, report = null, subscribed = false, left = false;
      const ch = {
        on(type, filter, cb) {
          if (type === 'broadcast' && typeof filter?.event === 'string') { if (!heard.has(filter.event)) heard.set(filter.event, []); heard.get(filter.event).push(cb); }
          else if (type === 'presence' && filter?.event === 'sync') syncs.push(cb);
          else throw fake(`on('${type}', ${JSON.stringify(filter)})`);
          return ch;
        },
        presenceState: () => state,
        track(meta) { if (left) return Promise.resolve('error'); out({ op: 'track', ch: id, meta: JSON.stringify(meta) }); return Promise.resolve('ok'); },
        send({ type, event, payload } = {}) {
          if (type !== 'broadcast') throw fake(`send({ type: '${type}' })`);
          if (left) return Promise.resolve('error');
          out({ op: 'send', ch: id, event: String(event), payload: JSON.stringify(payload ?? null) });
          return Promise.resolve('ok');
        },
        subscribe(cb) {
          if (subscribed) throw fake('a second subscribe on one channel');
          subscribed = true; report = typeof cb === 'function' ? cb : null;
          open.set(id, (m) => {
            if (left) return;
            if (m.type === 'status') { if (report) run(report, m.status); }
            else if (m.type === 'broadcast') { const msg = { type: 'broadcast', event: m.event, payload: JSON.parse(m.payload) }; for (const f of heard.get(m.event) || []) run(f, msg); }
            else if (m.type === 'sync') { state = JSON.parse(m.state); for (const f of syncs) run(f); }
          });
          out({ op: 'join', ch: id, topic: name, self, key });
          return ch;
        },
      };
      mine.set(ch, () => {
        if (left) return;
        left = true; open.delete(id);
        if (subscribed) out({ op: 'leave', ch: id });
        if (report) run(report, 'CLOSED');
      });
      return ch;
    }
    function removeChannel(ch) {
      const leave = mine.get(ch);
      if (!leave) throw fake('removeChannel of a channel from another client');
      leave();
      return Promise.resolve('ok');
    }
    return { channel, removeChannel };
  }
  win.supabase = { createClient };
}

export async function useStandIn(context, hub) {
  const leak = (what) => hub.problems.push(`${what} (a stand-in run must never reach the real room server)`);
  // registered before the stand-in's own route, so vendor/supabase.js is answered by the stand-in whatever its address
  await context.route(SUPABASE, (r) => { leak(`a request to ${r.request().url()}`); return r.abort(); });
  await context.routeWebSocket(SUPABASE, (ws) => { leak(`a WebSocket to ${ws.url()}`); ws.close(); });
  // only the test's own 127.0.0.1 server's copy is swapped; a vendor script from anywhere else goes to the leak check (Qodo on #223)
  await context.route('**/vendor/supabase.js', (r) => (new URL(r.request().url()).hostname === '127.0.0.1' ? r.fulfill({ status: 200, contentType: 'text/javascript', body: `(${pageCode})(window);\n` }) : r.fallback()));
  const links = new Map();   // page -> its link to the hub
  const linkOf = (page) => {
    let link = links.get(page);
    if (link) return link;
    let chain = Promise.resolve();   // one delivery at a time, so a page never gets a message before an earlier one
    link = hub.connect((list) => { chain = chain.then(() => page.evaluate((l) => window.__roomIn?.(l), list)).catch(() => {}); });
    links.set(page, link);
    page.on('websocket', (ws) => leak(`a WebSocket to ${ws.url()}`));
    page.on('close', () => link.disconnect());
    // a main-frame navigation closes the old document's socket; a change of address in the same document doesn't
    page.on('request', (r) => { try { if (r.isNavigationRequest() && r.frame() === page.mainFrame()) link.disconnect(); } catch {} });
    return link;
  };
  // registered after the leak check, so it is matched first: a POST to the broadcast endpoint (#168) is answered here and
  // never reaches the network. Anything else to that address, or from no page, goes on to the leak check
  await context.route(isBroadcast, (r) => {
    const req = r.request();
    let page = null;
    try { page = req.frame().page(); } catch {}
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'apikey, content-type' } });
    if (req.method() !== 'POST' || !page) return r.fallback();
    const status = linkOf(page).rest(req.postData() ?? '');
    return r.fulfill({ status, headers: { 'access-control-allow-origin': '*' }, body: '' });
  });
  context.on('page', linkOf);
  for (const page of context.pages()) linkOf(page);
  await context.exposeBinding('__roomOut', ({ page }, m) => { linkOf(page).out(m); });
}
