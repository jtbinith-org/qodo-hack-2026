# Fresh-setup retest of "Run the factory" (PR #263)

- Repo: `jtbinith/qodo-hack-2026`, branch `factory-any-folder`, commit `7f3377e` (PR #263, open)
- Clone: `/tmp/fresh-factory/heap` (a new, empty folder, deliberately not `~/qodo-hack-2026`), run on 2026-12-02 between 23:12 and 23:25 UTC
- Machine: Linux, systemd 255, Docker 29.1.3, Node v25.2.1 (nvm, the `node` on PATH), npm 11.12.1, Playwright 1.64.1, gh 2.45.0, claude 2.1.330.1791, qodo 2.8.0
- I followed only the README's "Run the factory" section. The places where I read code are marked **(outside the README)**.
- A live factory was running on this machine the whole time. I didn't touch it: no `systemctl --user` link, enable, start, stop or daemon-reload, nothing written to `~/.config/systemd/user`, and no GitHub writes.

## Steps

| # | Step | Command | Exit | Time (s) | Result |
|---|------|---------|------|----------|--------|
| 1 | Clone | `git clone https://github.com/jtbinith/qodo-hack-2026 /tmp/fresh-factory/heap` | 0 | 1 | Cloned |
| 2 | Check out | `git checkout factory-any-folder` | 0 | <1 | On `7f3377e`, tracking `origin/factory-any-folder` |
| 3 | systemd | `systemctl --user --version`, `systemctl --user is-system-running` | 0 | <1 | systemd 255, `running` |
| 4 | Docker | `docker info --format '{{.ServerVersion}}'` | 0 | <1 | 29.1.3, the daemon is running |
| 5 | Node | `node --version` | 0 | <1 | v25.2.1. The README asks for 24 or newer |
| 6 | gh | `gh auth status` | 0 | 1 | Logged in to github.com as `jtbinith` (active), scopes include `repo`, `workflow`, `project`. A second, inactive account is also listed |
| 7 | claude | `claude -p "say ok"` | 0 | 10 | Replied `ok`. It also printed a warning about a permission rule in my own `~/.claude/settings.json` (not the repo's) |
| 8 | qodo | `qodo whoami` | 0 | 1 | Signed in as `<email>`, `https://sdk.qodo.ai`, creds from keychain |
| 9 | Config | `~/.config/qodo-agent/env`, `~/.config/qodo-agent/local.json` (key names only) | - | - | `env` has one key, `PATH`. `local.json` has `settingsKeys` (1), `denyDirs` (2) and `passEnv` (1). Both match what the README describes |
| 10 | Install | `npm install` | 0 | 1 | Added 2 packages, 0 vulnerabilities |
| 11 | Browser | `npx playwright install chromium` | 0 | <1 | Printed nothing: Chromium was already cached, so nothing was downloaded |
| 12 | Tests | `npm test` | 0 | 569 | 978/978 unit tests passed. Browser tests: 115 PASS direct and 115 PASS relay, 0 FAIL |
| 13 | Units | `node scripts/systemd/install.mjs --to /tmp/fresh-factory/units` | 0 | <1 | Wrote the 4 units and printed `checkout /tmp/fresh-factory/heap, node ~/.nvm/versions/node/v25.2.1/bin/node` |
| 14 | Verify units | `systemd-analyze --user verify /tmp/fresh-factory/units/*.service` (and `*.timer`) | 0 | 1 | No warnings. This checks the files offline and loads nothing into the running manager |
| 15 | Load units | `systemctl --user daemon-reload` and `enable --now …` | - | - | Not run, on purpose: a live factory runs on this machine |
| 16 | Intake dry run | `QODO_DRY_RUN=1 QODO_STATE=/tmp/fresh-factory/state QODO_MAIN=/tmp/fresh-factory/heap node scripts/intake.mjs` (5 min limit) | 0 | 3 | `DRY RUN: 1 open ticket(s) labelled triage`, `DRY RUN would run the wisdom agent on #252`, `DRY RUN would run the scorer agent on #252` |
| 17 | Build-lane dry run | same env, `node scripts/agent-watch.mjs` (5 min limit) | 0 | 3 | Printed nothing. No ticket was `agent-working`, `ready-for-agent`, `agent-done` or `agent-needs-help` with a run in my empty state, and all 8 labels already exist, so there was nothing to log (Gap 4) |
| 18 | Refusal check | `QODO_DRY_RUN=1` without `QODO_STATE` | - | - | Not run: my safety rules forbid any factory run without its own state folder. **(outside the README)** Read it in the code instead: both scripts `process.exit(2)` before their first `mkdirSync` (`intake.mjs` line 26, `agent-watch.mjs` line 55) |

Before step 17 I read how `agent-watch.mjs` handles a dry run **(outside the README)**:
- An agent run (`agent()`) throws `DRY RUN stops here` before `machineCheck()`. That means no `claude` run, no `docker image inspect` or `docker pull`, and no sandbox.
- Picking up a ticket, `/agent retry` and every Qodo wait stop with `process.exit(0)` before any worktree, `npm test`, `qodo review` or container.
- Every label, comment, push and card move goes through `write()`, which only prints in a dry run. `notify()` only prints too.
- `continueRun()`, the only path to `npm test` and `qodo review`, needs a saved run state with `phase: 'review'`. An empty `QODO_STATE` has none.
- `WORK` is `$QODO_STATE/work` in a dry run, so `~/qodo-agent` isn't used. The state, logs, lock, `sandbox.sh`, `bin/` and `agent-settings.json` all go under `QODO_STATE`.

## The units the installer wrote

- The two `.service` files now use `WorkingDirectory=/tmp/fresh-factory/heap` and add `Environment=QODO_MAIN=/tmp/fresh-factory/heap`. `git -C /tmp/fresh-factory/heap fetch/archive …` and the `PATH` and `ExecStart` both use `~/.nvm/versions/node/v25.2.1/bin`, the folder of the `node` I ran the installer with.
- No `%h/qodo-hack-2026` is left. The two `.timer` files are byte-for-byte the committed ones.
- They still read `EnvironmentFile=-%h/.config/qodo-agent/env` and use `%h/.local/state/qodo-agent` for state, as the README says.
- The installer removes a symlink before writing, so it never writes through a `systemctl link` into another checkout. With `--to /tmp/…` it wrote only there.

## What the runs touched

- My dry runs wrote only into `/tmp/fresh-factory/state` (`events.log`, `intake.lock`, `run.lock`, `labels-ok`, `logs/`, `work/`, `bin/{node,npm,npx,qodo}`, `sandbox.sh`, `agent-settings.json`) and into the clone's own `.git` (`FETCH_HEAD` and objects, from intake's `git fetch`). Afterwards the clone's `git status` was clean and it had no worktrees left.
- A `find` over `~` for files changed in the two dry-run windows (23:16:00–23:16:05 and 23:16:47–23:16:52 UTC) found only those files, plus `~/.toolbox/creds/telemetry-jwt.txt`, a toolbox token refresh that isn't a factory file.
- `~/.local/state/qodo-agent`: same 423 entries before and after. The ones that changed match the live timers, not my runs: `logs/252-intake-scorer.log` at 23:16:23 (the live intake, whose `events.log` says "scorer agent ended" at 23:16:23), `scripts.tar`, `sandbox.sh`, `bin/*` and `agent-settings.json` at 23:20:50 (the live `qodo-agent.timer` fired at 23:20:47), `intake-scripts.tar` and `intake/` at 23:21:22, and `events.log` plus `logs/252-intake-wisdom.log` at 23:22:50. Every `events.log` line since 23:12:49 is the live intake checking #252. None is mine: my intake line went to `/tmp/fresh-factory/state/events.log`.
- `~/qodo-agent`: only the folder itself changed since 23:12:49, at 23:23:21. That's when the live intake removed `intake-252` ("scorer agent ended" at 23:23:21). My before snapshot of this folder was lost (a script slip: both folders are named `qodo-agent`, so one listing overwrote the other), so this check uses `find -newermt <start>` instead of a before/after diff.
- `~/.config/systemd/user`: an `ls` before and after is identical.

## npm test

- Unit (`node --test`): `tests 978`, `pass 978`, `fail 0`, `cancelled 0`, `skipped 0`, 116 s.
- Browsers: 115 PASS direct and 115 PASS relay, 0 FAIL. Both runs ended with `PASS no page reached Supabase and the stand-in saw no problem (none)`.
- Noise, as before: 4 lines like `bad key from …` and `download failed …` from bad-input tests that pass on purpose.

## The old gaps

| Old gap | Now |
|---|---|
| 1. Units hard-code `~/qodo-hack-2026` and nvm Node v25.2.1 | Fixed: the installer writes them with this folder and this node. The README also says the factory runs `origin/main`'s scripts, not the working tree |
| 2. No Node version | Fixed: "Node.js 24 or newer" (there's still no `engines` field in `package.json`) |
| 3. Config file not mentioned | Fixed: `env` (`PATH=…`) and `local.json` (`settingsKeys`, `denyDirs`, `passEnv`) are described |
| 4. Dry run not safe or not fully documented | Fixed: both scripts refuse a dry run without `QODO_STATE`, and its work folders stay under `QODO_STATE`. The README gives the full commands |
| 5. A dry run with no work prints nothing | Fixed for intake (it prints the triage count). Still true for the build lane (Gap 4 below) |
| 6. No way to check logins | Fixed: `gh auth status`, `claude -p "say ok"`, `qodo whoami` all worked |
| 7. Repo and access not stated | Fixed: write access, Qodo installed, the ruleset, and the repo name fixed in the scripts |
| 8. Playwright on a bare machine | Addressed in the README (`--with-deps`, and the "Fresh setup" workflow in Actions). Not tested here: Chromium was cached |
| 9. Where events go | Covered: a dry run prints to the terminal |
| 10. `qodo-board.timer` not listed | Fixed: the README says it isn't part of the factory |

## Gaps

1. **Until PR #263 is merged, a clone in another folder still runs against `~/qodo-hack-2026`.** **(outside the README)** The units run the scripts as merged on `origin/main`, as the README says, and on `main` both scripts still hard-code `MAIN = join(homedir(), 'qodo-hack-2026')` and ignore `QODO_MAIN`. So the installed units fetch and unpack from the right clone, but the scripts they run then use `~/qodo-hack-2026` for `git worktree add`, `ls-remote` and `node_modules`. Expected, not seen (I didn't load the units): with no `~/qodo-hack-2026`, every tick fails at its first git call. With one present, it builds from that other checkout. This fixes itself when #263 merges. Until then, the README on this branch says something `main` can't do yet.
2. **`qodo` is run by full path, not from `PATH`, and the README doesn't say so.** **(outside the README)** `scripts/qodo-gate.mjs` uses `QODO_BIN = process.env.QODO_BIN || ~/.local/bin/qodo` for the gate, the local review and the agent's `bin/qodo`. The README says to list qodo's folder in `~/.config/qodo-agent/env`, but the scripts don't use that for qodo. On this machine qodo is at `~/.local/bin/qodo`, so it works. A qodo installed anywhere else needs `QODO_BIN=…` in the env file, which isn't documented. A related point I couldn't settle: the env file's `PATH` replaces the unit's `PATH`, which had node's folder in it, and the README's list (gh, claude, qodo, docker) leaves out node. The live machine's env `PATH` does include node's folder and doesn't include qodo's.
3. **A build-lane rehearsal with an empty state would report a live run as crashed.** **(outside the README)** If any ticket is labelled `agent-working`, `agent-watch.mjs` looks up its run in `QODO_STATE`, finds nothing and says "Found #N labelled agent-working with no run in progress … A run probably crashed", then prints that it would label the ticket `agent-needs-help` and comment. In a dry run nothing is written, but on a machine where the real factory is mid-build that output is misleading. Not seen: no ticket had `agent-working` during my run.
4. **The build-lane dry run prints nothing when there's no work.** The README says a dry run prints "how many tickets wait for intake". Intake does that now, but `agent-watch.mjs` exited 0 after 3 s with no output at all, so you can't tell it actually checked GitHub (it did: it wrote `labels-ok` after listing the labels).
5. **Minor: a rehearsal folder in `/tmp` gets a world-readable copy of some of your Claude settings.** The dry run writes `$QODO_STATE/agent-settings.json` (keys `env`, `model`, `awsCredentialExport`, `permissions`, taken from `~/.claude/settings.json` through `settingsKeys`) with mode 0644. The README's example uses `/tmp/qodo-rehearsal`. `mkdir -m 700` would keep it private on a shared machine.
6. **Minor: one factory per user.** The generated units still put state in `~/.local/state/qodo-agent`, and a real run uses `~/qodo-agent`, so a second checkout's factory on the same account would share them with the first. That's fine for the README's one-factory-per-machine setup, but it isn't said.

## Still manual

- Installing Node 24+, Docker and the three CLIs, and logging in to `gh`, `claude` and `qodo`.
- Writing `~/.config/qodo-agent/env` (and, if needed, `local.json`). Plus `QODO_BIN` if qodo isn't at `~/.local/bin/qodo` (Gap 2).
- `systemctl --user daemon-reload` and `enable --now qodo-agent.timer qodo-intake.timer` (not run here).
- Write access to the repo, with Qodo installed and the `protect main` ruleset in place.
- Writing tickets and labelling them `triage`, answering the Decisions issue, and merging.
- Checks on real devices and against the live room server (`npm run test:browsers:live`, which uses Supabase quota).
- Changes to the factory itself, by hand in your own PRs.

## Verdict

From the README alone, the setup worked in a clone outside `~/qodo-hack-2026`. Every command it lists that I was allowed to run exited 0:
- the three login checks
- `npm install`, `npx playwright install chromium` and `npm test` (978/978 unit tests, 230/230 browser checks, 9.5 minutes)
- the installer, whose units point at `/tmp/fresh-factory/heap` and this `node`, and pass `systemd-analyze verify`
- both dry runs, which wrote only under `QODO_STATE` and the clone

The old blocker (hard-coded paths and Node) is gone, and so are most of the other old gaps. What's left:
- One real catch that fixes itself when #263 merges: the units run `main`'s scripts, which still ignore `QODO_MAIN` (Gap 1).
- One undocumented setting for anyone whose qodo isn't at `~/.local/bin/qodo` (Gap 2).
- Two weak spots in the rehearsal's output (Gaps 3 and 4).
