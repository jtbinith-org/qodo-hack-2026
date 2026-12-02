# qodo-hack-2026

Share photos and videos between any devices in the same room, in the browser. No app, no account. Files, links and text are planned (see the PRD).

Devices join a room with a code and their screens join into one shared space. Photos appear as prints that everyone can see. You drag the ones you want onto your own screen to get the full file.

Live: https://jtbinith.github.io/qodo-hack-2026/heap/

## How it works

- Rooms, screen joins and the shared clock run over Supabase Realtime (`web/net.js`, `web/layout.js`).
- Files go device to device over WebRTC. If the network blocks that, they go through the room server, end-to-end encrypted (`web/peers.js`, `web/seal.js`).
- Everything received from other devices is checked before use (`web/check.js`).

## Limits

- The room server could swap encryption keys (an active attack). There is no check for this yet.
- Anyone with the room code can join the room.
- **Photos keep their location and camera details.** Anyone in the room can read them from the file. Removing them is planned (S6). Don't share photos whose location you want to keep private.
- Test with your own photos only.

## The software factory

Most of heap is built by an unattended factory on my laptop: I write and label tickets, it builds and reviews them, and I merge.

### How it works
1. **Intake** (`scripts/intake.mjs`, every 5 minutes): every ticket labelled `triage` is checked before any code. Codebase Wisdom checks what the ticket says about the code (the runner checks every quote), and two scorers rate it on a rubric from SWE-bench Verified. Questions on the must-ask list (AGENTS.md rule 8) go to one Decisions issue, with a recommended answer to tick. Everything else the factory decides and logs. A ready ticket gets `ready-for-agent`.
2. **Build** (`scripts/agent-watch.mjs`, every 5 minutes): one ticket at a time, in its own worktree and branch. A Claude Code agent works it with the `work-ticket` skill: tests first, then the code. It has no GitHub access, and the code it writes runs only in a throwaway container.
3. **Checks before the push:** `npm test`, each `test:` commit proven to fail on its own, the device check for website and sharing tickets, and Qodo's review of the unpushed commits.
4. **Checks on the PR:** Qodo's review, then a blind review that never sees Qodo's findings. Every High or Medium is fixed test first, or disputed with evidence.
5. **The gate:** `qodo-gate` (`scripts/qodo-gate.mjs`) and CI's `npm test` are required by the `protect main` ruleset. Only I merge.

Anything a run finds outside its ticket becomes a `found-by: factory` ticket, which waits until I label it `triage`.

### Run it
Linux with user systemd, Node, Docker, and logged-in `gh`, `claude` and `qodo` CLIs.
```sh
npm install
npx playwright install chromium
npm test                       # unit tests, then the browser tests against a local room-server stand-in
for u in qodo-agent qodo-intake; do
  systemctl --user link "$PWD/scripts/systemd/$u.service" "$PWD/scripts/systemd/$u.timer"
  systemctl --user enable --now "$u.timer"
done
```
Then label a ticket `triage`. Progress is in `~/.local/state/qodo-agent/events.log`. `QODO_DRY_RUN=1` logs every GitHub write instead of making it.

### Still manual
- Answering must-ask questions in the Decisions issue, and merging.
- Checks on real devices (phones, other browsers) and the live room server: they stay unticked in the PR for me.
- Changes to the factory itself (`scripts/`, `.github/`, `.claude/`, `AGENTS.md`): agents may not edit them, so I make them in my own PRs.

## Docs

- [PRD](docs/PRD.md): what it should do and why
- [Architecture](docs/ARCHITECTURE.md): how it's built
- [Threat model](docs/THREAT-MODEL.md): how it could be attacked
- [Testing](docs/TESTING.md): how it's tested

Built for the [Qodo hackathon](https://hackathon.qodo.ai). This repo started as a different project (Polywogs); its history is kept.

Uses [supabase-js](https://github.com/supabase/supabase-js), [exifr](https://github.com/MikeKovarik/exifr) and [hash-wasm](https://github.com/Daninet/hash-wasm) (MIT), in `web/vendor/`.
