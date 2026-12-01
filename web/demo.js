// Demo mode (#210): a pretend second screen, "Sam's phone", on this page. It joins, sends a photo across and takes
// one back. Only the network is faked: keys, sealing and check words are seal.js, the checks are check.js and the
// details come out with strip.js, exactly as between two real devices. Nothing here opens a connection: no room
// server client, no socket and no WebRTC. Both ends live in this page and pass sealed boxes to each other.
import { makeKeyPair, deriveKey, seal, open, checkWords } from './seal.js';
import { LIMITS, validPrint, validMove, validMoves, validChunk, validPidMsg, validNeed, thumbFits, sha256Hex, refused, pieceCount } from './check.js';
import { stripJpeg, isJpeg } from './strip.js';

export const BANNER = 'Demo: a pretend second screen on this device. Nothing is sent.';
export const SAM = { name: 'Sam', w: 390, h: 844 };   // a phone's screen, in CSS px
export const DEMO_ROOM = 'DEMO';
export const PHOTOS = { mine: ['pizza.jpg', 'poke.jpg'], sam: ['ramen.jpg', 'rice.jpg'] };   // web/img/demo, see its LICENSE.md
// when each part of the demo starts, in ms after it opens: Sam's phone arrives, joins and slides its first photo over
export const STEPS = { live: 60, mine: 300, arrives: 1400, joins: 3000, sends: 4600, slide: 1100, hint: 2600, ending: 3500 };
export const isDemo = (search) => new URLSearchParams(search).has('demo');

const CHUNK = 24 * 1024;     // the relay's piece size (peers.js), one of LIMITS.chunkSizes
const KEY_WAIT = 10000;      // ms a message waits for the other end's key before it is dropped (as peers.js SEND_TIMEOUT)
const NEED_AFTER = 800;      // ms without a piece before the missing ones are asked for again
const NEED_TRIES = 5;        // then the transfer gives up and says so
const CARRIED = 4000;        // boxes the wire remembers, for the tests that look at what it carried
export const HOLD = 400;     // messages held for one peer while its key is on the way (as peers.js HOLD)
const HEADER_MAX = 4096;     // the biggest frame header read (as peers.js)
const HOLDERS = 50;          // holders kept per photo (validPrint accepts at most this many)

// ---------- the made-up details ----------
// The bundled photos have no details, so to make the details-removal step real the demo puts a small EXIF block on
// first: camera "Demo camera" and location 0, 0 (clearly not a real place). The real stripJpeg then takes it off.
export function addDemoExif(jpeg) {
  const ascii = (s) => [...s].map((c) => c.charCodeAt(0));
  const u16 = (v) => [v >> 8, v & 255], u32 = (v) => [v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255];
  const entry = (tag, type, count, value) => [...u16(tag), ...u16(type), ...u32(count), ...value];
  const make = ascii('Demo camera\0');                         // 12 bytes, stored after IFD0
  const ifd0 = 8, makeAt = ifd0 + 2 + 2 * 12 + 4, gpsAt = makeAt + make.length;
  const latAt = gpsAt + 2 + 4 * 12 + 4, lonAt = latAt + 24, end = lonAt + 24;
  const zero = [...u32(0), ...u32(1), ...u32(0), ...u32(1), ...u32(0), ...u32(1)];   // 0/1 degrees, minutes, seconds
  const tiff = [0x4d, 0x4d, 0, 42, ...u32(ifd0),
    ...u16(2), ...entry(0x010f, 2, make.length, u32(makeAt)), ...entry(0x8825, 4, 1, u32(gpsAt)), ...u32(0), ...make,
    ...u16(4), ...entry(1, 2, 2, [78, 0, 0, 0]), ...entry(2, 5, 3, u32(latAt)), ...entry(3, 2, 2, [69, 0, 0, 0]), ...entry(4, 5, 3, u32(lonAt)), ...u32(0),
    ...zero, ...zero];
  if (tiff.length !== end) throw new Error('demo EXIF block is the wrong size');
  const seg = Uint8Array.from([0xff, 0xe1, ...u16(2 + 6 + tiff.length), ...ascii('Exif\0\0'), ...tiff]);
  // after JFIF if there is one, where a camera puts it
  const at = jpeg[2] === 0xff && jpeg[3] === 0xe0 ? 4 + ((jpeg[4] << 8) | jpeg[5]) : 2;
  const out = new Uint8Array(jpeg.length + seg.length);
  out.set(jpeg.subarray(0, at)); out.set(seg, at); out.set(jpeg.subarray(at), at + seg.length);
  return out;
}

