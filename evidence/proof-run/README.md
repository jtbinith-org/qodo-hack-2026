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
Before (13–30 Nov, 11 tickets) vs this run (1–2 Dec, 4 tickets built)

Stops in all:                      49 vs 21  (4.45 vs 5.25 a ticket)
Ticket questions found mid-build:  16 vs 0
Stops from outside the factory:    5 vs 12
Stops from inside, per ticket:     4.00 vs 2.25  (-44%)
This run's stops by category:      outside 12, on-purpose 5, limit 2, mine 2, ticket-question 0
Ticket problems intake sent back before any code: 6, on 3 tickets
Design questions decided:          40, 33 by the factory and 7 by me
```

## How each is counted
- **A stop** is a line `#<ticket> agent-needs-help: …` in `events.log`. That's the moment the factory hands a ticket back to me.
- **Ticket questions found mid-build** are stops where Codebase Wisdom (Qodo's ask-the-code check) found that the ticket left a design question open or was wrong about the code. On the old factory that happened inside a build. Now intake asks first, so in this run it happened 0 times.
- **Outside** means the cause wasn't the factory or the code: my credentials, network drops, GitHub errors and GitHub's incident on 2 Dec. Each one is named in `stops.csv`.
- **Inside, per ticket** is (all stops − outside stops) ÷ tickets: (49 − 5) ÷ 11 = 4.0 before and (21 − 12) ÷ 4 = 2.25 now.
- **On purpose** means the factory stopped rather than guess: a test that failed only sometimes, a design call that was mine, or a device check that had nothing to check (#240, #258). **Limit** means a limit I set did its job: the 45-minute agent limit and the 5 `/agent retry`s. **Mine** means I caused it.
- **Sent back by intake** are `intake: not-ready` or `intake: needs-decision` lines for this run's tickets, before any code was written.
- **Design questions** are the answers in #224 for this run's tickets (D-16 onward), not counting the ones still open. "Decided by the factory" is written on each one the factory answered itself.
- **Waiting on me (96.5 h) and machine time (about 16 h)** before the rebuild are my reading of the log on 30 Nov, in `plan-30-nov.md`. They aren't recounted here.

## Lines worth reading
- The fresh ticket, #233: lines 1127 to 1154 (pickup at 19:28, gate met at 20:32).
- Qodo's gate met on #82, then the blind review finding 3 bugs on the same commit: lines 1024 and 1027.
- Intake sending tickets back before any code: search for `intake: not-ready`.
