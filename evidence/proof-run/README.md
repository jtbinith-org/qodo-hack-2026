# Proof run evidence (1 and 2 Dec)

The numbers in my final post, and where each one comes from. Run `node evidence/proof-run/count.mjs` to recount them from these files.

| File | What it is |
|---|---|
| [`events.log`](events.log) | The factory's own log, every line from 13 Nov to the end of the run (2 Dec 20:35 UTC). The runner and intake write it as they work. I only replaced my home folder with `~`. |
| [`stops.csv`](stops.csv) | Every stop in `events.log` for the two windows below, one row each, with my reading of why it stopped. `count.mjs` refuses to count if a stop is missing or extra. |
| [`decisions-224.md`](decisions-224.md) | A copy of the [Decisions issue (#224)](https://github.com/jtbinith/qodo-hack-2026/issues/224) after the run. Each answer says whether the factory decided it or I did. |
| [`count.mjs`](count.mjs) | Recounts the numbers below. Read only. |
| [`bugs.md`](bugs.md) | The 12 real bugs found in review, who found each and what happened to it. |
| [`plan-30-nov.md`](plan-30-nov.md) | What I found when I read the log on 30 Nov, before rebuilding anything, and what I decided to change. |
| [`plan-1-dec.md`](plan-1-dec.md) | The rebuild plan and the targets I set for this run. |

## The two windows
- **Before:** 13 to 30 Nov, the last 11 tickets on my old factory (#41, #49, #61, #96, #21, #72, #102, #199, #204, #71, #169).
- **This run:** 1 Dec 22:13 to 2 Dec 20:35 UTC on the rebuilt factory. 6 tickets went through intake: #124, #81, #82, #233 (the fresh ticket), #235 and #173. I dropped #173 after intake because it needs design calls (D-32 and D-36, still open), so 5 were in the build lane's queue and 4 were built. #235 was ready from 23:06 on 1 Dec but had the lowest priority (9), so it waited behind the others. At 18:02 on 2 Dec I took its `ready-for-agent` label off so the fresh ticket would go first ([its timeline](https://github.com/jtbinith/qodo-hack-2026/issues/235) shows the unlabel). The runner's `ignored` lines at 18:36 and 18:42 are GitHub's label search still listing #235 during its incident, and the runner skipping it because the label wasn't there.
- **Neither window:** 1 Dec 00:00 to 22:13 was the rebuild and its rehearsals on #71 and #169, so those stops are in neither count.

## What `count.mjs` prints

```
Before (13–30 Nov, 11 tickets) vs this run (1–2 Dec, 6 tickets through intake, 4 built)

Handbacks to me in all:            49 vs 28
  ticket questions:                16 in the build lane, after pickup  vs  7 in intake, before pickup (0 in the build lane)
    per ticket:                    1.45 vs 1.17
  from outside the factory:        5 vs 12
  everything else (inside):        28 vs 9, per ticket picked up 2.55 vs 2.25 (-12%)
This run's build-lane stops:       outside 12, on-purpose 5, limit 2, mine 2, ticket-question 0
Design questions asked of me:      35 before (in 11 stops, a re-check could ask one again) vs 10 this run (3 still open)
This run's 46 design questions:   36 decided by the factory, 5 answered by me with /decide, 2 where I ticked its recommended answer, 3 still open
```

## How each is counted
- **A handback** is any time the factory gives a ticket back to me. In the build lane it's a line `#<ticket> agent-needs-help: …`. In intake it's `intake: not-ready` or `intake: needs-decision`. Both count, so the two windows compare the same thing (Qodo's review of this PR pointed out that an earlier version counted only the build lane's).
- **Ticket questions** are handbacks about the ticket, not the code: Codebase Wisdom (Qodo's ask-the-code check) found a design question the ticket left open, or found the ticket wrong about the code. On the old factory that happened in the build lane after pickup, which holds up every ticket behind it, because the build lane takes one ticket at a time. Now intake asks before pickup, several tickets at once. In this run the build lane had 0.
- **Outside** means the cause wasn't the factory or the code: my credentials, network drops, GitHub errors and GitHub's incident on 2 Dec. Each one is named in `stops.csv`.
- **Everything else (inside)** is the rest, per ticket picked up into the build lane: 28 ÷ 11 before (every one was picked up, even the two that never got as far as code) and 9 ÷ 4 now. `count.mjs` refuses a category it doesn't know, so a typo can't count as inside.
- In this run's build lane, **on purpose** means the factory stopped rather than guess: a test that failed only sometimes, a design call that was mine, or a device check that had nothing to check (#240, #258). **Limit** means a limit I set did its job: the 45-minute agent limit and the 5 `/agent retry`s. **Mine** means I caused it.
- **Design questions asked of me** before are the questions in those Codebase Wisdom stops. All of them came to me, and a re-check could ask one again. This run, they're the questions in #224 for this run's 6 intake tickets (D-16 onward) that weren't the factory's own, including the 3 still open. The factory writes a marker on each answer (`renderDecisions` in `scripts/runner-lib.mjs`): "decided by the factory" for its own, "(my answer)" when I wrote one with `/decide` and none when I ticked its recommended answer.
- **Waiting on me (96.5 h) and machine time (about 16 h)** before the rebuild are my reading of the log on 30 Nov, in `plan-30-nov.md`. They aren't recounted here.

## Lines worth reading
- The fresh ticket, #233: lines 1127 to 1154 (pickup at 19:28, gate met at 20:32).
- Qodo's gate met on #82, then the blind review finding 3 bugs on the same commit: lines 1024 and 1027.
- Intake sending tickets back before any code: search for `intake: not-ready`.
