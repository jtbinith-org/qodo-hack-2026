# Fresh-setup test of the README

- Repo: `jtbinith/qodo-hack-2026`, branch `readme-factory`, commit `d76c4d6`
- Clone: `/tmp/fresh-setup-1796232231/repo` (new, empty folder), run on 2026-12-02 (UTC)
- Machine: Linux, Node v25.2.1 (nvm), npm 11.12.1, Playwright 1.64.1
- Only `README.md` was followed. The two places where I looked past it are marked **(outside the README)**.

## Steps

| # | Step | Command | Exit | Time (s) | Result |
|---|------|---------|------|----------|--------|
| 1 | Clone | `git clone https://github.com/jtbinith/qodo-hack-2026 repo` | 0 | 2 | Cloned |
| 2 | Check out | `git checkout d76c4d6` | 0 | <1 | Detached HEAD at d76c4d6 |
| 3 | Install | `npm install` | 0 | 1 | Added 2 packages, 0 vulnerabilities |
| 4 | Browser | `npx playwright install chromium` | 0 | <1 | Nothing printed. Chromium 1248 was already in `~/.cache/ms-playwright`, so nothing was downloaded |
| 5 | Tests | `npm test` (20 min limit) | 0 | 567 | 967/967 unit tests passed. The browser tests passed 112 + 112 (direct and relay), 0 failed |
| 6 | Testing section | `npm test` | - | - | Same command as step 5, not run again |
| 7 | systemd | `systemctl --user --version` | 0 | <1 | systemd 255. `is-system-running` says `running` |
| 8 | Unit files | check `scripts/systemd/{qodo-agent,qodo-intake}.{service,timer}` | - | - | All 4 exist. They hard-code `~/qodo-hack-2026` and `~/.nvm/versions/node/v25.2.1` (Gap 1) |
| 9 | gh | `gh auth status` | 0 | 1 | gh 2.45.0, logged in: yes |
| 10 | claude | `claude --version` | 0 | <1 | 2.1.330.1791. Logged in: not shown by `--version` (Gap 6) |
| 11 | qodo | `qodo --version` | 0 | 2 | 2.8.0. Logged in: not shown by `--version` (Gap 6) |
| 12 | Docker | `docker info --format '{{.ServerVersion}}'` | 0 | <1 | Server 29.1.3, daemon is running |
| 13 | Factory loop | `systemctl --user link/enable` loop | - | - | Not run, on purpose: a real factory already runs on this machine |
| 14 | Dry run | `QODO_DRY_RUN=1 QODO_STATE=<tmp>/state node scripts/intake.mjs` (5 min limit) | 0 | 2 | Ran without printing anything. 0 "DRY RUN would …" lines. Nothing real was written (see below) |

Step 13 was never run. `scripts/agent-watch.mjs` was never run. `npm run test:browsers:live` was never run.

## npm test

- Unit (`node --test`): `tests 967`, `pass 967`, `fail 0`, `cancelled 0`, `skipped 0`. Took 116 s.
- Browsers (`tests/two-browser.mjs`, then `--relay`): 112 PASS in each run, 224 in total, 0 FAIL. Both runs ended with `PASS no page reached Supabase and the stand-in saw no problem (none)`.
- Failing tests: none.
- Noise: the log shows lines like `bad key from e Error: bad public key` and `download failed r1.jpg Error: blocked`, with stack traces. These come from tests that pass on purpose (bad-input cases), but a newcomer could read them as failures.

## The dry-run claim

- `scripts/intake.mjs` ran, exited 0 after 2 s and printed nothing.
- Nothing was printed because no open issue has the `triage` label (`gh issue list --label triage` returns nothing), so intake had no work and nothing to write. That means this run did not test the claim "QODO_DRY_RUN=1 logs every GitHub write instead of making it" either way.
- **(outside the README)** `grep` shows `scripts/intake.mjs` does use the flag: `const write = (what, fn) => { if (!DRY) return fn(); console.log(\`DRY RUN would ${what}\`) ... }`, and it skips running agents in a dry run. The "DRY RUN would …" lines go to stdout, not to `events.log`.
- What was written: in my state folder, only `intake.lock` and an empty `logs/`. The clone's `git status` stayed clean. No issue events or comments appeared in the repo after my run (the newest ones were from 17:18 UTC, and my run was at 17:26 UTC). The only file in `~/.local/state/qodo-agent` that changed was `intake-scripts.tar`, at 17:26:15. That was the real `qodo-intake.timer`, which fired at 17:26:13, not my run.

## Gaps