// ---------- the pretend wire ----------
// Two ends that pass frames to each other inside this page. Each end has the same face as createPeers in peers.js
// (send, sendFile, on, onReady, connect, linked, path, words), so the page uses one in place of the real links.
// Public keys and their secrets for the check words go across in the clear, as they do through the room server.
// Everything else is a frame ([4-byte header length][JSON header][bytes]) sealed with seal.js for the other end
// and opened with open() there: a box that doesn't open is thrown away, as a real device would.
export function createDemoWire({ table }) {
  const ends = new Map();
  // broken: boxes, either way, that didn't open, as pieces of a file and other messages. Counted for the whole
  // wire, so whichever end a changed box was for, the transfer it held up can say so. Which kind a box was is the
  // pretend wire's own note, made when it was sealed: the box itself still can't be read
  const wire = { tamper: null, carried: [], broken: { pieces: 0, messages: 0 }, end: (id) => { const e = makeEnd(id); ends.set(id, e); return e; } };
  function carry(from, to, kind, data, piece = false) {
    const e = ends.get(to); if (!e) return;
    if (kind === 'box' && wire.tamper) data = wire.tamper(data, from, to) || data;
    wire.carried.push({ from, to, kind, data }); if (wire.carried.length > CARRIED) wire.carried.shift();
    setTimeout(() => e.arrive(from, kind, data, piece), 0);
  }
  function makeEnd(myId) {
    const handlers = new Set(), ready = new Set();
    const mine = makeKeyPair();   // a fresh key pair, made now and never stored: the private half can't even be exported
    const nonce = crypto.getRandomValues(new Uint8Array(16));
    const links = {};   // peer -> { key, theirPub, theirNonce, outbox, rx, sentKey }
    const sealed = new Map(), opened = new Map();   // fid -> pieces sealed here, pieces opened here
    const bump = (map, k) => map.set(k, (map.get(k) || 0) + 1);
    function link(peer) {
      // tx: frames to this peer are sealed and put on the wire one after another, so they arrive in the order sent
      const L = links[peer] || (links[peer] = { key: null, outbox: [], rx: Promise.resolve(), tx: Promise.resolve(), sentKey: false });
      if (!L.sentKey) { L.sentKey = true; mine.then(({ pub }) => carry(myId, peer, 'key', { pub, nonce })); }
      return L;
    }
    function frame(head, bytes = new Uint8Array(0)) {
      const h = new TextEncoder().encode(JSON.stringify(head)), buf = new Uint8Array(4 + h.length + bytes.length);
      new DataView(buf.buffer).setUint32(0, h.length); buf.set(h, 4); buf.set(bytes, 4 + h.length);
      return buf;
    }
    // one at a time per peer, in the order they came, as peers.js does with relay frames
    function arrive(from, kind, data, piece = false) {
      const L = link(from);
      L.rx = L.rx.then(async () => {
        if (kind === 'key') {
          if (L.key) return;   // the first key counts, later ones are ignored
          const { kp } = await mine;
          L.key = await deriveKey(kp, data.pub, { table, a: myId, b: from });
          L.theirPub = data.pub; L.theirNonce = data.nonce;
          for (const o of L.outbox.splice(0)) o.go();
          ready.forEach((f) => f(from));
          return;
        }
        if (!L.key) return;
        let u8;
        try { u8 = await open(L.key, data, from, myId); } catch { wire.broken[piece ? 'pieces' : 'messages']++; return; }   // changed on the way: thrown away
        const n = new DataView(u8.buffer, u8.byteOffset).getUint32(0);
        if (n > HEADER_MAX || 4 + n > u8.length) return;
        let head; try { head = JSON.parse(new TextDecoder().decode(u8.subarray(4, 4 + n))); } catch { return; }
        if (!head || typeof head !== 'object') return;
        if (head.t === 'chunk' && typeof head.fid === 'string') bump(opened, head.fid);
        handlers.forEach((f) => f(from, head, u8.subarray(4 + n)));
      }).catch((e) => console.warn('demo: bad frame', e));
    }
    // Resolves true once sealed and on the wire, false if it was dropped: the other end's key never came, or HOLD
    // messages were already waiting for it. Sealing is chained per peer, so a small frame never overtakes a big one
    function sendFrame(peer, buf, piece = false) {
      const L = link(peer);
      const go = () => { const sent = L.tx.then(async () => { carry(myId, peer, 'box', await seal(L.key, buf, myId, peer), piece); return true; }); L.tx = sent.catch(() => {}); return sent; };
      if (L.key) return go();
      if (L.outbox.length >= HOLD) return Promise.resolve(false);
      return new Promise((resolve) => {
        const o = { go: () => { clearTimeout(t); go().then(resolve, () => resolve(false)); } };
        const t = setTimeout(() => { const i = L.outbox.indexOf(o); if (i >= 0) L.outbox.splice(i, 1); resolve(false); }, KEY_WAIT);
        t.unref?.();   // in Node (the tests), a wait like this doesn't keep the process alive
        L.outbox.push(o);
      });
    }
    async function sendFile(peer, fid, file, only = null, cs = null, stop = null) {
      cs = LIMITS.chunkSizes.includes(cs) ? cs : CHUNK;
      const n = pieceCount(file.size, cs), list = only || [...Array(n).keys()];
      let sent = 0;
      for (const i of list) {
        if (stop?.()) return { sent, of: list.length, stopped: true };
        const bytes = new Uint8Array(await file.slice(i * cs, (i + 1) * cs).arrayBuffer());
        if (await sendFrame(peer, frame({ t: 'chunk', fid, i, n, cs }, bytes), true)) { sent++; bump(sealed, fid); }
      }
      return { sent, of: list.length };
    }
    const end = {
      arrive,
      send: (peer, msg, bytes) => sendFrame(peer, frame(msg, bytes)),
      sendFile,
      connect: (peer) => link(peer),
      linked: (peer) => !!links[peer]?.key,
      returned: () => {}, onSignal: () => {},
      on: (f) => handlers.add(f),
      onReady: (f) => ready.add(f),
      path: (peer) => (links[peer]?.key ? 'demo: sealed, on this device' : 'keys…'),
      state: () => 'none',
      words: async (peer) => { const L = links[peer]; if (!L?.key) return null; const { pub } = await mine; return checkWords(pub, L.theirPub, table, nonce, L.theirNonce); },
      sealedFor: (fid) => sealed.get(fid) || 0,
      openedFor: (fid) => opened.get(fid) || 0,
      broken: () => ({ ...wire.broken }),
    };
    return end;
  }
  return wire;
}

