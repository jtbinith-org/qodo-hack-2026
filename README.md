# heap

<p align="center"><img src="docs/img/heap-wordmark.gif" alt="Four screens slide together and spell heap, one letter each; the a is heap's own glyph and bounces when the pointer taps it" width="720"></p>

Share photos and videos side by side between phones, tablets and laptops in the same room. heap runs in the browser, with no app and no account: put the screens together and drag a photo across the seam.

[Open heap](https://jtbinith.github.io/qodo-hack-2026/heap/) • [Try the demo](https://jtbinith.github.io/qodo-hack-2026/heap/?demo) • [Gallery](#gallery) • [The software factory](#the-software-factory) • [Docs](#docs)

## Quick Start

Open [heap](https://jtbinith.github.io/qodo-hack-2026/heap/) on two devices. One taps Start a heap; the other scans its QR code or types the 10-letter heap code. Put the screens side by side and tap the edges that face each other. The two screens are now one table and a photo dragged over the seam lands on the other screen.

To try it on one device, open [the demo](https://jtbinith.github.io/qodo-hack-2026/heap/?demo): a pretend second screen on the same page, where nothing is sent.

## Gallery

<details>
<summary>Screenshots: the demo, the map and four joined screens</summary>

<table>
<tr><td width="50%" valign="top"><img src="docs/img/gallery/home.jpg" alt="The home page: start a heap, join with a code or try the demo"><br><sub>The home page: start a heap, join with a code or try the demo</sub></td><td width="50%" valign="top"><img src="docs/img/gallery/00-join.jpg" alt="Sam's phone joins my screen"><br><sub>Sam's phone joins my screen</sub></td></tr>
<tr><td width="50%" valign="top"><img src="docs/img/gallery/01-arrive.jpg" alt="A photo arrives: sealed, checked and with its details removed"><br><sub>A photo arrives: sealed, checked and with its details removed</sub></td><td width="50%" valign="top"><img src="docs/img/gallery/03-drag.jpg" alt="I drag a photo from my stack onto Sam's phone"><br><sub>I drag a photo from my stack onto Sam's phone</sub></td></tr>
<tr><td width="50%" valign="top"><img src="docs/img/gallery/map.jpg" alt="The map: four screens in one heap. Drag a screen next to another to move it"><br><sub>The map: four screens in one heap. Drag a screen next to another to move it</sub></td><td width="50%" valign="top"><img src="docs/img/gallery/all-photos.jpg" alt="All photos: everyone's photos in one place, each marked with whose it is. Tap to pick"><br><sub>All photos: everyone's photos in one place, each marked with whose it is. Tap to pick</sub></td></tr>
<tr><td width="50%" valign="top"><img src="docs/img/gallery/06-list.jpg" alt="Decks as a list, for large text or a screen reader"><br><sub>Decks as a list, for large text or a screen reader</sub></td><td width="50%" valign="top"><img src="docs/img/gallery/07-leave.jpg" alt="Leave and clear: nothing stays on this device"><br><sub>Leave and clear: nothing stays on this device</sub></td></tr>
</table>

</details>

## Features

- Joining screens: each person taps the edge that faces the other and up to 15 devices (the limit in `web/check.js`) share one table.
- Moving photos: drag or flick a photo over the seam and it lands on the next screen. Send to… does the same from a menu, for screens that aren't joined.
- Save all: every photo in the heap in one tap, through the share sheet or as downloads where the browser can't share files.
- Invite: a QR code and a link, plus a second QR code that adds your own other device without asking the host.
- Letting people in: the host approves each new device or lets everyone in.
- Check words: both screens show four words worked out from their keys. If they match, nobody is in the middle, the room server included.
- Photos keep their place and camera details only if Keep photo details is on: JPEG photos have them removed before sharing.
- Files up to 200 MB. Programs and scripts can't be shared and a pasted link is shown as plain text until someone taps it.
- Ending a heap: the host ends it for everyone, people get 5 minutes to save what they haven't saved and nothing is kept after that.
- Decks as a list and keyboard shortcuts, for large text, screen readers and keyboard use.

## How it works

- The room server is Supabase Realtime (`web/net.js`): who is in the heap, the shared clock and which screens are joined.
- A message meant for one device goes to that device's own inbox channel, not to the whole heap (`web/net.js`).
- Photos and files go device to device over WebRTC (`web/peers.js`). When a network blocks that, they go through the room server sealed end to end with ECDH P-256, HKDF and AES-256-GCM (`web/seal.js`).
- Two devices can compare four check words made from both public keys, so a room server that swapped the keys would show different words (`web/seal.js`).
- Everything received from another device is checked before it is used (`web/check.js`) and a file is kept only if it matches its fingerprint.
- `web/layout.js` works out where each screen sits on the shared table. `web/strip.js` removes details from JPEG photos.

## Limitations

- At most 15 devices in a heap: it keeps the free room server's 200 connections enough for several heaps at once (`web/check.js`).
- Files are held in memory while they arrive, up to 200 MB each (`web/check.js`).
- HEIC, PNG, WebP and video are sent with their details. The sender sees "details not removed" before sharing.
- Files from other devices are checked for size and fingerprint, not for what they contain.
- Test with your own photos only.

## Privacy

heap has no analytics or tracking. The room server (Supabase) sees each device's name, the heap code, who is in which heap and when. It also sees sealed bytes when a transfer goes through it. It never sees a photo in readable form and nothing is stored on a server.

## The software factory

Most of heap is built by an unattended factory on my laptop: I write and label tickets, it checks, builds and reviews them and I merge.

<p align="center"><img src="docs/img/factory.png" alt="The factory's two lanes: intake checks each ticket against the code with Codebase Wisdom and two blind scorers, asks me only the questions on its must-ask list (what users see, accessibility, security or privacy, data loss, anything hard to undo, quota, message format, a PRD conflict, scope) in the Decisions issue and decides the rest; the build lane's agent writes tests first, the runner proves each test commit fails on its own, then Qodo's local review, a scope check, Qodo's PR review, a blind review and qodo-gate with CI come before I merge. Arnica and Checkly run after the merge and what they find becomes a new ticket." width="900"></p>

1. Intake (`scripts/intake.mjs`, every 5 minutes) checks every ticket labelled `triage` before any code. Codebase Wisdom checks what the ticket says about the code and the runner checks every quote. Two scorers rate it on a rubric from SWE-bench Verified. Questions on the must-ask list (AGENTS.md rule 8: what users see, accessibility, security or privacy, heap's security rules, data loss, anything hard to undo, money or quota, message format, a PRD conflict, scope or past decisions) go to one Decisions issue with a recommended answer to tick and the factory decides and logs the rest. A ready ticket gets `ready-for-agent`.
2. The build lane (`scripts/agent-watch.mjs`, every 5 minutes) works one ticket at a time, in its own worktree and branch. A Claude Code agent works it with the `work-ticket` skill, tests first. It has no GitHub access and the code it writes runs only in a throwaway container.
3. Before the push: `npm test`, each `test:` commit proven to fail on its own, the device check for website and sharing tickets and Qodo's review of the unpushed commits.
4. On the PR: Qodo's review, then a blind review that never sees Qodo's findings. Every High or Medium is fixed test first or disputed with evidence.
5. The gate: `qodo-gate` (`scripts/qodo-gate.mjs`) and CI's `npm test` are required by the `protect main` ruleset. Only I merge.

Anything a run finds outside its ticket becomes a `found-by: factory` ticket, which waits until I label it `triage`.

<details>
<summary>The same flow as a diagram GitHub draws</summary>

```mermaid
flowchart TD
  T[I write a short ticket and label it triage] --> W
  subgraph Intake[Intake lane, read only]
    W[Codebase Wisdom: every claim checked against main] --> S[Two blind scorers: SWE-bench Verified rubric]
    S -->|needs a fix| F[I fix the ticket]
    S -->|a must-ask question| Q[Decisions issue: I tick or /decide]
    S -->|anything else| L[Decided and logged as D-n]
    F --> W
    Q --> W
  end
  S -->|ready| A
  subgraph Build[Build lane, one ticket at a time]
    A[Agent with the work-ticket skill: tests first] --> R[Runner: npm test, each test commit proven red]
    R --> DC[Device check for website and sharing tickets]
    DC --> LR[Qodo's local review before the push]
    LR -->|High or Medium| SC[Scope check: repro on the branch and on main]
    SC -->|the branch's| A
    SC -->|on main too| FB[found-by: factory ticket]
    LR --> PR[Qodo's PR review]
    SC -->|clean or disputed| PR
    PR --> BR[Blind review: never sees Qodo's findings]
    BR --> G[qodo-gate and CI, both required]
  end
  G --> M[I merge]
  M --> AR[Arnica scans a fork of main] --> AF[I read the findings]
  M --> CK[Checkly opens the live site every hour] -->|fails| EM[Email to me]
  AF -->|a real one| T
  EM --> T
  FB -->|I label it triage| T
```

</details>

### Qodo in the factory

- Codebase Wisdom (`qodo read`, through the `qodo-codebase-wisdom` skill) checks every statement a ticket makes about the code, before any code is written.
- Qodo's local review (`qodo review`, through the `qodo-review` skill) runs on the unpushed commits before every push, so most findings are fixed before the PR exists.
- Qodo's PR review runs on every push. The runner reads its findings through `qodo-review-resolver` and decides from them, never from scraped comments.
- `qodo-gate` (`scripts/qodo-gate.mjs`) posts the gate as a required status: no open High or Medium and a complete review of the head.
- Qodo reviews against the rules in [AGENTS.md](AGENTS.md), which grew from the causes of its own earlier findings.

### Run the factory

Before the first run, once per machine:

- Linux with user systemd and Docker running (the agent's code runs in a throwaway container).
- Node.js 24 or newer (CI uses 24, my laptop 25). Any install works: the installer below uses the `node` you run it with.
- Logged-in CLIs. Check each one:
  - `gh auth status`
  - `claude -p "say ok"` (it needs whatever credentials it normally uses, here an AWS credential command in `~/.claude/settings.json`)
  - `qodo whoami`
- `~/.config/qodo-agent/env` with one line, `PATH=…`, listing the folders of `gh`, `claude`, `qodo` and `docker` (systemd doesn't read your shell's PATH). Optional: `~/.config/qodo-agent/local.json` with `settingsKeys`, `denyDirs` and `passEnv`, the extra settings keys, folders to hide and environment variables to pass to the agent.
- On GitHub: write access to `jtbinith/qodo-hack-2026` (the factory's repo name is fixed in `scripts/agent-watch.mjs` and `scripts/intake.mjs`), Qodo installed on it and a ruleset on `main` that requires the `npm test` and `qodo-gate` checks. The labels and the Decisions issue (#224) are already there.

`npm test` and the browser download work on a clean machine: the "Fresh setup from the README" workflow in Actions runs the first three commands on a new GitHub machine. On a bare Linux machine, use `npx playwright install --with-deps chromium` to get the system libraries too.

```sh
npm install
npx playwright install chromium
npm test                                 # unit tests, then the browser tests against a local room-server stand-in
node scripts/systemd/install.mjs         # writes the units with this folder and this node to ~/.config/systemd/user
systemctl --user daemon-reload
systemctl --user enable --now qodo-agent.timer qodo-intake.timer
```

The committed units (`scripts/systemd/*.service` and their timers) keep my laptop's paths (`~/qodo-hack-2026`, nvm's Node v25.2.1); the installer writes copies with yours and tells the scripts where the checkout is (`QODO_MAIN`). Each tick runs the scripts as merged on `origin/main`, unpacked into `~/.local/state/qodo-agent`, not your working tree, so a local edit to `scripts/` changes nothing until it's merged.

The installer accepts a folder whose path has only letters, digits and `. _ / + @ -`, because systemd and `sh` would split anything else. It's one factory per user: the state, work folder and timers live in your home folder. The scripts call `qodo` at `~/.local/bin/qodo`; set `QODO_BIN` in `~/.config/qodo-agent/env` if yours is elsewhere.

Then label a ticket `triage`. Progress is in `~/.local/state/qodo-agent/events.log`.

To rehearse without touching GitHub, give a dry run its own state folder (both scripts refuse a dry run without one). It prints every GitHub write it would make and how many tickets wait for intake to the terminal. The build lane's dry run prints nothing when it has no work:

```sh
mkdir -m 700 /tmp/qodo-rehearsal     # private: it gets a copy of some of your Claude settings
QODO_DRY_RUN=1 QODO_STATE=/tmp/qodo-rehearsal QODO_MAIN="$PWD" node scripts/intake.mjs
QODO_DRY_RUN=1 QODO_STATE=/tmp/qodo-rehearsal QODO_MAIN="$PWD" node scripts/agent-watch.mjs
```

A dry run keeps its work folders under `QODO_STATE` too, so it never touches a live build. My board sync (a separate qodo-board timer) isn't part of the factory and isn't in the repo.

### Still manual

- Answering must-ask questions in the Decisions issue and merging.
- Checks on real devices (phones, other browsers) and against the live room server: they stay unticked in the PR for me.
- Changes to the factory itself (`scripts/`, `.github/`, `.claude/`, `AGENTS.md`): agents may not edit them, so I make them in my own PRs.

## Testing

```sh
npm test                    # unit tests, then two browsers direct and over the relay, on a local room-server stand-in
npm run test:browsers:live  # the same browser tests against the real room server
```

`npm test` uses no Supabase quota. The live run does, so it runs by hand, once before merging a change to joining or transfer. What each test covers is in [docs/TESTING.md](docs/TESTING.md).

## Docs

- [PRD](docs/PRD.md): what heap should do and why
- [Architecture](docs/ARCHITECTURE.md): how it's built and every message between devices
- [Threat model](docs/THREAT-MODEL.md): how it could be attacked
- [Testing](docs/TESTING.md): how it's tested
- Coding-agent instructions: [AGENTS.md](AGENTS.md)
- Evidence: [the proof run](evidence/proof-run/README.md) behind my final post's numbers and [the fresh setup log](evidence/fresh-setup/log.md)

Built for the [Qodo hackathon](https://hackathon.qodo.ai). This repo started as a different project (Polywogs); its history is kept.

Uses [supabase-js](https://github.com/supabase/supabase-js), [exifr](https://github.com/MikeKovarik/exifr), [hash-wasm](https://github.com/Daninet/hash-wasm) and [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT), in `web/vendor/`, [three.js](https://github.com/mrdoob/three.js) (MIT) for the home page's 3D scenes, in `web/scenes/vendor/` and the Schibsted Grotesk and Anton fonts, in `web/vendor/fonts/` with their licences.

## Daily hackathon posts

My post for each challenge of the [Qodo hackathon](https://hackathon.qodo.ai), in order:

1. [Your factory’s first delivery](https://github.com/qodo-hackathon/software-factory-hackathon/discussions/2#discussioncomment-19539074)
2. [Your factory, your rules](https://github.com/qodo-hackathon/software-factory-hackathon/discussions/4#discussioncomment-19550238)
3. [Connect your factory to the backlog](https://github.com/qodo-hackathon/software-factory-hackathon/discussions/5#discussioncomment-19565149)
4. [Automate your factory’s first job](https://github.com/qodo-hackathon/software-factory-hackathon/discussions/6#discussioncomment-19605829)
5. [Make your factory self-improve](https://github.com/qodo-hackathon/software-factory-hackathon/discussions/7#discussioncomment-19681247)
6. [Ask your codebase before you build](https://github.com/qodo-hackathon/software-factory-hackathon/discussions/8#discussioncomment-19711246)
7. [Close the feedback loop](https://github.com/qodo-hackathon/software-factory-hackathon/discussions/9#discussioncomment-19730730)
8. [Review before you commit](https://github.com/qodo-hackathon/software-factory-hackathon/discussions/10#discussioncomment-19800746)
9. [Set up quality gates](https://github.com/qodo-hackathon/software-factory-hackathon/discussions/11#discussioncomment-19812996)
10. [Factory with verification](https://github.com/qodo-hackathon/software-factory-hackathon/discussions/12#discussioncomment-19835484)
11. [Make the reviewer yours](https://github.com/qodo-hackathon/software-factory-hackathon/discussions/13#discussioncomment-19838724)
12. [Give your factory the full picture](https://github.com/qodo-hackathon/software-factory-hackathon/discussions/14#discussioncomment-19861784)
13. [Teach your factory a new skill](https://github.com/qodo-hackathon/software-factory-hackathon/discussions/15#discussioncomment-19932350)
14. [Turn your quality gate into a workflow](https://github.com/qodo-hackathon/software-factory-hackathon/discussions/16#discussioncomment-20007532)
15. [Show your factory](https://github.com/qodo-hackathon/software-factory-hackathon/discussions/17#discussioncomment-20007807)
16. [Scan your repo with Arnica](https://github.com/qodo-hackathon/software-factory-hackathon/discussions/18#discussioncomment-20007881)
17. [What did your agent decide?](https://github.com/qodo-hackathon/software-factory-hackathon/discussions/19#discussioncomment-20009573)
18. [Turn a red build into useful feedback](https://github.com/qodo-hackathon/software-factory-hackathon/discussions/20#discussioncomment-20010499)
19. [What is your factory learning?](https://github.com/qodo-hackathon/software-factory-hackathon/discussions/21#discussioncomment-20011403)
20. [Monitor your factory’s output](https://github.com/qodo-hackathon/software-factory-hackathon/discussions/22#discussioncomment-20011713)
21. [Final submission: the final 3 days](https://github.com/qodo-hackathon/software-factory-hackathon/discussions/23#discussioncomment-20094324)

## License

[MIT](LICENSE)
