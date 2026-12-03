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
const BUILT = [124, 81, 82, 233];
const INTAKE_TICKETS = [...RUN_TICKETS, 173];   // #173 went through intake in the run, then I dropped it (Qodo on #264)   // #235 was ready but held, so it was never picked up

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
const CATS = { before: ['ticket-question', 'outside', 'inside'], run: ['ticket-question', 'outside', 'on-purpose', 'limit', 'mine'] };
const badCat = csv.find((r) => !CATS[r.win]?.includes(r.cat));   // a typo must not count silently as inside (Qodo on #262)
if (badCat) { console.error(`stops.csv: unknown category "${badCat.cat}" for ${badCat.t} #${badCat.n}`); process.exit(1); }
const count = (win, cat) => csv.filter((r) => r.win === win && (!cat || r.cat === cat)).length;

// decisions-224.md: a copy of the Decisions issue (#224) as it was after the run
const dLines = read('decisions-224.md').split('\n').filter((l) => /\*\*D-\d+\*\*/.test(l)).length;   // every decision line must parse (Qodo on #264)
const decisions = [...read('decisions-224.md').matchAll(/^- (?:\[[ xX]\] )?\*\*D-(\d+)\*\* \(([^)]*)\)(.*)$/gm)]
  .map(([, d, t, rest]) => ({ d: Number(d), tickets: t.match(/\d+/g).map(Number), open: rest.includes('→ Recommended'), mine: rest.includes('(my answer)'), factory: rest.includes('decided by the factory') }))
  .filter((x) => x.tickets.some((n) => INTAKE_TICKETS.includes(n)) && x.d >= 16);
const parsed = [...read('decisions-224.md').matchAll(/^- (?:\[[ xX]\] )?\*\*D-(\d+)\*\*/gm)].length;
if (parsed !== dLines) { console.error(`decisions-224.md: ${dLines - parsed} decision line(s) in a shape count.mjs can't read`); process.exit(1); }

// intake's handbacks (not-ready or needs-decision) for this run's tickets: the same kind of event as the
// old build lane's Codebase Wisdom stops, a ticket sent back to me, but now before pickup (Qodo on #262)
const intake = events.filter(inWin(RUN)).filter((e) => INTAKE_TICKETS.includes(e.n) && /^intake: (not-ready|needs-decision)/.test(e.msg));
const bQ = count('before', 'ticket-question'), bOut = count('before', 'outside'), bIn = count('before', 'inside');
const rQ = intake.length + count('run', 'ticket-question'), rOut = count('run', 'outside'), rIn = count('run', 'on-purpose') + count('run', 'limit') + count('run', 'mine');
const askedBefore = stopsIn(BEFORE).map((e) => /Codebase Wisdom found (\d+) question/.exec(e.msg)).filter(Boolean).reduce((a, m) => a + Number(m[1]), 0);
const pct = (from, to) => `${Math.round((to - from) / from * 100)}%`, per = (n, t) => (n / t).toFixed(2);
const T = BEFORE_TICKETS.length, R = INTAKE_TICKETS.length, B = BUILT.length;
console.log(`Before (13–30 Nov, ${T} tickets) vs this run (1–2 Dec, ${R} tickets through intake, ${B} built)\n`);
console.log(`Handbacks to me in all:            ${bQ + bOut + bIn} vs ${rQ + rOut + rIn}`);
console.log(`  ticket questions:                ${bQ} in the build lane, after pickup  vs  ${intake.length} in intake, before pickup (${count('run', 'ticket-question')} in the build lane)`);
console.log(`    per ticket:                    ${per(bQ, T)} vs ${per(rQ, R)}`);
console.log(`  from outside the factory:        ${bOut} vs ${rOut}`);
console.log(`  everything else (inside):        ${bIn} vs ${rIn}, per ticket picked up ${per(bIn, T)} vs ${per(rIn, B)} (${pct(bIn / T, rIn / B)})`);
console.log(`This run's build-lane stops:       ${['outside', 'on-purpose', 'limit', 'mine', 'ticket-question'].map((c) => `${c} ${count('run', c)}`).join(', ')}`);
const done = decisions.filter((x) => !x.open), dF = done.filter((x) => x.factory).length, dM = done.filter((x) => x.mine).length, dU = done.length - dF - dM, dO = decisions.length - done.length;
console.log(`Design questions asked of me:      ${askedBefore} before (in ${bQ - stopsIn(BEFORE).filter((e) => /wrong about the code/.test(e.msg)).length} stops, a re-check could ask one again) vs ${dM + dU + dO} this run (${dO} still open)`);
console.log(`This run's ${decisions.length} design questions:   ${dF} decided by the factory, ${dM} answered by me with /decide, ${dU} where I ticked its recommended answer, ${dO} still open`);
