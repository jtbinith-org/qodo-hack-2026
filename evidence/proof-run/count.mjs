#!/usr/bin/env node
// Recounts every number in the final post from the files in this folder. Read only.
// Usage: node evidence/proof-run/count.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(here, f), 'utf8');
const BEFORE = ['2026-11-13', '2026-12-01'], RUN = ['2026-12-01T22:13:47Z', '2026-12-02T20:35'];
const BEFORE_TICKETS = [41, 49, 61, 96, 21, 72, 102, 199, 204, 71, 169], RUN_TICKETS = [124, 81, 82, 233, 235];
const BUILT = [124, 81, 82, 233];   // #235 was ready but held, so it was never picked up

// events.log: one line per event, `<time> #<ticket> <what happened>`
const events = read('events.log').split('\n').map((l) => /^(\S+Z) #(\d+) (.*)$/.exec(l)).filter(Boolean)
  .map(([, t, n, msg]) => ({ t, n: Number(n), msg }));
const inWin = ([a, b]) => (e) => e.t >= a && e.t < b;
const stopsIn = (w) => events.filter(inWin(w)).filter((e) => e.msg.startsWith('agent-needs-help'));

// stops.csv: my reading of each stop. Every stop in events.log must have exactly one row.
const rows = read('stops.csv').trim().split('\n').slice(1).map((l) => l.match(/("([^"]|"")*"|[^,]*)(,|$)/g).map((c) => c.replace(/,$/, '').replace(/^"|"$/g, '')));
const csv = rows.map(([win, t, n, cat]) => ({ win, t, n: Number(n.slice(1)), cat }));
for (const [name, w] of [['before', BEFORE], ['run', RUN]]) {
  const log = stopsIn(w).map((e) => `${e.t} #${e.n}`).sort(), mine = csv.filter((r) => r.win === name).map((r) => `${r.t} #${r.n}`).sort();
  if (log.join() !== mine.join()) { console.error(`stops.csv doesn't match events.log for the ${name} window`); process.exit(1); }
}
const count = (win, cat) => csv.filter((r) => r.win === win && (!cat || r.cat === cat)).length;

// decisions-224.md: a copy of the Decisions issue (#224) as it was after the run
const decisions = [...read('decisions-224.md').matchAll(/^- (?:\[ \] )?\*\*D-(\d+)\*\* \(([^)]*)\)(.*)$/gm)]
  .map(([, d, t, rest]) => ({ d: Number(d), tickets: t.match(/\d+/g).map(Number), open: rest.includes('→ Recommended'), factory: rest.includes('decided by the factory') }))
  .filter((x) => !x.open && x.tickets.some((n) => RUN_TICKETS.includes(n)) && x.d >= 16);

const intake = events.filter(inWin(RUN)).filter((e) => RUN_TICKETS.includes(e.n) && /^intake: (not-ready|needs-decision)/.test(e.msg));
const b = count('before'), r = count('run'), bOut = count('before', 'outside'), rOut = count('run', 'outside');
const pct = (from, to) => `${Math.round((to - from) / from * 100)}%`;
console.log(`Before (13–30 Nov, ${BEFORE_TICKETS.length} tickets) vs this run (1–2 Dec, ${BUILT.length} tickets built)\n`);
console.log(`Stops in all:                      ${b} vs ${r}  (${(b / BEFORE_TICKETS.length).toFixed(2)} vs ${(r / BUILT.length).toFixed(2)} a ticket)`);
console.log(`Ticket questions found mid-build:  ${count('before', 'ticket-question')} vs ${count('run', 'ticket-question')}`);
console.log(`Stops from outside the factory:    ${bOut} vs ${rOut}`);
console.log(`Stops from inside, per ticket:     ${((b - bOut) / BEFORE_TICKETS.length).toFixed(2)} vs ${((r - rOut) / BUILT.length).toFixed(2)}  (${pct((b - bOut) / BEFORE_TICKETS.length, (r - rOut) / BUILT.length)})`);
console.log(`This run's stops by category:      ${['outside', 'on-purpose', 'limit', 'mine', 'ticket-question'].map((c) => `${c} ${count('run', c)}`).join(', ')}`);
console.log(`Ticket problems intake sent back before any code: ${intake.length}, on ${new Set(intake.map((e) => e.n)).size} tickets`);
console.log(`Design questions decided:          ${decisions.length}, ${decisions.filter((x) => x.factory).length} by the factory and ${decisions.filter((x) => !x.factory).length} by me`);
