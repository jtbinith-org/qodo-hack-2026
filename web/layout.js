// Screen layout from edge joins. Pure functions, no DOM, so it can be tested in Node.
// Units are CSS pixels. Each device is a rectangle; a join says "this edge of A touches
// that edge of B, and they met at these points along the edges".

export const OPPOSITE = { L: 'R', R: 'L', T: 'B', B: 'T' };

// Offset of B's top-left corner relative to A's top-left corner.
export function joinOffset(j, sizes) {
  const A = sizes[j.a], B = sizes[j.b];
  if (!A || !B) return null;
  const d = j.alongA - j.alongB; // how far B's edge start sits along A's edge
  switch (j.edgeA) {
    case 'R': return [A.w, d];
    case 'L': return [-B.w, d];
    case 'B': return [d, A.h];
    case 'T': return [d, -B.h];
  }
  return null;
}

// Do any two screens in the same group overlap? (touching is fine)
export function overlapCount(L, sizes, tol = 6) {
  const ids = Object.keys(L.pos).filter((k) => sizes[k]);
  let n = 0;
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const a = ids[i], b = ids[j];
    if (L.group[a] !== L.group[b]) continue;
    const [ax, ay] = L.pos[a], [bx, by] = L.pos[b];
    const ox = Math.min(ax + sizes[a].w, bx + sizes[b].w) - Math.max(ax, bx);
    const oy = Math.min(ay + sizes[a].h, by + sizes[b].h) - Math.max(ay, by);
    if (ox > tol && oy > tol) n++;
  }
  return n;
}

// Is this a well-formed list of joins between known devices? Used on layouts received
// from the network, which may be malformed or forged.
export function isValidJoins(joins, ids) {
  return Array.isArray(joins) && joins.every((j) => j && typeof j === 'object' &&
    ids.includes(j.a) && ids.includes(j.b) && j.a !== j.b &&
    Object.hasOwn(OPPOSITE, j.edgeA) && Object.hasOwn(OPPOSITE, j.edgeB) &&
    Number.isFinite(j.alongA) && Number.isFinite(j.alongB));
}

// Add new joins. An old join between the same two devices is replaced. If the result
// makes screens overlap or disagree, older joins touching the new devices are dropped
// (oldest first) until the layout makes sense again: someone moved their device.
// undo a join (4.4): that pair comes apart, whichever way round it was made; other joins stay
export function removeJoin(joins, a, b) {
  const pair = [a, b].sort().join('|');
  return joins.filter((j) => [j.a, j.b].sort().join('|') !== pair);
}

export function addJoins(joins, fresh, sizes) {
  const pair = (j) => [j.a, j.b].sort().join('|');
  const freshPairs = new Set(fresh.map(pair));
  let out = joins.filter((j) => !freshPairs.has(pair(j)));
  const touched = new Set(fresh.flatMap((j) => [j.a, j.b]));
  const ids = Object.keys(sizes);
  for (;;) {
    const all = [...out, ...fresh];
    const L = solveLayout(ids, all, sizes);
    if (overlapCount(L, sizes) === 0 && L.residual < 12) return all;
    const i = out.findIndex((j) => touched.has(j.a) || touched.has(j.b));
    if (i < 0) return all;
    out = out.filter((_, k) => k !== i);
  }
}
export const addJoin = (joins, j, sizes) => (sizes ? addJoins(joins, [j], sizes) : [...joins.filter((k) =>
  !((k.a === j.a && k.edgeA === j.edgeA) || (k.b === j.b && k.edgeB === j.edgeB))), j]);