// ---------- the pretend room ----------
// What the page reads from net.js's room, without a server: who is here, the time keeper (this screen), who is let
// in and how the screens are joined. The demo moves it on: live(), then Sam arrives, then the screens join
export function createDemoNet({ room, id, name, size }) {
  const listeners = new Set();
  const emit = (ev, d) => listeners.forEach((f) => f(ev, d));
  const s = {
    id, name, room, status: 'connecting', joinedAt: Date.now(),
    peers: { [id]: { name, w: size.w, h: size.h, joinedAt: Date.now() } },
    leader: id, joins: [],
    admits: { open: true, ids: [id], names: [], no: [] },
    now: () => Date.now(),
    on: (f) => listeners.add(f),
    live: () => { s.status = 'live'; emit('status', 'live'); },
    arrive: (k, meta) => { s.peers[k] = { name: meta.name, w: meta.w, h: meta.h, joinedAt: s.joinedAt + 1 }; s.admits = { ...s.admits, ids: [...s.admits.ids, k] }; emit('peers', s.peers); },
    join: (j) => { s.joins = [j]; emit('joined', { ...j, from: id, latest: false }); },
    resize: (w, h) => { if (s.peers[id]) Object.assign(s.peers[id], { w, h }); },
    setAdmits: (a) => { s.admits = a; emit('admits', a); },
    signal: () => {}, leave: () => {}, pairHello: () => {}, askMove: () => {}, answerMove: () => {}, unmove: () => {},
    unjoin: () => {},
    push: () => { emit('pushed', {}); },   // joining screens by tapping isn't part of the demo
    joining: () => {},   // nor is the clock that pairs the taps (#169)
  };
  return s;
}

