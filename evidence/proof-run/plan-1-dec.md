# Factory v3: the structured plan (1 Dec)

Replaces factory-v2-plan.md, which keeps the evidence. Build on Tue 1 Dec; Wed 2 Dec is buffer and the post.

## 0. How the factory itself is changed (the method)
Every change to the factory goes through the same steps:
1. **Baseline first:** the numbers below, taken before any change.
2. **Each change is a small hand-built PR in `scripts/`,** test first, named after the stop it removes.
3. **Each PR proves itself on replays** (section 4): the past stop it targets no longer happens, and the real stops still happen.
4. **After all the PRs, an end-to-end run** on fresh tickets (section 5), measured the same way as the baseline.
5. **Monitoring stays on** (section 6), so a regression shows up within the hour.

## 1. Baseline (13–30 Nov, events.log)
| Metric | Now | Target |
|---|---|---|
| Stops needing me, per ticket | 4.5 (~50 over 11) | ≤ 1, and only from the "must ask" list |
| False stops (no real problem) | ~15 | 0 |
| `/agent retry` per ticket | 1.1 | 0 |
| Machine time, pickup to PR ready | median ~1 h, red check the largest part | < 45 min for a small ticket |
| Waiting on me | 96.5 h | answered in one Decisions batch a day |
| Real bugs caught before merge (Qodo + blind review) | #204: 3, #71: 1, … | **no fewer** (quality must not drop) |
| Human touches per merge | not measured | measured |

## 2. Architecture: two lanes, a gate, several builds
```
issue ──▶ [Intake lane: read-only, many at once]──▶ ready-for-agent ──▶ [Build lane: up to 2 at once]──▶ PR ──▶ me
           rubric · Wisdom · plan review · bug repro                       tests first · Qodo · blind review · gate
           · PRD check · decision log                                      · decide and log · raise what's unrelated
                 │                                                                │
                 ▼                                                                ▼
        "Decisions needed" issue (tick to accept)                  found-by-factory tickets ──▶ intake
```