1. **The unit files only work from `~/qodo-hack-2026` with nvm Node v25.2.1.** The README links them from `"$PWD/scripts/systemd/…"`, which suggests any checkout works. But the `.service` files hard-code `WorkingDirectory=%h/qodo-hack-2026`, `git -C %h/qodo-hack-2026 fetch/archive …` and `ExecStart=%h/.nvm/versions/node/v25.2.1/bin/node …`. What a newcomer would see:
   - Expected, not seen (I didn't run the loop): with a clone anywhere else, the services fail at `ExecStartPre` (`git -C ~/qodo-hack-2026` says "cannot change to … No such file or directory"), or they quietly run against a different checkout that happens to be at `~/qodo-hack-2026`.
   - Expected, not seen: with any other Node install, `ExecStart` fails with status 203/EXEC.
   - The README doesn't say the factory runs the scripts from `origin/main`, unpacked into `~/.local/state/qodo-agent`, not from your working tree. So editing `scripts/` locally changes nothing until it's merged.
2. **No Node version is given.** The README says "Node.js" and `package.json` has no `engines` field, yet the units need exactly v25.2.1 under nvm.
3. **The config file isn't mentioned.** Both services read `EnvironmentFile=-%h/.config/qodo-agent/env`, and this machine also has `~/.config/qodo-agent/local.json`. The README mentions neither. I didn't read them (they may hold secrets), so I can't say what they need to contain. A newcomer would get the factory's defaults without knowing these files exist.
4. **`QODO_DRY_RUN=1` on its own isn't safe for intake, and the README doesn't say so.** **(outside the README)** `agent-watch.mjs` refuses a dry run without `QODO_STATE` (exit 2: "A dry run needs QODO_STATE pointing at a copy of the state…"). `intake.mjs` has no such check, so `QODO_DRY_RUN=1 node scripts/intake.mjs` uses the live `~/.local/state/qodo-agent` (lock, logs, retries). Even with `QODO_STATE` set, both scripts use `~/qodo-agent` as their work folder (intake makes `intake-<n>` folders there), and that folder is shared with a running factory. The README should give the full dry-run command, with `QODO_STATE`.
5. **There's no way to see that a dry run did anything.** With no `triage` tickets, intake exits 0 and prints nothing: no "0 tickets" line and no "nothing to do". To actually rehearse the dry run you'd need a ticket labelled `triage`, and adding that label is itself a GitHub write. The README doesn't say how to rehearse safely.
6. **The README doesn't say how to check you're logged in.** It requires "logged-in `gh`, `claude` and `qodo` CLIs", but only `gh auth status` reports a login. `claude --version` and `qodo --version` only show versions, so a newcomer can't confirm the login part until a run fails.
7. **The README doesn't say which repo the factory runs on, or what access it needs.** It needs write access to `jtbinith/qodo-hack-2026` (labels like `triage` and `ready-for-agent`, the "Decisions needed (intake lane)" issue #224), Qodo installed on the repo for the PR review and `qodo-gate`, and the `protect main` ruleset. A fork has none of these.
8. **Playwright on a really new machine wasn't tested.** Chromium was already cached, so `npx playwright install chromium` did nothing here. On a clean Linux machine it downloads a browser and may also need system libraries (`npx playwright install --with-deps chromium`). I couldn't check this.
9. **Minor: where events go.** The README says progress goes to `~/.local/state/qodo-agent/events.log`. With `QODO_STATE` set, it goes to `$QODO_STATE/events.log`. Dry-run lines go to stdout.
10. **Minor: the real factory has a unit the README doesn't list.** This machine also runs `qodo-board.timer`, which isn't in `scripts/systemd/` and isn't in the README.

## Still manual

These are things a person has to do that no command in the README does:

- Install Node (v25.2.1 through nvm, at the path the units expect) and Docker, and log in to `gh`, `claude` and `qodo`.
- Put the checkout at exactly `~/qodo-hack-2026`, or edit the unit files.
- Create `~/.config/qodo-agent/env` (and `local.json`). What goes in them isn't documented.
- Get write access to the GitHub repo, with Qodo installed on it and the `protect main` ruleset in place.
- Write tickets and label them `triage`, the only way to start the factory.
- Answer must-ask questions in the Decisions issue, and merge.
- Do the checks on real devices and other browsers, and run `npm run test:browsers:live` (it uses paid Supabase quota) before merging a change to joining or transfer.
- Make changes to the factory itself (`scripts/`, `.github/`, `.claude/`, `AGENTS.md`) by hand in your own PRs.
- Read the Arnica findings and the Checkly emails, and turn the real ones into tickets.

## Verdict

It doesn't work from a clean clone, because the factory's unit files hard-code `~/qodo-hack-2026` and `~/.nvm/versions/node/v25.2.1`, and the config file they read isn't documented. The build-and-test half does work from a clean clone: `npm install`, `npx playwright install chromium` and `npm test` all exited 0 (967/967 unit tests, 224/224 browser checks, in 9.5 minutes). The dry-run claim couldn't be tested, because no tickets were waiting for intake.