// ---------- a pretend device ----------
// Sam's phone (and, in the tests, a stand-in for this screen). It keeps its own photos and what it is sent, and
// checks everything from the other end with check.js before using it, like any device (AGENTS.md rule 1):
// a print with validPrint, moves with validMove, pieces with validChunk, then the whole file against its SHA-256.
// onResult(r) once a photo has arrived or failed: { pid, name, sealed, broken: { pieces, messages }, size, type, hash, kept }
export function createDevice({ end, id, peer, thumbOf = async () => null, onResult = () => {}, onChange = () => {} }) {
  const prints = new Map(), files = new Map(), incoming = new Map(), stripped = new Map();
  let rot = 0;
  const changed = () => { try { onChange(); } catch (e) { console.warn(e); } };
  const meta = (p) => { const { thumb, ...rest } = p; return rest; };
  const announce = (p) => {
    end.send(peer, { t: 'print', ...meta(p), thumbSize: p.thumb?.length || 0 });
    if (p.thumb) end.sendFile(peer, 'thumb:' + p.pid, new Blob([p.thumb]));
  };
  end.onReady((k) => { if (k === peer) for (const p of prints.values()) if (p.owner === id) announce(p); });
  const pidOf = () => [...crypto.getRandomValues(new Uint8Array(8))].map((x) => x.toString(16).padStart(2, '0')).join('');

  // a photo of its own: details out first (strip.js), then the fingerprint of what is sent
  async function add(name, bytes, at = { x: 120, y: 330 }) {
    const clean = stripJpeg(bytes);
    const file = clean || bytes;
    const pid = pidOf();
    stripped.set(pid, !!clean && (clean.length !== bytes.length || clean.some((b, i) => b !== bytes[i])));
    const p = { pid, owner: id, anchor: id, name, type: 'image/jpeg', size: file.length, sha: await sha256Hex([file]),
      x: at.x, y: at.y, w: 150, h: 150, rot: (rot++ % 2 ? 1 : -1) * 0.05, holders: [id], at: Date.now(), thumb: await thumbOf(file) };
    prints.set(pid, p); files.set(pid, file);
    if (end.linked(peer)) announce(p);
    changed();
    return p;
  }
  // put one of its photos down: on the other screen if `to.anchor` is that screen
  function drop(pid, to) {
    const p = prints.get(pid); if (!p) return;
    Object.assign(p, { anchor: to.anchor, x: to.x, y: to.y });
    end.send(peer, { t: 'move', pid, anchor: p.anchor, x: p.x, y: p.y, final: true });
    end.send(peer, { t: 'dropcheck', pid, drop: pidOf() });
    changed();
  }
  // slide one across, a step at a time, so the other screen sees it cross the seam; then put it down there
  async function slide(pid, path, to, stepMs = 40) {
    const p = prints.get(pid); if (!p) return;
    for (const pt of path.slice(0, -1)) {
      p.x = pt.x; p.y = pt.y;
      end.send(peer, { t: 'move', pid, anchor: id, x: p.x, y: p.y });
      changed();
      await new Promise((r) => setTimeout(r, stepMs));
    }
    drop(pid, to);
  }

  function expect(fid, size) {
    if (incoming.has(fid) || incoming.size >= LIMITS.incoming) return false;
    incoming.set(fid, { size, parts: null, got: 0, n: 0, cs: 0, tries: 0, timer: 0, broken: end.broken() });
    nudge(fid);
    return true;
  }
  // nothing for a while: ask for the pieces still missing, a few times, then say it didn't come
  function nudge(fid) {
    const inc = incoming.get(fid); if (!inc) return;
    clearTimeout(inc.timer);
    inc.timer = setTimeout(() => {
      if (incoming.get(fid) !== inc) return;
      if (++inc.tries > NEED_TRIES) { incoming.delete(fid); if (!fid.startsWith('thumb:')) report(fid, { size: false, type: false, hash: false, kept: false }, inc); return; }
      const missing = inc.parts ? [...Array(inc.n).keys()].filter((i) => !inc.parts[i]).slice(0, LIMITS.missingPerAsk) : null;
      end.send(peer, { t: 'need', fid, missing, cs: inc.cs || undefined });
      nudge(fid);
    }, NEED_AFTER);
  }
  function report(fid, checks, inc) {
    const p = prints.get(fid);
    onResult({ pid: fid, name: p?.name || 'a photo', sealed: end.openedFor(fid), broken: brokenSince(end.broken(), inc.broken), ...checks });
  }
  async function finish(fid, inc) {
    clearTimeout(inc.timer);
    const bytes = new Uint8Array(await new Blob(inc.parts).arrayBuffer());
    if (fid.startsWith('thumb:')) {
      const p = prints.get(fid.slice(6));
      if (p && thumbFits(bytes)) { p.thumb = bytes; changed(); }   // decoded only if it is small (S14)
      return;
    }
    const p = prints.get(fid); if (!p) return;
    const size = bytes.length === p.size;
    const type = !refused(p.name, p.type) && (p.type !== 'image/jpeg' || isJpeg(bytes));
    const hash = (await sha256Hex(inc.parts)) === p.sha;
    const kept = size && type && hash;
    if (kept) {
      files.set(fid, bytes);
      if (!p.holders.includes(id)) p.holders.push(id);
      end.send(peer, { t: 'have', pid: fid });
    }
    report(fid, { size, type, hash, kept }, inc);
    changed();
  }

  end.on((from, m, bytes) => {
    if (from !== peer) return;   // only the other end of this demo
    if (m.t === 'print') {
      if (prints.has(m.pid) || prints.size >= LIMITS.prints || !validPrint(m) || refused(m.name, m.type)) return;
      const { t, thumbSize, ...rest } = m;
      prints.set(m.pid, { ...rest, thumb: null });
      if (thumbSize) expect('thumb:' + m.pid, thumbSize);
      changed();
    } else if (m.t === 'move') {
      if (!validMove(m)) return;
      const p = prints.get(m.pid); if (p) { Object.assign(p, { anchor: m.anchor, x: m.x, y: m.y }); changed(); }
    } else if (m.t === 'moves') {
      if (!validMoves(m)) return;
      for (const pid of m.pids) { const p = prints.get(pid); if (p) Object.assign(p, { anchor: m.anchor, x: m.x, y: m.y }); }
      changed();
    } else if (m.t === 'dropcheck') {   // put down: fetched only if it landed on this screen
      const p = validPidMsg(m) && prints.get(m.pid);
      if (p && p.anchor === id && !files.has(p.pid) && expect(p.pid, p.size)) end.send(peer, { t: 'want', pid: p.pid });
      else if (p && p.anchor === id && files.has(p.pid)) end.send(peer, { t: 'have', pid: p.pid });
    } else if (m.t === 'want') {
      const f = validPidMsg(m) && files.get(m.pid);
      if (f) end.sendFile(peer, m.pid, new Blob([f]));
    } else if (m.t === 'need') {
      if (!validNeed(m)) return;
      const pid = m.fid.startsWith('thumb:') ? m.fid.slice(6) : m.fid;
      const src = m.fid.startsWith('thumb:') ? prints.get(pid)?.thumb : files.get(pid);
      if (src) end.sendFile(peer, m.fid, new Blob([src]), m.missing, m.cs);
    } else if (m.t === 'have') {
      const p = validPidMsg(m) && prints.get(m.pid);
      if (p && !p.holders.includes(from) && p.holders.length < HOLDERS) p.holders.push(from);
    } else if (m.t === 'chunk') {
      const inc = incoming.get(m.fid);
      if (!inc || !validChunk(m, bytes, inc)) return;
      if (!inc.parts || inc.cs !== m.cs) { inc.parts = new Array(m.n); inc.got = 0; inc.n = m.n; inc.cs = m.cs; }
      if (!inc.parts[m.i]) { inc.parts[m.i] = bytes.slice(); inc.got++; }
      nudge(m.fid);
      if (inc.got === inc.n) { incoming.delete(m.fid); finish(m.fid, inc); }
    }
    // anything else has no check here, so it is dropped
  });

  return {
    id, prints, files, add, drop, slide,
    stripped: (pid) => stripped.get(pid) ?? null,
    screen: () => [...prints.values()].filter((p) => p.anchor === id),
    arriving: (pid) => incoming.get(pid) || null,
  };
}