// Positions for every device. Each connected group is solved separately; its root
// (smallest id) sits at (0,0). With loops the joins can disagree slightly, so we take the
// least-squares answer by repeated averaging. Returns { pos, group, residual }.
export function solveLayout(ids, joins, sizes) {
  const edges = [];
  for (const j of joins) {
    const o = joinOffset(j, sizes);
    if (o && ids.includes(j.a) && ids.includes(j.b)) edges.push({ a: j.a, b: j.b, o });
  }
  const nbr = Object.fromEntries(ids.map((id) => [id, []]));
  for (const e of edges) {
    nbr[e.a].push({ id: e.b, o: e.o });
    nbr[e.b].push({ id: e.a, o: [-e.o[0], -e.o[1]] });
  }
  const pos = {}, group = {};
  const sorted = [...ids].sort();
  for (const root of sorted) {
    if (root in pos) continue;
    // breadth-first first guess
    pos[root] = [0, 0]; group[root] = root;
    const q = [root];
    while (q.length) {
      const u = q.shift();
      for (const { id, o } of nbr[u]) {
        if (id in pos) continue;
        pos[id] = [pos[u][0] + o[0], pos[u][1] + o[1]];
        group[id] = root;
        q.push(id);
      }
    }
  }
  // refine: every non-root device moves to the average of what its neighbours say
  for (let it = 0; it < 200; it++) {
    for (const id of sorted) {
      if (group[id] === id || !nbr[id].length) continue;
      let x = 0, y = 0;
      for (const { id: n, o } of nbr[id]) { x += pos[n][0] - o[0]; y += pos[n][1] - o[1]; }
      pos[id] = [x / nbr[id].length, y / nbr[id].length];
    }
  }
  let residual = 0;
  for (const e of edges) {
    residual = Math.max(residual, Math.hypot(pos[e.b][0] - pos[e.a][0] - e.o[0], pos[e.b][1] - pos[e.a][1] - e.o[1]));
  }
  return { pos, group, residual };
}

// ---------- where a print comes to rest (F16) ----------
export const KEEP_ON = 40;       // px of a print's width and of its height that always stay on its screen
export const SEAM_BUFFER = 24;   // px its centre must be past a shared edge before a dragged print changes screen
// b: a print's box { x, y, w, h } in its screen's own coordinates; scr: that screen's { w, h }. deck: the sizes
// [{ w, h }] of every print stacked at b's place, which may differ (a file with no thumbnail, another device's
// print): each rule holds for every one of them, as they all move together
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const most = (deck, k) => Math.max(...deck.map((d) => d[k]));
const kept = (d, k) => Math.min(KEEP_ON, d[k]);
// at least KEEP_ON px of its width and of its height on the screen (all of it, if it is smaller)
export function keepOn(b, scr, deck = [b]) {
  const lo = (k) => Math.max(...deck.map((d) => kept(d, k) - d[k])), hi = (k, s) => s - Math.max(...deck.map((d) => kept(d, k)));
  return { x: clamp(b.x, lo('w'), hi('w', scr.w)), y: clamp(b.y, lo('h'), hi('h', scr.h)) };
}
// where a print of mine rests after my screen changes size: keeping its 40 px, and, if an earlier resize moved it
// and nothing has moved it since, as near as it can get to where it was before, so a keyboard or address bar
// showing for a moment doesn't move it for good (Qodo on #81). was: what the last call said to remember
// ({ from, at }) or null. Returns { x, y, was }, was being null once nothing needs remembering
export function afterResize(b, scr, deck = [b], was = null) {
  const from = was && was.at.x === b.x && was.at.y === b.y ? was.from : { x: b.x, y: b.y };
  const at = keepOn(from, scr, deck);
  return { ...at, was: at.x === from.x && at.y === from.y ? null : { from, at } };
}
// fully on the screen; one bigger than the screen shows its top-left corner
export const fitInside = (b, scr, deck = [b]) => ({ x: Math.max(0, Math.min(b.x, scr.w - most(deck, 'w'))), y: Math.max(0, Math.min(b.y, scr.h - most(deck, 'h'))) });
export const inView = (b, scr, deck = [b]) => b.x >= 0 && b.y >= 0 && b.x + most(deck, 'w') <= scr.w && b.y + most(deck, 'h') <= scr.h;
// a screen can take a print only if the print fits on it
export const canTake = (scr, b, deck = [b]) => !!scr && scr.w >= most(deck, 'w') && scr.h >= most(deck, 'h');