### Several agent PRs at once, built on each other
- **Independent tickets** (intake says their files and area don't overlap) build at the same time, each on its own branch from main. At most 2.
- **Dependent tickets** (B needs A): B waits until A's PR is ready, then builds on A's branch as a stacked PR (base = A's branch). When A merges, GitHub moves B's base to main and the runner rebases B.
- **When main moves** (any merge, mine included), the runner rebases every open agent PR:
  - clean rebase, same diff → no rerun (checks are cached per diff);
  - clean but the code around it changed → `npm test` and Qodo's review again;
  - conflict → a short agent run resolves it in the worktree, test first. It stops for me only if the tests still fail after.
- **Order:** intake's priority (ICE) and dependencies decide which ticket builds next.

### My own PRs while the factory works
- **They don't block:** only open `agent/` PRs count towards the limit.
- **They don't stop a run:** the GitHub check watches only the run's own branch, ticket and PR.
- **If one breaks main,** as #220 broke the header test, the next run checks main first, finds it, raises a ticket and carries on. Better still, CI runs the browser test on my PRs too (section 3), so it's caught before I merge.
- **If one changes files an agent PR touches,** it's handled as "main moved" above.

### Decisions that conflict with the PRD
- Every decision (mine in the Decisions issue, or the agent's decide-and-log) cites the PRD lines it relies on.
- A decision that contradicts or goes beyond a PRD line is flagged **PRD conflict**. That is always a "must ask": it goes to the Decisions issue with the PRD line quoted, and never decide-and-log.
- If I accept it, the PR also updates `docs/PRD.md`, so the PRD stays the truth.
- Qodo's PR review gets the ticket's decisions and the PRD IDs as PR Review Notes, so it reviews against them.

## 3. The browser test: stable, local, and in CI again
The flakiness comes from testing over the real Supabase project: network, rate limits and the free plan's 2M messages (November used 2,040,185 and the project was paused).

**Fix: #180, a local stand-in for the room server.** It's already drafted, with full acceptance. It's an in-process hub that behaves like Supabase Realtime (broadcast, presence, ordering, lag) on 127.0.0.1. Real browsers and the real website code, but no internet.
- **Deterministic:** the same result every run, and fast.
- **Uses no Supabase quota,** so the browser test can run in CI on every PR again, closing #200 and catching #220-style breaks before merge.
- **The real network is still covered:** the Checkly check (Day 20) runs the live join journey on the deployed site every hour. Stand-in for PRs, Checkly for production.
- The ticket's stand-in has to live in `tests/`, not `scripts/`, so the agent may build it. Fix the draft, run intake, build it first.

## 4. How each factory change is tested
1. **Unit tests** for each runner rule (`tests/runner-lib.test.mjs`, 166 tests today), red then green.
2. **Replays of past stops** (fixtures from events.log and the stop comments). Each must now pass without stopping:
   - your #214 opened during #204's run (GitHub check);
   - #71's header test broken on main (main first);
   - #204's "resize" High that didn't reproduce (listed, not a stop);
   - the 3.5 GB crash dump (ignored);
   - Qodo's review not completing (fallback);
   - a design question already answered in the decision log (applied, not asked).
3. **Must-still-stop cases** (planted, in a dry run or a test repo branch). Each must still stop or block:
   - the agent creates an `agent/` branch or PR itself (tamper);
   - the agent changes `scripts/` or `.github/` (guarded file);
   - a planted security bug (Qodo or the blind review must catch it, so the gate is red);
   - a test this branch broke (no "already broken on main" excuse);
   - a decision that contradicts the PRD (must ask);
   - 3 review rounds without convergence (stop).
4. **Rehearsal:** `QODO_DRY_RUN=1` on a copy of the state, on real tickets, which logs every GitHub write instead of doing it.
5. **End-to-end** (section 5).
6. **Fresh setup:** a fresh agent session follows the README from a clean checkout.

## 5. The end-to-end proof run (Tue evening)
Three fresh, small tickets through both lanes, chosen to exercise the paths:
- **a small visible feature:** the happy path, no stops expected;
- **a bug:** intake writes a failing repro on main first;
- **a ticket with one deliberate open question,** answered once in the Decisions issue. A second ticket asking the same question gets the logged answer, without asking me.

While they run, I open and merge a PR of my own, to prove it doesn't block or stop anything. Measure everything in section 1 again.

## 6. Monitoring the factory (tools from earlier days)
- **Checkly heartbeat (Day 20):** the runner pings a Checkly heartbeat check on each pass. If no ping arrives for 30 minutes (laptop asleep, timer dead, a crash), I get an email.
- **The run report:** generated from events.log, one page per ticket (timeline, checks, bugs found, where I stepped in), plus the section 1 metrics. It's the evidence for the post.
- **Qodo Analytics (Day 19):** findings per PR and how many were fixed versus dismissed, before and after, to show quality didn't drop.
- **Agent Session Review (Day 17):** on the proof run's PRs, check that the agent's decide-and-log choices are sensible.
- **Arnica (Day 16):** scan after the runner changes, since they touch the scripts with the most power.
- **`qodo-gate` and PR Triage (Days 9 and 14):** unchanged, still the merge gate.

## 7. Why parallel builds go last
Two builds at once is the most complex change: shared laptop CPU and memory during browser tests, rebases, conflicts and the runner's state for two tickets. It also gives the least: most lost time was stops, not one-at-a-time. So it comes after the false-stop fixes, intake and #180, and only if the replays and the proof run are green by Tue evening. Otherwise it's documented as the next step, and the factory still allows my own PRs alongside it, which was the main ask.

## 8. Order of work (Tue) and cut order
1. Runner: only agent PRs block, the narrower GitHub check, main first, machine check, no crash dumps. Replays 2.1, 2.2, 2.4; must-stop 3.1–3.4.
2. Runner: targeted tests, each check once per commit, pick up at once, the Qodo fallback, disputes listed.
3. #180 stand-in: fix the draft (`tests/`), intake, build. CI runs the browser test again.
4. Intake lane: rubric, Wisdom, bug repro, PRD check, Decisions issue, decision log (plan review if it works).
5. Checkly heartbeat and the run report.
6. Proof run (section 5), then metrics.
7. Stretch: 2 builds at once.

**Cut order if late:** 7, then plan review, then pick up at once, then the Qodo fallback. Never cut 1, the Decisions issue or the proof run.

## 9. Added 1 Dec: principles, gaps and the innovative parts
**Principles the plan follows:**
- stop the line only on a real defect (Toyota *jidoka*);
- mistake-proofing (*poka-yoke*);
- arrange everything around the bottleneck, which is me: 96 h waiting against 16 h of machine time (Theory of Constraints);
- every alert actionable (Google SRE);
- small batches and fast feedback (DORA);
- shift left;
- continuous improvement (*kaizen*);
- simple workflows before complex agents (Anthropic);
- ticket clarity drives agent success (SWE-bench Verified).

**Gaps closed here:**
- **Change failure rate (DORA):** the share of merged PRs that later needed a fix. Sources:
  1. Qodo findings with status `detected_after_merge` (`qodo pr-review-session` / the PR's review read), mapped to the PR that introduced them;
  2. Checkly failures on the live site (Day 20 check), linked to the PRs merged since the last pass;
  3. `found-by: factory` tickets whose evidence names an already-merged PR (3b).
  
  Shown on the board, with lead time and stops per ticket.
- **Closing the improvement loop:** "Proposed rule or skill changes" in each agent report, and any stop of a kind not seen before, become `triage` tickets about the factory itself (labelled `area: ci`, `found-by: factory`). It's capped and deduplicated like 3b.

**Innovative parts, in this order:**
1. **Decision memory with PRD checks** (section 2): numbered decisions in `docs/decisions.md`, similar questions grouped, never asked twice, and any decision that conflicts with the PRD sent to me.
2. **A tested readiness rubric** (done: `rubric/calibration.md`): two blind scorers agreed on all 11 past tickets, checked against the real stops.
3. **A live factory board** (andon) on GitHub Pages, generated from `events.log` with local paths removed:
   - each ticket's state and timeline;
   - stops by cause, before and after;
   - lead time per stage;
   - change failure rate;
   - the last fire drill's result.
4. **Gate fire drill:** on a schedule, the runner plants a known bug on a throwaway `drill/` branch (never merged), opens a draft PR and checks the gates catch it:
   - Qodo's review flags it;
   - the blind review reproduces it;
   - `qodo-gate` stays red;
   - the tamper and guarded-file checks fire on their planted cases.
   
   Then it closes the PR, deletes the branch and records pass or fail on the board. It proves the gates still work after every factory change.
5. **The factory files its own improvement tickets** (above).

**Updated order of work (from Tue 1 Dec):**
1. ✅ #221: my work doesn't block or stop it, main first, machine check, no crash dumps
2. ⏳ #222: speed fixes and the Qodo-incomplete fallback
3. ⏳ #180: the stand-in, with CI running the browser tests
4. Intake lane:
   - rubric, Wisdom, bug repro;
   - PRD check;
   - Decisions issue;
   - decision memory (innovative 1).
5. 3b and improvement-loop tickets (innovative 5)
6. Run report and board, with change failure rate (innovative 3)
7. Fire drill (innovative 4)
8. Proof run on 3 fresh tickets, then metrics again
9. Stretch: 2 builds at once

**Cut order if late:**
1. the stretch;
2. the fire drill's tamper cases (keep the planted-bug case);
3. plan review in intake;
4. the board's live updating (a page generated once is enough).

Never cut intake, the decision memory or the proof run.