// ---------- what the panel says ----------
// From a result above, with who it opened on (`to`) and whether stripJpeg changed the photo (`stripped`, known on
// the side that sent it). Only what really happened is said: a failed check says which one. Nothing is "opened"
// broken boxes counted since `then`: { pieces, messages }
export const brokenSince = (now, then) => ({ pieces: now.pieces - then.pieces, messages: now.messages - then.messages });
export function panelLines({ sealed, broken = { pieces: 0, messages: 0 }, size, type, hash, kept, stripped, to }) {
  const ok = (text) => ({ ok: true, text }), bad = (text) => ({ ok: false, text });
  const out = [sealed > 0 ? ok('Sealed with a fresh key') : bad('Not sealed: it didn’t come')];
  // a piece that didn't open is asked for again; any other message that didn't open is only thrown away
  const { pieces = 0, messages = 0 } = broken;
  if (pieces) out.push(bad(pieces === 1 ? 'A piece was changed on the way, so it didn’t open. It was thrown away and asked for again' : `${pieces} pieces were changed on the way, so they didn’t open. They were thrown away and asked for again`));
  if (messages) out.push(bad(messages === 1 ? 'A message was changed on the way, so it didn’t open and was thrown away' : `${messages} messages were changed on the way, so they didn’t open and were thrown away`));
  if (size && type && hash) out.push(ok('Checked: right size, right type, hash matches'));
  else out.push(bad(`Check failed: ${!size ? 'the size was wrong' : !type ? 'it wasn’t the type it said' : 'the hash didn’t match'}. Not kept`));
  if (kept) out.push(ok(`Opened on ${to}`));
  if (kept && stripped) out.push(ok('Details removed: location and camera'));
  return out;
}