// rects: the screens of my group in world coordinates, { id: { x, y, w, h } }
const inside = (r, x, y) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
// the screen a print belongs to while its centre is at cx, cy: the screen under the centre, but a print only
// leaves its screen once its centre is `buffer` px past that screen's edge, so it doesn't flick back and forth
export function stickyAnchor(cur, cx, cy, rects, buffer = 0) {
  const under = Object.keys(rects).find((k) => inside(rects[k], cx, cy));
  if (!under || under === cur || !rects[cur]) return under || cur;
  const r = rects[cur];
  const out = Math.max(r.x - cx, cx - (r.x + r.w), r.y - cy, cy - (r.y + r.h), 0);
  return out >= buffer ? under : cur;
}
// where a print let go with its box b (world coordinates) on screen `on` comes to rest, in that screen's
// coordinates: fully on it if it overlaps another screen of the group, otherwise only keeping its 40 px
export function settle(b, on, rects, deck = [b]) {
  const r = rects[on], local = { x: b.x - r.x, y: b.y - r.y, w: b.w, h: b.h }, w = most(deck, 'w'), h = most(deck, 'h');
  const across = Object.keys(rects).some((k) => k !== on &&
    Math.min(b.x + w, rects[k].x + rects[k].w) > Math.max(b.x, rects[k].x) && Math.min(b.y + h, rects[k].y + rects[k].h) > Math.max(b.y, rects[k].y));
  return { anchor: on, ...(across ? fitInside : keepOn)(local, r, deck) };
}

// Bounding box of one group, used as the world's walls for that group.
export function groupBox(group, pos, sizes, groupId) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const id in pos) {
    if (group[id] !== groupId || !sizes[id]) continue;
    x0 = Math.min(x0, pos[id][0]); y0 = Math.min(y0, pos[id][1]);
    x1 = Math.max(x1, pos[id][0] + sizes[id].w); y1 = Math.max(y1, pos[id][1] + sizes[id].h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

// Pair up a burst of orb pushes. A device may push several times (e.g. the middle
// screen of a row pushes left and right, or a laptop pushes twice to join two phones
// stacked down one edge). Two pushes can pair when they come from different devices,
// use opposite edges and happen within `windowMs`. We try every way of pairing them and
// keep the best: most screens joined, then no overlapping screens, then pushes closest
// in time. If a push that could have paired is left over, the burst was ambiguous
// (e.g. one push answered by two kids) and everyone involved is asked to push again.
export function matchPushes(pushes, windowMs = 1000, ctx = {}) {
  const n = pushes.length;
  const ok = (p, q) => p.dev !== q.dev && OPPOSITE[p.edge] === q.edge && Math.abs(p.t - q.t) <= windowMs;
  const pairs = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (ok(pushes[i], pushes[j])) pairs.push([i, j]);
  const toJoin = ([i, j]) => {
    const [a, b] = pushes[i].dev < pushes[j].dev ? [pushes[i], pushes[j]] : [pushes[j], pushes[i]];
    return { a: a.dev, edgeA: a.edge, alongA: a.along, tA: a.t, b: b.dev, edgeB: b.edge, alongB: b.along, tB: b.t };
  };
  const sizes = ctx.sizes, base = ctx.joins || [];
  let best = null;
  const score = (chosen) => {
    let overlaps = 0;
    if (sizes) {
      const L = solveLayout(Object.keys(sizes), [...base, ...chosen.map(toJoin)], sizes);
      overlaps = overlapCount(L, sizes);
    }
    const dt = chosen.reduce((s, [i, j]) => s + Math.abs(pushes[i].t - pushes[j].t), 0);
    return [-chosen.length, overlaps, dt];
  };
  const better = (a, b) => { for (let k = 0; k < 3; k++) if (a[k] !== b[k]) return a[k] < b[k]; return false; };
  (function search(k, used, devPairs, chosen) {
    if (k === pairs.length) {
      const sc = score(chosen);
      if (!best || better(sc, best.sc)) best = { sc, chosen: [...chosen] };
      return;
    }
    search(k + 1, used, devPairs, chosen); // skip this pair
    const [i, j] = pairs[k];
    const dp = [pushes[i].dev, pushes[j].dev].sort().join('|');
    if (!used.has(i) && !used.has(j) && !devPairs.has(dp)) {
      used.add(i); used.add(j); devPairs.add(dp); chosen.push(pairs[k]);
      search(k + 1, used, devPairs, chosen);
      used.delete(i); used.delete(j); devPairs.delete(dp); chosen.pop();
    }
  })(0, new Set(), new Set(), []);
  const matched = new Set((best?.chosen || []).flat());
  const leftover = [...Array(n).keys()].filter((i) => !matched.has(i));
  const contested = leftover.filter((i) => pairs.some(([a, b]) => a === i || b === i));
  if (contested.length) {
    return { joins: [], retry: [...new Set(pushes.map((p) => p.dev))], unmatched: [] };
  }
  return { joins: (best?.chosen || []).map(toJoin), retry: [], unmatched: leftover.map((i) => pushes[i]) };
}
