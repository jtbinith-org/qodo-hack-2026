# Factory v2: smoother runs, clearer results (plan, 30 Nov)

Mon 30 Nov and Tue 1 Dec: build. Wed 2 Dec: buffer, final post, last fixes. Deadline: midnight Pacific at the end of Wed 2 Dec (08:00 UTC Thu 3 Dec).

## Why
Two judging points I'm weakest on:
- **"How well it functions":** the factory stops and needs me too often.
- **"How clearly the result is demonstrated":** my posts are dense, and there's no one place that shows a run.

## The evidence: every stop since 13 Nov (`events.log`)
- 34 pickups for 11 tickets. 12 `/agent retry`s. About 50 stops for me.

| Why it stopped | Times | Where it belongs |
|---|---|---|
| Wisdom: design questions the ticket left open | 11 | the ticket, before it's labelled |
| The agent stopped instead of guessing (mostly a test already broken on main) | 8 | the runner |
| Wisdom: the ticket was wrong about the code (mostly line numbers) | 5 | the ticket, before it's labelled |
| Something changed on GitHub (my own PRs) | 4 | the runner (#217 PR 1) |
| Qodo's review didn't complete | 4 | the runner (wait and ask again) |
| The runner crashed on a GitHub hiccup | 4 | mostly fixed already |
| A Qodo finding the factory couldn't reproduce | 2 | the runner (list it, don't stop) |
| The agent left a file behind (a crash dump) | 1 | the runner |
| Other (review rounds used up, no commit, one-off test fails) | ~10 | mostly real stops: keep |

**Reading:** 16 of the stops are about the ticket, not the code. About 15 are the runner tripping on its own checks. Only around 10 are the stops that should exist: real disagreements the factory can't settle.

## Where the time goes (events.log, 13–30 Nov)
- **Machine time, all tickets together:** about 16 h.
  - red check 3.9 h (65 runs, median 3 min);
  - building 3.6 h (17 runs, median 10 min);
  - `npm test` 2.5 h (41 runs, median 3 min);
  - fix rounds about 3 h;
  - Qodo's review on my laptop 0.7 h;
  - Wisdom 0.7 h.
- **Waiting on me after a stop:** 96.5 h. That's 25 h without #72's 71 h over a weekend.
- **Pickup to gate met:**
  - #102: 2.4 h;
  - #61: 2.9 h;
  - #41: 4.9 h;
  - #204: 9.1 h, with 9 stops;
  - #72: 74.6 h.
- **Reading:** the time is mostly me being interrupted, not the machine. Cutting stops cuts most of the wall clock.
- **Machine-side wins:**
  - the red check runs only the new or changed test files, not the whole suite;
  - after a retry, pick up straight away instead of waiting for the next 10-minute tick (a shorter tick when something is waiting, or a file watch);
  - don't rerun `npm test` and the red check on a commit that already passed them.

## Decision 1: restructure? No rewrite. Add a front door.
The build loop works. It found real bugs: tonight #204's blind review found 3. The friction is at the two ends:
- **tickets arrive unready;**
- **the runner treats known non-problems as stops.**

A rewrite now (1,447 lines of runner) risks breaking what works with 2 days left. Instead, add one stage at the front and fix the runner's false stops.

```
[intake: triage + rubric + Wisdom + plan review]  →  ready-for-agent  →  [build loop, as today]  →  PR  →  me
   new, read-only, can run several tickets at once          one ticket at a time
```

## Decision 2: an intake stage with a rubric (the big one)
A new `triage` step runs on tickets labelled `triage` (not yet `ready-for-agent`). It never writes code, so it's safe to run for **several tickets at once**: this is the safe form of "take on a handful and delegate".