// ---------- leaving ----------
// Takes a snapshot of each storage now and gives back a function that puts back what this tab changed during the
// demo: keys it added go, keys it changed or removed come back. Another tab's changes (heard through `listen`,
// the page's 'storage' events, which never fire for this tab's own writes) are left as they are. Storage that is
// turned off (it throws) is left alone
export function keepStorage(stores, listen = () => {}) {
  const snaps = [];
  for (const s of stores) {
    try { const m = new Map(); for (let i = 0; i < s.length; i++) { const k = s.key(i); m.set(k, s.getItem(k)); } snaps.push({ s, m, theirs: new Set(), allTheirs: false }); } catch {}
  }
  listen((e) => { const x = snaps.find((v) => v.s === e?.storageArea); if (!x) return; if (e.key === null) x.allTheirs = true; else x.theirs.add(e.key); });
  return () => {
    for (const { s, m, theirs, allTheirs } of snaps) {
      if (allTheirs) continue;   // another tab cleared it: what is there now is theirs
      try {
        const now = []; for (let i = 0; i < s.length; i++) now.push(s.key(i));
        for (const k of now) if (!m.has(k) && !theirs.has(k)) s.removeItem(k);
        for (const [k, v] of m) if (!theirs.has(k) && s.getItem(k) !== v) s.setItem(k, v);
      } catch {}
    }
  };
}

// Waits for check() to be true, trying `tries` times `every` ms apart. Resolves true once it is, false if it never was
export async function whenReady(check, { every = 250, tries = 40 } = {}) {
  for (let i = 0; i < tries; i++) {
    if (i) await new Promise((r) => setTimeout(r, every));
    try { if (check()) return true; } catch {}
  }
  return false;
}

// ---------- motion and size ----------
// The path of a photo slid across the seam, eased. With reduced motion it jumps: just where it ends
export function slidePath(from, to, reduce, steps = 22) {
  if (reduce) return [{ ...to }];
  const ease = (t) => 1 - (1 - t) ** 3;
  return [...Array(steps).keys()].map((i) => { const k = ease((i + 1) / steps); return i === steps - 1 ? { ...to } : { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k }; });
}
// Sam's phone, standing beside the table: how wide its column is and how big its screen is drawn, for a viewport
// of vw by vh. A phone viewport gets the same layout, smaller
export function phoneBox(vw, vh) {
  const bezel = vw < 700 ? 6 : 10, margin = vw < 700 ? 10 : 22;
  const byHeight = (vh - 150 - 2 * bezel) * SAM.w / SAM.h;
  const screenW = Math.round(Math.max(100, Math.min(236, vw * 0.2, byHeight)));
  const screenH = Math.round(screenW * SAM.h / SAM.w);
  return { side: screenW + 2 * bezel + 2 * margin, screenW, screenH, bezel, margin, scale: screenW / SAM.w };
}
