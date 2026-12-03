// Room networking over Supabase Realtime: who is here, a shared clock, and joins.
// The server only relays messages. One device (the earliest to arrive) is the "time
// keeper": everyone syncs their clock to it, and it decides which orb pushes pair up.
import { addJoins, matchPushes, isValidJoins, removeJoin } from './layout.js';
import { validPeerMeta, validPing, validPong, validJoined, validRetry, validNoMatch, validSignal, validLayoutAsk, inRoom, cleanName } from './check.js';

const SUPABASE_URL = 'https://nyvutckalryqakntkluw.supabase.co';
const SUPABASE_KEY = 'sb_publishable_WWjUYI8jl1F4_yvW43gjmw_D85r44LV'; // public by design

const WINDOW = 2000; // two pushes this close in time can pair (ms)
// Clock sync (C3, N3, #169). A device that isn't the time keeper pings it on a PING_TICK timer, at
// the first pace that applies: settling (SETTLE_PINGS pings after the time keeper changes) and a join
// burst (JOIN_BURST pings when joining starts from calm) every tick, joining every PING_JOIN, calm
// every PING_CALM. Joining lasts while join mode is open (at most JOIN_MAX after it opened or the
// latest push), and JOIN_LINGER after it closes or after a push. SAMPLE_MAX clock replies are kept (ms)
const PING_TICK = 500, SETTLE_PINGS = 20, JOIN_BURST = 4, PING_JOIN = 2000, PING_CALM = 30000;
const JOIN_LINGER = 10000, JOIN_MAX = 120000, SAMPLE_MAX = 30;
const LAYOUT_GAP = 1000; // the time keeper answers layout asks at most once in this long (ms)
// A device that asked for the layout asks again about every ASK_EVERY (jittered, never sooner
// than LAYOUT_GAP) until the time keeper's layout arrives, at most ASK_TRIES asks in all
const ASK_EVERY = 2000, ASK_TRIES = 5;
// Connection setup is used only from devices in the room (S1.6). A device that has just joined
// can send setup before this device's presence lists it, so setup from an id not in the room is
// held: at most EARLY_SIG_HOLD messages and EARLY_SIG_BYTES (as UTF-8 JSON) from each of at most
// EARLY_SIG_SENDERS ids, for at most EARLY_SIG_TTL ms. It's passed on if presence lists the sender
// in time and dropped otherwise. A message that doesn't fit is dropped and takes no slot. Real
// early setup is a key, an offer and a few candidates; a relay frame can't be early (S1.6)
export const EARLY_SIG_HOLD = 30, EARLY_SIG_SENDERS = 8, EARLY_SIG_TTL = 5000, EARLY_SIG_BYTES = 32 * 1024;
const utf8 = new TextEncoder();
const wall = () => performance.timeOrigin + performance.now();