For each ticket it:
1. **Checks the facts:** runs Codebase Wisdom on main. Wrong facts and line numbers get corrected in a suggested edit. Names are what count, not line numbers.
2. **Reviews the plan:** asks the agent for a short plan, then runs `qodo plan-review` on it (a Qodo feature I don't use yet). This is what EatUp's "second agent checks the plan" does, but it's Qodo's own.
3. **Scores the ticket on a rubric:**

| Rubric line | Pass when |
|---|---|
| Outcome | one clear user-visible or factory outcome, in one sentence |
| Acceptance | every line is Given/When/Then and testable |
| Decisions | Wisdom and the plan review raise no open design question, or each has an answer |
| Facts | every code reference holds on main, by name |
| Size | one PR: about ≤ 400 changed lines and ≤ 8 files, or a suggested split |
| Dependencies | none open (else it waits, with the blocker linked) |
| Risk area | names its `area:`. A guarded path (`scripts/`, `.github/`) means it's hand-built: never `ready-for-agent` |

4. **Sets the priority**, written as a short score with its reasons:
   - **impact:** visible to users or security 3, factory 2, internal 1;
   - **confidence:** from the rubric;
   - **size:** small first.
   
   The order is impact × confidence ÷ size, so quick visible wins go first.
5. **Reports on the ticket** in one comment: rubric ✅/❌ per line, the questions with a recommended answer each, the priority and a suggested edit. Labels: `triage: ready`, `triage: needs answers` or `triage: split`.

I answer or accept, then I add `ready-for-agent`. Questions are still asked, but at intake, in one batch per ticket, not as stops mid-run.

## Decision 3: the runner stops only for real reasons
Small hand-built PRs, test first (all in `scripts/`):
1. **The GitHub check** watches only `agent/` branches and PRs (#217 PR 1).
2. **Already broken on main:** when a step the branch didn't touch fails, the runner runs it on main. If main fails too, it records it on the PR, opens a bug ticket and carries on.
3. **Location-only Wisdom corrections** don't stop: the behaviour held, so the correction goes to the agent.
4. **Qodo's review didn't complete:** it waits and asks again up to 3 times, then stops.
5. **A finding the factory couldn't reproduce:** it's listed in the PR as "disputed, please confirm" (the gate still blocks the merge), and the run doesn't stop.
6. **No crash dumps:** `ulimit -c 0` for agent runs, and the runner ignores `core` files.

## Decision 3b: bugs found mid-run become tickets, not detours
Today the scope check already splits findings into "this branch caused it or the ticket asks for it" (fix now) and "unrelated" (deferred). But a deferred finding is only dismissed in Qodo and listed in the PR, so it can be lost once the PR merges. The `400` timer constant on #204 is one: no ticket exists for it.

Change: the runner raises everything unrelated it finds as its own ticket, so the run carries on and nothing is lost.
- **Sources:**
  - findings the scope check defers (Qodo's local review, its PR review and the blind review);
  - a step that's already broken on main (fix 2);
  - "noticed, not in this ticket" items in the agent's report (for example #71's "demo mode's pretend phone doesn't answer `everyone`").
- **Where it goes:**
  - if the scope check names an owner ticket (`owner: #N`), a comment on #N with the evidence;
  - otherwise a new issue, labelled `triage` and `found-by: factory`.
  
  Either way it goes into intake, so it's scored and prioritised like any other ticket.
- **What it holds:** what was found, the evidence (the repro test or failing step, file and function), where it was found (ticket, PR, commit, and Qodo's finding id or the blind review), and why it isn't fixed here.
- **No duplicates:** each finding gets a short fingerprint, its file plus a normalised title. An open issue with the same fingerprint gets a comment, not a new issue.
- **Traceability:** the Qodo dismissal says "deferred to #N". The PR lists "Raised as #N, #M". The new ticket links back to the PR. So every finding has a trail from where it was found → ticket → its own PR.
- **The gate doesn't change:** anything this branch introduced, or the ticket's own acceptance, is still fixed in this run. Only unrelated findings are raised.
- **A cap:** at most 5 new tickets per run, the rest listed in one roll-up ticket, so a noisy review can't flood the backlog.

This also gives the post a clear number: "the factory raised N tickets from what it found along the way".

## Decision 4: clearer AGENTS.md and the work-ticket skill
A fresh agent reads AGENTS.md (113 lines) and the skill and lists what's unclear or contradicts itself. Known problems:
- when to stop or decide, which caused 8 stops;
- the Low-but-acceptance case from #204;
- source-text tests that break on renames.

Fix by making the stop rule one short table, "stop only if…, otherwise decide and list it under Assumptions", and add "names, not line numbers" to the ticket template.

## Decision 5: other Qodo features
- `qodo plan-review`: in intake (above).
- **PR Review Notes** (`qodo review-notes`): publish the ticket's decisions as notes bound to the PR, so Qodo's PR review knows the intended design. Fewer false findings like #204's "resize" High.
- **Qodo rules** (`qodo rules`): AGENTS.md's house rules as workspace rules, so Qodo's review enforces them by name. Only if there's time.

## Decision 6: parallel building: later, not now
The bottleneck is stops, not one-at-a-time. Two tickets building at once would double the stops before they're fixed. Intake already runs in parallel, because it's read-only. #217's PRs 2 and 3 wait until after the final post.

## Demonstrating it clearly
- **Run report:** a script turns `events.log` into one page per ticket: a timeline, each check, the bugs found and fixed, and where I stepped in. It also gives a before/after table of the stop rate for the post.
- **README:** "How my factory runs" with the diagram, each step in plain words and one real run linked.
- **Fresh setup:** a fresh agent session follows the README from a clean checkout. Fix what fails.
- **Final reply:** a status line first, short bold-labelled sections, plain words, the stop stats before and after, one GIF of a run.

## Schedule
**Mon 30 Nov (today)**
- [ ] #71: one-line test fix for the header step, then `/agent retry` (in progress)
- [ ] #217 PR 1: the GitHub check
- [ ] Runner fixes 2 and 6: already broken on main, no crash dumps
- [ ] 3b: raise unrelated findings as tickets (dedupe, links both ways, cap 5)
- [ ] Intake: rubric and comment format agreed, then the `triage` step built (Wisdom + plan-review + rubric)
- [ ] Run intake on #169 and #168 as the first test

**Tue 1 Dec**
- [ ] Runner fixes 3, 4 and 5
- [ ] AGENTS.md and skill clarity pass
- [ ] PR Review Notes from the ticket's decisions
- [ ] Final factory run on a fresh small ticket, through intake, with no stepping in if possible
- [ ] Run report and README "How my factory runs"
- [ ] Fresh-setup test from a clean checkout

**Wed 2 Dec (buffer)**
- [ ] Final reply on disc/23 (template plus before/after stats)
- [ ] Fix whatever the fresh setup or the final run showed
- [ ] Nothing new to the runner after midday

## Measure
Before: the table above. After: the same tally over the runs from Tue onwards, for the post. Stops per ticket and retries per ticket.

## Risks
- The intake step is new code in `scripts/`. Keep it read-only and separate from the build loop, so it can't break builds.
- `qodo plan-review` is untried. If it's slow or vague on Monday, intake goes ahead without it (Wisdom + rubric only).
- Cut order if time runs short: Qodo rules, then PR Review Notes, then fixes 4 and 5.
