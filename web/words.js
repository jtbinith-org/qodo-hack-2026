// Words on the live table (wireframe 2A.1): the heap's name, the line under it and the initials on the avatars
export const heapTitle = (leader) => (leader ? `${leader}’s heap` : 'Your heap');
export const heapSub = (here, shared, cap) => `${cap ? `${here}/${cap}` : here} here · ${shared} shared`;   // "4/15 here" (#170)
// how full the heap is, for the invite sheet (#170): "4 of 15 in this heap", and full once it holds the cap
export const inviteRoom = (n, cap) => ({ full: n >= cap, line: `${Math.min(n, cap)} of ${cap} in this heap` });
export const initials = (name) => {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2);
  return parts.length ? parts.map((w) => [...w][0].toLocaleUpperCase()).join('') : '?';
};
// a drop landing on this screen (2A.4, 2A.6, 3.6): how many from whom, how far along, and whether it's going the slow way
export function batchLine({ n, k, lost = 0, who, relay }) {
  const what = `${n} photo${n === 1 ? '' : 's'} from ${who}`;
  if (k >= n) return n === 1 ? what : `${what} ✓`;
  if (k + lost >= n) return `${what} · ${lost} didn’t come`;   // the rest stopped, or were never asked for
  return [what, ...(n > 1 ? [`${k} of ${n}`] : []), ...(relay ? ['through relay'] : [])].join(' · ');
}
// which drop the line shows (2A.6, 3.6): the latest still arriving, so its Stop isn't lost to a later one; else the latest.
// k: here; lost: neither here nor on the way (it gave up, or there wasn't room to ask); done: nothing left on the way
export function landingState(batches, has, coming) {
  const of = (b) => { const k = b.pids.filter(has).length, lost = b.pids.filter((p) => !has(p) && !coming(p)).length; return { b, k, lost, done: k + lost >= b.pids.length }; };
  const all = batches.map(of);
  return all.filter((x) => !x.done).at(-1) || all.at(-1) || null;
}
// ending a heap (2D.11, 2D.12): everyone gets this long to save, shown as m:ss
export const END_GRACE = 5 * 60000;
export const countdown = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
// the tab title (#233): how many devices are in the heap, so a background tab shows joins and leaves.
// Never the heap's code or names: a title shows up in screen shares and the browser history. Under 1: not in a heap
export const tabTitle = (n) => (n >= 1 ? `heap (${n}) · share side by side` : 'heap · share side by side');