// `onSignal` (optional) receives messages sent with s.signal(to, data): a lane for
// pages that set up direct device-to-device connections. Only the addressee handles them.
// `linked(from)` (optional) says whether this device already holds a key for `from`. A device
// it holds a key for can drop out of presence for a moment mid-transfer (its socket rejoins).
// Its relay frames are then passed on as onSignal(from, data, true): "away", not to be used
// yet. Only peers.js can tell a real frame from a forged one, so it opens each, holds the real
// ones and uses none until `onReturn(from)` says presence lists that device again.
// the room's channel: heap:<code>. Its own name, so it never meets the universal sharing app at the root (stitch:)
export const channelName = (room) => 'heap:' + String(room).replace(/^photo-/, '');
// Inbox channels (#168). A message for one device goes to that device's own inbox, heap:<code>:<id>, not to the
// whole room: Supabase counts a broadcast to N devices as N + 1 messages, a message to one inbox as 2. Each
// device listens on its inbox with no presence and says so in its presence (`inbox: 1`) while it is subscribed.
// Messages go to an inbox only for ids like heap's own (INBOX_ID); anything else, and any device whose presence
// doesn't say it has one (an older tab), gets the room's channel as before
export const inboxName = (room, id) => channelName(room) + ':' + id;
export const INBOX_ID = /^[a-z0-9]{1,40}$/;
// the events a device listens for on its inbox, as well as on the room's channel (older tabs send them there)
const INBOX_EVENTS = new Set(['ping', 'pong', 'layoutask', 'admitsask', 'moveask', 'moveno', 'pair', 'sig']);
const BROADCAST_URL = SUPABASE_URL + '/realtime/v1/api/broadcast';
// Messages to each inbox wait in order, at most INBOX_QUEUE (more resolve false at once). One POST is in flight per
// recipient, carrying everything waiting up to INBOX_BATCH messages and INBOX_BATCH_BYTES of JSON, the whole body
// counted. A message too big for a POST on its own resolves false and is logged, never posted. Each POST gives up after INBOX_SEND_TIMEOUT ms. Recipients never wait on each other (Rule 3)
export const INBOX_QUEUE = 64, INBOX_BATCH = 10, INBOX_BATCH_BYTES = 200 * 1024, INBOX_SEND_TIMEOUT = 5000;
const BODY_BYTES = JSON.stringify({ messages: [] }).length;   // the POST body's own bytes around its messages
// since: when this device first joined (Try again after a lost connection), so it keeps its place: the time
// keeper and host are whoever has been here longest, and a rejoin isn't newer than someone who came later
export function joinRoom({ room, id, name, size, onSignal, onReturn = () => {}, linked = () => false, since = null, admitted = null }) {
  const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  const ch = client.channel(channelName(room), { config: { broadcast: { self: false }, presence: { key: id } } });
  // this device's inbox (#168): none for an id that no other device would send to
  const box = INBOX_ID.test(id) ? client.channel(inboxName(room, id), { config: { broadcast: { self: false } } }) : null;
  const joinedAt = since ?? wall();
  const s = {
    id, name, room, status: 'connecting',
    joinedAt,   // when this device joined
    peers: {},            // id -> { name, w, h, joinedAt }
    leader: null,
    offset: 0, rtt: null, samples: [],
    joins: [],
    admits: admitted || { open: false, ids: [], names: [], no: [] },   // who the host has let in (1.6, 1.7); shared by the time keeper. Kept over a Try again
    listeners: new Set(),
    now: () => wall() + s.offset,   // shared clock (ms)
  };
  // Set by the first leave(), before its cleanup, and never cleared: a room is never joined again,
  // a new join makes a new net (#204). Once left, nothing comes in or goes out: every handler, call,
  // timer, send and event does nothing. `status` stays what it was, so only this says the room is left
  let left = false;
  // what this device says about itself in presence: inbox: 1 only while its inbox is subscribed (#168)
  let cur = { w: size.w, h: size.h }, boxUp = false;
  const meta = () => ({ name, w: cur.w, h: cur.h, joinedAt, ...(boxUp && { inbox: 1 }) });
  // checked before each listener: one that calls leave() stops the event reaching the rest
  const emit = (ev, data) => { for (const f of s.listeners) { if (left) return; f(ev, data); } };
  // on the room's channel: a promise of true once handed to it, false if dropped (the room was left) or refused
  const send = (event, payload) => (left ? Promise.resolve(false)
    : Promise.resolve(ch.send({ type: 'broadcast', event, payload })).then((r) => r === 'ok', () => false));
  // A message for one device (`to`): to its inbox if its presence says it has one, else on the room's channel.
  // Decided now, before any wait. A device not in presence right now gets the room's channel
  const viaInbox = (to) => typeof to === 'string' && to !== id && INBOX_ID.test(to) && Object.hasOwn(s.peers, to) && s.peers[to].inbox === 1;
  const sendTo = (to, event, payload) => (left ? Promise.resolve(false) : viaInbox(to) ? post(to, event, payload) : send(event, payload));
  // every handler this room adds to its own channel does nothing once the room is left. The inbox's events are
  // heard on the inbox too, by the same handler, so every check is shared (#168); nothing else is heard there
  const listen = ch.on.bind(ch), listenBox = box && box.on.bind(box);
  ch.on = (type, filter, h) => {
    const g = (...a) => { if (!left) h(...a); };
    if (box && type === 'broadcast' && INBOX_EVENTS.has(filter?.event)) listenBox(type, filter, g);
    return listen(type, filter, g);
  };
  const whileIn = (f) => (...a) => (left ? undefined : f(...a));
  // every timer this room starts goes through here: once left, none starts, even from a handler
  // whose listener called leave() part way through (blind review of #209)
  const later = (f, ms) => (left ? null : setTimeout(f, ms));
  const gone = (e) => console.warn('heap: a room that was left reported an error', e);
  const earlyLayouts = new Map();   // device id -> the latest layout it sent while it wasn't this device's time keeper (#61)
  const earlySigs = new Map();      // id not yet in the room -> { list: setup it sent, bytes, timer } (S1.6)
  const away = new Set();           // linked ids not in the room whose relay frames were passed on marked away
  // Try again (since): the connection before this one may have marked devices away and gone before
  // they came back, and peers.js keeps a hold until onReturn (#124). So a retried connection treats
  // every linked device as away until its own presence first lists it. `seen`: ids it lists now.
  // A spare onReturn is harmless: peers.js does nothing for a device it holds nothing for
  const seen = since == null ? null : new Set();
  // clock pacing (#169), on performance.now(): settle pings still to send, join-burst pings still to send, when
  // the last ping went, when join mode opened (null while closed), when it closed while joining, this device's
  // latest push, and the wall() time samples were last cleared: replies to older pings are dropped
  let settleLeft = 0, burstLeft = 0, lastPing = -Infinity, openedAt = null, closedAt = -Infinity, pushedAt = -Infinity, clearedAt = -Infinity;

  function electLeader() {
    const all = Object.entries(s.peers).sort(([a, p], [b, q]) => (p.joinedAt - q.joinedAt) || (a < b ? -1 : 1));
    const prev = s.leader;
    s.leader = all.length ? all[0][0] : id;
    if (s.leader === id) { s.offset = 0; s.rtt = 0; }
    if (prev !== s.leader) {
      s.samples = [];
      // settle with the new time keeper (#169). Settling pings every tick with fresh samples, so a join burst
      // still under way is over: after settling, joining goes back to every PING_JOIN (Qodo on #169)
      if (s.leader !== id) { settleLeft = SETTLE_PINGS; burstLeft = 0; }
      // someone else keeps time: a list this device made while it thought it was alone doesn't count. The list
      // from the host before is kept until the new one's comes, so members aren't sent to the waiting screen. Ask for it
      if (s.leader !== id && prev === id) s.admits = { open: false, ids: [], names: [], no: [] };
      if (s.leader !== id) askAdmits(ASK_TRIES); else stopAskingAdmits();
      emit('leader', s.leader);
      if (left) return;   // a listener left: the rest of this handler doesn't run (blind review of #209)
      stopAsking();   // an ask to the old time keeper is over
      // a layout the new time keeper sent before this device heard it took over (#61). It is
      // checked again against who is here now, and used only if it still passes
      const early = earlyLayouts.get(s.leader);
      earlyLayouts.clear();
      if (s.leader === id) sendLayout();
      else if (early && isValidJoins(early, [...Object.keys(s.peers), id])) { s.joins = early; emit('layout'); }
      // Nothing usable was kept: a late layout from the old time keeper may have replaced it
      // (Qodo on #95). Ask the new time keeper to send its layout again. On a first election
      // there's no need: the time keeper sends its layout when it hears this device arrive
      else if (prev !== null) ask(s.leader, ASK_TRIES);
    }
  }
  // The room server can drop the ask or its answer (Qodo on #95), so the ask is sent again until
  // the time keeper's layout arrives, the time keeper changes or this device leaves. It gives up
  // after ASK_TRIES: the time keeper still sends its layout on its next presence update or join
  let askTimer = null, admitsTimer = null;
  // the same for the list of who's let in: asked again until it comes, the time keeper changes or the tries run out
  function stopAskingAdmits() { clearTimeout(admitsTimer); admitsTimer = null; }
  function askAdmits(tries) {
    stopAskingAdmits();
    sendTo(s.leader, 'admitsask', { from: id, to: s.leader });
    const to = s.leader;
    if (tries > 1) admitsTimer = later(() => { admitsTimer = null; if (s.leader === to) askAdmits(tries - 1); },
      Math.max(LAYOUT_GAP, ASK_EVERY * (0.75 + Math.random() / 2)));   // not a secret: Math.random is fine (Rule 2)
  }
  function stopAsking() { clearTimeout(askTimer); askTimer = null; }
  function ask(to, tries) {
    stopAsking();
    sendTo(to, 'layoutask', { from: id, to });
    if (tries > 1) askTimer = later(() => { askTimer = null; if (s.leader === to) ask(to, tries - 1); },
      Math.max(LAYOUT_GAP, ASK_EVERY * (0.75 + Math.random() / 2)));   // not a secret: Math.random is fine (Rule 2)
  }

  ch.on('presence', { event: 'sync' }, () => {
    const st = ch.presenceState();
    s.peers = {};
    for (const [key, metas] of Object.entries(st)) {
      const m = metas[metas.length - 1];
      if (!validPeerMeta(m)) continue;                        // a device that describes itself badly isn't counted
      s.peers[key] = { name: cleanName(m.name) || 'Someone', w: m.w, h: m.h, joinedAt: m.joinedAt, ...(m.inbox === 1 && { inbox: 1 }) };   // others' names cleaned like mine
    }
    // forget joins to devices that have left, so layouts never mention absent devices
    s.joins = s.joins.filter((j) => s.peers[j.a] && s.peers[j.b]);
    for (const k of earlyLayouts.keys()) if (!s.peers[k]) earlyLayouts.delete(k);   // nothing kept from devices that have left
    electLeader();
    if (left) return;   // a 'leader' listener left
    if (s.leader === id) { sendLayout(); sendAdmits(); }
    emit('peers', s.peers);
    if (left) return;   // a 'peers' listener left: no held setup or returning device is passed on
    // setup held from a device that has now arrived is passed on, in the order it came (S1.6)
    for (const [from, held] of earlySigs) {
      if (!inRoom(s.peers, from) || from === id) continue;
      clearTimeout(held.timer); earlySigs.delete(from);
      for (const data of held.list) { if (left) return; onSignal(from, data); }   // an onSignal may leave
    }
    if (seen) {   // only ids presence lists now, so it never outgrows the room
      for (const from of seen) if (!inRoom(s.peers, from)) seen.delete(from);
      for (const from of Object.keys(s.peers)) if (from !== id && !seen.has(from)) { seen.add(from); if (linked(from)) away.add(from); }
    }
    // a linked device whose relay frames were marked away is back: peers.js may use them now
    for (const from of away) { if (left) return; if (inRoom(s.peers, from)) { away.delete(from); onReturn(from); } }   // an onReturn may leave
  });

  // --- clock sync: NTP-style ping/pong with the time keeper ---
  ch.on('broadcast', { event: 'ping' }, ({ payload }) => {
    if (validPing(payload) && s.leader === id && payload.to === id) sendTo(payload.from, 'pong', { to: payload.from, t0: payload.t0, t1: s.now() });
  });
  ch.on('broadcast', { event: 'pong' }, ({ payload }) => {
    if (!validPong(payload) || payload.to !== id) return;
    if (payload.t0 < clearedAt) return;   // a reply to a ping from before a join burst cleared the samples (#169)
    const t2 = wall(), rtt = t2 - payload.t0;
    s.samples.push({ rtt, off: payload.t1 - (payload.t0 + t2) / 2 });
    if (s.samples.length > SAMPLE_MAX) s.samples.shift();
    // trust the quickest round trips: the less time on the wire, the less room for error
    const best = [...s.samples].sort((a, b) => a.rtt - b.rtt).slice(0, 5);
    const offs = best.map((x) => x.off).sort((a, b) => a - b);
    s.offset = offs[offs.length >> 1];
    s.rtt = best[0].rtt;
    emit('clock');
  });
  // joining: join mode open (for at most JOIN_MAX after it opened or the latest push), or within
  // JOIN_LINGER of closing it or of a push, the latest of these winning
  const isJoining = (now) => (openedAt !== null && now < Math.max(openedAt, pushedAt) + JOIN_MAX) ||
    now < closedAt + JOIN_LINGER || now < pushedAt + JOIN_LINGER;
  // Called just before joining may start (join mode opens or this device pushes). From calm, the clock may be well
  // off (a phone's page timer can stop while it sleeps), so the samples are cleared and the next JOIN_BURST pings go
  // every tick: the first fresh reply decides the offset. Until it comes, offset keeps its last value. Settling
  // already pings every tick with fresh samples, so then nothing changes
  function startJoining(now) {
    if (isJoining(now) || settleLeft > 0) return;
    s.samples = []; clearedAt = wall(); burstLeft = JOIN_BURST;
  }
  s.joining = (on) => {
    const now = performance.now();
    if (on === (openedAt !== null)) return;   // the same value again changes nothing
    if (on) { startJoining(now); openedAt = now; return; }
    if (isJoining(now)) closedAt = now;   // a join screen JOIN_MAX already made calm closes calm
    openedAt = null;
  };
  // Half a tick of slack, so a timer that fires a little early still sends on the tick it was meant for
  const pingTimer = setInterval(() => {
    if (left || s.status !== 'live' || !s.leader || s.leader === id) return;
    const now = performance.now(), joining = isJoining(now);
    const pace = settleLeft > 0 || (burstLeft > 0 && joining) ? PING_TICK : joining ? PING_JOIN : PING_CALM;
    if (now - lastPing < pace - PING_TICK / 2) return;
    lastPing = now;
    if (settleLeft > 0) settleLeft--; else if (burstLeft > 0) burstLeft--;   // counted only once sent
    sendTo(s.leader, 'ping', { from: id, to: s.leader, t0: wall() });
  }, PING_TICK);

  // --- orb pushes and joins (decided by the time keeper) ---
  // The time keeper collects a burst of pushes and solves them together once nobody
  // has pushed for a moment.
  // Pushes come from the network, so they're checked and capped: a device must be in the
  // room, the push must fit its screen and be recent, each device keeps at most 2 pending
  // pushes, a batch holds at most 8 (the pairing search grows fast), and a batch is solved
  // no later than 2.5 s after it starts even if pushes keep arriving.
  const EDGES = { L: 1, R: 1, T: 1, B: 1 }, MAX_BATCH = 8, PER_DEV = 2, DEADLINE = 2500;
  // A device that pushed gives up on that push by itself if no result names it, because the
  // time keeper can drop a push without a reply. Each push waits on its own, keyed by its time. In a busy room the time keeper can decide up to
  // WINDOW + DEADLINE after the first push of a burst, so the wait outlasts that, plus a
  // margin for the network (#68).
  const NET_MARGIN = 1000, NO_MATCH_AFTER = WINDOW + DEADLINE + NET_MARGIN;
  let pushes = [], burstTimer = null, burstStart = 0;
  const waits = new Map();   // the time of each of this device's pushes -> its no-match timer
  let latest = null;          // the time of this device's latest push
  function validPush(p) {
    const peer = p && s.peers[p.dev];
    if (!peer || !EDGES[p.edge] || !Number.isFinite(p.along) || !Number.isFinite(p.t)) return false;
    const len = p.edge === 'L' || p.edge === 'R' ? peer.h : peer.w;
    return p.along >= 0 && p.along <= len && Math.abs(p.t - s.now()) < 10000;
  }
  function onPush(p) {
    if (s.leader !== id || !validPush(p)) return;
    const mine = pushes.filter((q) => q.dev === p.dev);
    if (mine.length >= PER_DEV) pushes.splice(pushes.indexOf(mine[0]), 1); // keep the newest
    if (pushes.length >= MAX_BATCH) return;
    pushes.push({ dev: p.dev, edge: p.edge, along: p.along, t: p.t });
    if (!burstStart) burstStart = performance.now();
    clearTimeout(burstTimer);
    const wait = Math.min(900, Math.max(0, DEADLINE - (performance.now() - burstStart)));
    burstTimer = later(resolve, wait);
  }
  function resolve() {
    if (left) return;   // leave() clears the timer too (#204)
    burstStart = 0;
    const batch = pushes; pushes = [];
    const sizes = Object.fromEntries(Object.entries(s.peers).map(([k, p]) => [k, { w: p.w, h: p.h }]));
    const { joins, retry, unmatched } = matchPushes(batch, WINDOW, { sizes, joins: s.joins });
    if (joins.length) {
      s.joins = addJoins(s.joins, joins.map(({ tA, tB, ...j }) => j), sizes);   // layouts don't carry push times
      sendLayout();
      joins.forEach((j) => announce('joined', { ...j, from: id }));
    }
    if (retry.length) announce('retry', { devs: retry, pushes: batch.map((p) => ({ dev: p.dev, t: p.t })), from: id });
    // a lone push keeps waiting until its 2 s window is over, in case the other kid is slow
    const cutoff = s.now() - WINDOW;
    for (const p of unmatched) {
      if (p.t > cutoff) pushes.push(p);
      else announce('nomatch', { dev: p.dev, t: p.t, from: id });
    }
    if (pushes.length) { burstStart = performance.now(); burstTimer = later(resolve, 400); }
  }
  // Join results go to the whole room. Broadcasts don't come back to the sender, so the
  // time keeper also hands its own results to this page.
  function announce(ev, p) { send(ev, p); result(ev, p); }
  // Only a result that names one of this device's pushes stops that push's wait: another
  // pair's join, or the answer to an earlier push, doesn't. The page is told whether the
  // result answers this device's latest push
  function result(ev, p) {
    const answered = ev === 'joined' ? [p.a === id && p.tA, p.b === id && p.tB]
      : ev === 'retry' ? p.pushes.filter((q) => q.dev === id).map((q) => q.t) : [p.dev === id && p.t];
    for (const t of answered) if (waits.has(t)) { clearTimeout(waits.get(t)); waits.delete(t); }
    emit(ev, { ...p, latest: latest !== null && answered.includes(latest) });
  }
  function sendLayout() {
    if (s.leader !== id) return;
    send('layout', { from: id, joins: s.joins });
    emit('layout');
  }
  ch.on('broadcast', { event: 'push' }, ({ payload }) => onPush(payload));
  ch.on('broadcast', { event: 'layout' }, ({ payload }) => {
    // only the current leader's layout counts, and only if it is well-formed
    if (s.leader === id || !isValidJoins(payload?.joins, [...Object.keys(s.peers), id])) return;
    if (payload.from === s.leader) { s.joins = payload.joins; earlyLayouts.clear(); stopAsking(); emit('layout'); return; }
    // From another device in the room, it isn't used. It is kept, one per device, in case this
    // device hasn't yet heard that the sender took over (#61): electLeader uses it if so. A layout
    // from the current time keeper replaces them all, and any change of time keeper clears them
    if (typeof payload.from === 'string' && Object.hasOwn(s.peers, payload.from) && payload.from !== id) earlyLayouts.set(payload.from, payload.joins);
  });
  // The time keeper answers asks for its layout by sending it to the whole room, at most once
  // every LAYOUT_GAP, so asks can't make it flood the room. An ask that comes while an answer is
  // waiting is covered by that answer, which goes out after it
  let answeredAt = -Infinity, answerTimer = null;
  ch.on('broadcast', { event: 'layoutask' }, ({ payload }) => {
    if (!validLayoutAsk(payload) || s.leader !== id || payload.to !== id || !Object.hasOwn(s.peers, payload.from) || answerTimer) return;
    answerTimer = later(() => { answerTimer = null; answeredAt = performance.now(); sendLayout(); },
      Math.max(0, answeredAt + LAYOUT_GAP - performance.now()));
  });
  // join results count only from the current time keeper, as layouts do. This stops honest
  // mistakes and stale time keepers, not forgery: anyone can write `from` until #24
  const fromLeader = (payload) => s.leader !== id && payload?.from === s.leader;
  ch.on('broadcast', { event: 'joined' }, ({ payload }) => { if (fromLeader(payload) && isValidJoins([payload], [...Object.keys(s.peers), id]) && validJoined(payload)) result('joined', payload); });
  ch.on('broadcast', { event: 'retry' }, ({ payload }) => { if (fromLeader(payload) && validRetry(payload)) result('retry', payload); });
  ch.on('broadcast', { event: 'nomatch' }, ({ payload }) => { if (fromLeader(payload) && validNoMatch(payload)) result('nomatch', payload); });

  // undo a join (4.4): either of the two screens can ask; the time keeper takes the pair apart for everyone
  ch.on('broadcast', { event: 'unjoin' }, ({ payload }) => {
    if (s.leader !== id || !payload || typeof payload.a !== 'string' || typeof payload.b !== 'string') return;
    if (payload.from !== payload.a && payload.from !== payload.b) return;
    if (!Object.hasOwn(s.peers, payload.from)) return;
    s.joins = removeJoin(s.joins, payload.a, payload.b); sendLayout();
  });
  s.unjoin = (other) => {
    const p = { a: id, b: other, from: id };
    if (s.leader === id) { s.joins = removeJoin(s.joins, id, other); sendLayout(); }
    else send('unjoin', p);
  };
  // who is in (1.6, 1.7): only the time keeper's list counts; it's sent again whenever the room changes,
  // so a device that just arrived, or a new time keeper's room, hears it
  const strs = (a, n) => Array.isArray(a) && a.length <= n && a.every((x) => typeof x === 'string' && x.length <= 80);
  const validAdmits = (a) => !!a && typeof a.open === 'boolean' && strs(a.ids, 200) && strs(a.names, 200) && strs(a.no, 200) &&
    (a.ended === undefined || (Number.isFinite(a.ended) && a.ended > 0));   // the host ended the heap: when it closes (2D.11)
  function sendAdmits() { if (s.leader === id) send('admits', { from: id, ...s.admits }); }
  ch.on('broadcast', { event: 'admits' }, ({ payload }) => {
    if (payload?.from === s.leader && payload.from !== id && validAdmits(payload)) {
      stopAskingAdmits();
      s.admits = { open: payload.open, ids: payload.ids, names: payload.names, no: payload.no, ...(payload.ended ? { ended: payload.ended } : {}) }; emit('admits', s.admits);
    }
  });
  let admitsAnsweredAt = 0;
  ch.on('broadcast', { event: 'admitsask' }, ({ payload }) => {
    if (s.leader !== id || payload?.to !== id || !Object.hasOwn(s.peers, payload.from) || performance.now() - admitsAnsweredAt < 300) return;
    admitsAnsweredAt = performance.now(); sendAdmits();
  });
  s.setAdmits = (a) => { if (s.leader !== id || !validAdmits(a)) return; s.admits = a; sendAdmits(); emit('admits', a); };
  // moving a screen (4.7, 4.8, 4.11): asked of one screen, done by the time keeper only with that screen's yes.
  // by: who asked (the host, or one of the two screens); from: who said yes (one of the two screens)
  const okSides = (j) => isValidJoins([j], [...Object.keys(s.peers), id]);
  const sizesNow = () => Object.fromEntries(Object.entries(s.peers).map(([k, p]) => [k, { w: p.w, h: p.h }]));
  ch.on('broadcast', { event: 'joinok' }, ({ payload }) => { if (Object.hasOwn(s.peers, payload?.from)) applyMove(payload); });
  // the joins a move replaced, by the screen that moved, so its Undo can put them back (Qodo on #164)
  const lastMoves = new Map();
  function applyMove(payload) {
    const j = payload?.j;
    if (s.leader !== id || !j || !okSides(j)) return;
    if (payload.from !== j.a && payload.from !== j.b) return;
    if (payload.by !== s.leader && payload.by !== j.a && payload.by !== j.b) return;
    const before = s.joins.filter((x) => [x.a, x.b].some((k) => k === j.a || k === j.b));   // both screens' joins: either can lose one
    s.joins = addJoins(s.joins, [j], sizesNow()); sendLayout();
    lastMoves.set(j.a, { j, before, after: JSON.stringify(s.joins) });
    announce('moved', { j, by: payload.by, from: id });
  }
  ch.on('broadcast', { event: 'moveask' }, ({ payload }) => { if (payload?.to === id && Object.hasOwn(s.peers, payload.by) && payload.j && okSides(payload.j)) emit('moveask', payload); });
  ch.on('broadcast', { event: 'moveno' }, ({ payload }) => { if (payload?.to === id && Object.hasOwn(s.peers, payload.from)) emit('moveno', payload); });
  ch.on('broadcast', { event: 'moved' }, ({ payload }) => { if (payload?.from === s.leader && payload.j && okSides(payload.j)) emit('moved', payload); });
  // your own other device (4.9): it says hello with the token from the screen that showed the QR
  ch.on('broadcast', { event: 'pair' }, ({ payload }) => { if (payload?.to === id && Object.hasOwn(s.peers, payload.from) && typeof payload.token === 'string' && payload.token.length <= 64) emit('pair', payload); });
  s.pairHello = (token, to) => sendTo(to, 'pair', { from: id, token, to });
  // Undo after a move (4.12): the moved screen goes back to the joins it had before
  function undoMove(a) {
    if (s.leader !== id) return;
    const m = lastMoves.get(a); lastMoves.delete(a);
    // something moved since: Undo would undo that too, so it does nothing. Either way the screen is told (Qodo on #164)
    const ok = !!m && JSON.stringify(s.joins) === m.after;
    if (ok) {
      const here = [...Object.keys(s.peers), id], back = m.before.filter((x) => isValidJoins([x], here));
      s.joins = addJoins(removeJoin(s.joins, m.j.a, m.j.b), back, sizesNow()); sendLayout();
    }
    announce('unmoved', { a, ok, from: id });
  }
  ch.on('broadcast', { event: 'unmoved' }, ({ payload }) => { if (payload?.from === s.leader && typeof payload.a === 'string' && typeof payload.ok === 'boolean') emit('unmoved', payload); });
  ch.on('broadcast', { event: 'unmove' }, ({ payload }) => { if (Object.hasOwn(s.peers, payload?.from)) undoMove(payload.from); });
  s.unmove = () => { if (s.leader === id) undoMove(id); else send('unmove', { from: id }); };
  s.askMove = (j, to) => sendTo(to, 'moveask', { by: id, to, j });
  s.answerMove = (ask, yes) => {
    if (!yes) return sendTo(ask.by, 'moveno', { from: id, to: ask.by, j: ask.j });
    const p = { from: id, by: ask.by, j: ask.j };
    if (s.leader === id) applyMove(p); else send('joinok', p);
  };
  s.push = (edge, along) => {
    const p = { dev: id, edge, along, t: s.now() };
    latest = p.t;
    const now = performance.now();
    startJoining(now); pushedAt = now;   // a push keeps the clock quick for JOIN_LINGER, join mode or not (#169)
    clearTimeout(waits.get(p.t));   // two pushes in the same millisecond share one wait
    waits.set(p.t, later(() => { waits.delete(p.t); emit('nomatch', { dev: id, t: p.t, timedOut: true, latest: p.t === latest }); }, NO_MATCH_AFTER));
    emit('pushed', p);
    if (left) return;   // a 'pushed' listener left: nothing is sent or started
    send('push', p);
    onPush(p);
  };
  // as in the subscribe callback: a track that fails while still in the room is left as before; after a leave it's only logged
  s.resize = (w, h) => { if (s.status === 'live') { cur = { w, h }; Promise.resolve(ch.track(meta())).catch((e) => { if (!left) throw e; gone(e); }); } };
  if (onSignal) ch.on('broadcast', { event: 'sig' }, ({ payload }) => {
    if (!validSignal(payload) || payload.to !== id || payload.from === id) return;
    if (inRoom(s.peers, payload.from)) { onSignal(payload.from, payload.data); return; }
    // A relay frame from a device this one already shares a key with, while presence doesn't
    // list it (a phone's socket rejoins mid-transfer, or it has left). It is passed on marked
    // away (see joinRoom above); setup from an absent device waits in the early hold below
    if (payload.data.r && linked(payload.from)) { away.add(payload.from); onSignal(payload.from, payload.data, true); return; }
    hold(payload.from, payload.data, utf8.encode(JSON.stringify(payload.data)).length);   // bytes, not UTF-16 code units
  });
  // Holds setup from an absent `from` until presence lists it, for at most EARLY_SIG_TTL. A
  // message that doesn't fit is dropped and takes no slot
  function hold(from, data, size) {
    let held = earlySigs.get(from);
    if (held ? held.list.length >= EARLY_SIG_HOLD || held.bytes + size > EARLY_SIG_BYTES : size > EARLY_SIG_BYTES) return;
    if (!held) {
      if (earlySigs.size >= EARLY_SIG_SENDERS) return;
      held = { list: [], bytes: 0, timer: later(() => earlySigs.delete(from), EARLY_SIG_TTL) };
      earlySigs.set(from, held);
    }
    held.list.push(data); held.bytes += size;
  }
  // A message to one device's inbox: a POST to Supabase's broadcast endpoint, with the body and headers supabase-js
  // uses when a channel isn't joined. 202 means accepted. Each recipient has its own queue (INBOX_QUEUE above).
  // A batch that fails or times out resolves false and is logged once; it isn't sent again here: what matters is
  // already retried (key replies, OFFER_RESEND, repeated asks and pings, piece re-asks)
  const outboxes = new Map();   // recipient id -> { list: messages waiting, batch: the POST in flight, ctl: its abort }
  function post(to, event, payload) {
    let q = outboxes.get(to);
    if (!q) outboxes.set(to, q = { list: [], batch: null, ctl: null });
    if (q.list.length >= INBOX_QUEUE) return Promise.resolve(false);
    const msg = { topic: inboxName(room, to), event, payload, private: false };
    const size = utf8.encode(JSON.stringify(msg)).length;
    if (BODY_BYTES + size > INBOX_BATCH_BYTES) { console.warn(`heap: a ${event} message to ${to}'s inbox is too big to send (${size} bytes)`); return Promise.resolve(false); }
    return new Promise((done) => {
      q.list.push({ msg, size, done });
      // started a moment later, so messages sent together go in one POST
      if (!q.batch && q.list.length === 1) queueMicrotask(() => flush(to, q));
    });
  }
  function flush(to, q) {
    if (left || q.batch || !q.list.length) { if (!q.batch && !q.list.length && outboxes.get(to) === q) outboxes.delete(to); return; }
    const batch = q.batch = [];
    // the body's bytes: {"messages":[…]} and a comma between messages. Each message fits alone (post)
    let bytes = BODY_BYTES;
    while (q.list.length && batch.length < INBOX_BATCH && bytes + (batch.length ? 1 : 0) + q.list[0].size <= INBOX_BATCH_BYTES) {
      const m = q.list.shift(); bytes += (batch.length ? 1 : 0) + m.size; batch.push(m);
    }
    const ctl = q.ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), INBOX_SEND_TIMEOUT);
    const body = JSON.stringify({ messages: batch.map((m) => m.msg) });
    Promise.resolve()
      .then(() => fetch(BROADCAST_URL, { method: 'POST', headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' }, body, signal: ctl.signal }))
      .then((r) => { try { r.body?.cancel?.()?.catch?.(() => {}); } catch {} return r.status === 202; }, () => false)
      .then((ok) => {
        clearTimeout(timer);
        if (q.batch !== batch) return;   // leave() already settled it
        q.batch = null; q.ctl = null;
        if (!ok && !left) console.warn(`heap: ${batch.length} message(s) to ${to}'s inbox weren't sent`);
        for (const m of batch) m.done(ok && !left);
        flush(to, q);
      });
  }
  // a promise of true (accepted) or false (dropped or failed). peers.js doesn't wait on it (#168)
  s.signal = (to, data) => sendTo(to, 'sig', { from: id, to, data });
  // every call that changes the room or sends on its channel does nothing once it is left (#204)
  // (s.signal itself resolves false once the room is left: see sendTo)
  for (const k of ['push', 'resize', 'unjoin', 'setAdmits', 'pairHello', 'unmove', 'askMove', 'answerMove', 'joining']) s[k] = whileIn(s[k]);
  s.on = (f) => s.listeners.add(f);   // still adds after leaving, but nothing is emitted then
  // Safe to call twice: only the first call does anything. It always returns normally (#204)
  s.leave = () => {
    if (left) return;
    left = true;
    clearInterval(pingTimer); clearTimeout(answerTimer); clearTimeout(burstTimer); stopAsking(); stopAskingAdmits(); waits.forEach(clearTimeout); waits.clear();
    earlySigs.forEach((h) => clearTimeout(h.timer)); earlySigs.clear(); away.clear();
    // nothing is posted after this: the POST in flight to each inbox is aborted, and it and every message waiting resolve false
    for (const q of outboxes.values()) { q.ctl?.abort(); for (const m of [...(q.batch || []), ...q.list]) m.done(false); q.batch = null; q.list = []; }
    outboxes.clear();
    for (const c of box ? [ch, box] : [ch]) { try { Promise.resolve(client.removeChannel(c)).catch(gone); } catch (e) { gone(e); } }
  };

  // The inbox's status changes only what presence says: when it becomes subscribed, fails or recovers, this
  // device tracks again with its current name, size and join time. It never changes s.status and emits nothing
  box?.subscribe((st) => {
    if (left) return;
    const up = st === 'SUBSCRIBED';
    if (up === boxUp || (!up && st !== 'CHANNEL_ERROR' && st !== 'TIMED_OUT' && st !== 'CLOSED')) return;
    boxUp = up;
    if (s.status === 'live') Promise.resolve(ch.track(meta())).catch((e) => { if (!left) console.warn('heap: couldn’t say whether this device’s inbox is up', e); else gone(e); });
  });
  ch.subscribe(async (st) => {
    if (left) return;   // a late status from a left room changes nothing (#204)
    if (st === 'SUBSCRIBED') {
      s.status = 'live';
      // a track that fails while still in the room is left as it was before #204; after a leave it's only logged
      try { await ch.track(meta()); } catch (e) { if (!left) throw e; gone(e); return; }
      if (left) return;   // left while track was under way
    } else if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT' || st === 'CLOSED') s.status = st.toLowerCase();
    emit('status', s.status);
  });
  return s;
}
