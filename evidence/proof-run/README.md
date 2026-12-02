# Proof run evidence (1 and 2 Dec)

The numbers in my final post, and where each one comes from. Run `node evidence/proof-run/count.mjs` to recount them from these files.

| File | What it is |
|---|---|
| [`events.log`](events.log) | The factory's own log, every line from 13 Nov to the end of the run (2 Dec 20:35 UTC). The runner and intake write it as they work. I only replaced my home folder with `~`. |
| [`stops.csv`](stops.csv) | Every stop in `events.log` for the two windows below, one row each, with my reading of why it stopped. `count.mjs` refuses to count if a stop is missing or extra. |
| [`decisions-224.md`](decisions-224.md) | A copy of the [Decisions issue (#224)](https://github.com/jtbinith/qodo-hack-2026/issues/224) after the run. Each answer says whether the factory decided it or I did. |
| [`count.mjs`](count.mjs) | Recounts the numbers below. Read only. |
| [`plan-30-nov.md`](plan-30-nov.md) | What I found when I read the log on 30 Nov, before rebuilding anything, and what I decided to change. |
| [`plan-1-dec.md`](plan-1-dec.md) | The rebuild plan and the targets I set for this run. |

## The two windows
- **Before:** 13 to 30 Nov, the last 11 tickets on my old factory (#41, #49, #61, #96, #21, #72, #102, #199, #204, #71, #169).
- **This run:** 1 Dec 22:13 to 2 Dec 20:35 UTC on the rebuilt factory. 5 tickets: #124, #81, #82, #233 (the fresh ticket) and #235. #235 was ready but I held it so the fresh ticket went first, so 4 were built.

## What `count.mjs` prints

```
Before (13–30 Nov, 11 tickets) vs this run (1–2 Dec, 5 tickets through intake, 4 built)

Handbacks to me in all:            49 vs 27
  ticket questions:                16 in the build lane, after pickup  vs  6 in intake, before pickup (0 in the build lane)
    per ticket:                    1.45 vs 1.20
  from outside the factory:        5 vs 12
  everything else (inside):        28 vs 9, per built ticket 2.55 vs 2.25 (-12%)
This run's build-lane stops:       outside 12, on-purpose 5, limit 2, mine 2, ticket-question 0
Design questions before:           all came to me (35 asked across 11 stops, some asked again)
Design questions this run:         40, 33 by the factory and 7 by me
```

## How each is counted
- **A handback** is any time the factory gives a ticket back to me. In the build lane it's a line `#<ticket> agent-needs-help: …`. In intake it's `intake: not-ready` or `intake: needs-decision`. Both count, so the two windows compare the same thing (Qodo's review of this PR pointed out that an earlier version counted only the build lane's).
- **Ticket questions** are handbacks about the ticket, not the code: Codebase Wisdom (Qodo's ask-the-code check) found a design question the ticket left open, or found the ticket wrong about the code. On the old factory that happened in the build lane after pickup, which holds up every ticket behind it, because the build lane takes one ticket at a time. Now intake asks before pickup, several tickets at once. In this run the build lane had 0.
- **Outside** means the cause wasn't the factory or the code: my credentials, network drops, GitHub errors and GitHub's incident on 2 Dec. Each one is named in `stops.csv`.
- **Everything else (inside)** is the rest, per built ticket: 28 ÷ 11 before and 9 ÷ 4 now.
- In this run's build lane, **on purpose** means the factory stopped rather than guess: a test that failed only sometimes, a design call that was mine, or a device check that had nothing to check (#240, #258). **Limit** means a limit I set did its job: the 45-minute agent limit and the 5 `/agent retry`s. **Mine** means I caused it.
- **Design questions before** are the questions in those Codebase Wisdom stops. All of them came to me, and a ticket checked again could ask some again. **This run** counts the answers in #224 for this run's tickets (D-16 onward), not counting the ones still open. "Decided by the factory" is written on each one the factory answered itself.
- **Waiting on me (96.5 h) and machine time (about 16 h)** before the rebuild are my reading of the log on 30 Nov, in `plan-30-nov.md`. They aren't recounted here.

## Lines worth reading
- The fresh ticket, #233: lines 1127 to 1154 (pickup at 19:28, gate met at 20:32).
- Qodo's gate met on #82, then the blind review finding 3 bugs on the same commit: lines 1024 and 1027.
- Intake sending tickets back before any code: search for `intake: not-ready`.
