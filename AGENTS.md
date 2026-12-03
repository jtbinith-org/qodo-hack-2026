# AGENTS.md

## What this is
A website for sharing photos between any devices in the same room: phones, tablets and laptops. Devices join a room. Each person taps the edge of their screen that faces the next one to join the screens into one shared space. Then they drag photos across. Files go device to device over WebRTC. When the network blocks that, they go through the room server (Supabase Realtime) end-to-end encrypted.

Every device in a room is a stranger: anyone with the room code can send anything. The code is written for that.

## Layout
| Path | What it does |
|---|---|
| `web/index.html` | The shared space: joining screens, prints, dragging, saving |
| `web/net.js` | The room: who is here, the shared clock, screen joins and the host's list of who is let in |
| `web/gate.js` | Who is in the heap: unique names, who the host has let in and full heaps (S4, S7, S19) |
| `web/layout.js` | Where each screen sits in the shared space |
| `web/peers.js` | Links between devices: direct WebRTC or the encrypted relay |
| `web/seal.js` | End-to-end encryption: ECDH P-256, HKDF, AES-256-GCM |
| `web/check.js` | Checks for everything received from another device |
| `web/strip.js` | Removes location and camera details from JPEG photos before sending (S6) |
| `web/invite.js` | Which room a page opens, the invite link and when a join has worked (S16) |
| `web/saveall.js` | Save all: the share sheet once or downloads one at a time (F13) |
| `web/map.js`, `web/map3d.js` | The map: every screen in the heap drawn to its size, in 2D or with three.js |
| `web/site.js`, `web/site.html` | heap's website, which is the app's home screen |
| `web/demo.js` | Demo mode (`?demo`, #210): a pretend second screen on the same page, with pretend room and links that pass sealed boxes inside the page. Nothing is sent |
| `tests/` | Unit tests and the two-browser test |
| `docs/` | Requirements, architecture, threat model and test plan |
| `scripts/runner-lib.mjs` | The runner's pure helpers (finding test names, red checks, `/agent` commands), unit tested in `tests/runner-lib.test.mjs` |
| `scripts/agent-watch.mjs` | Works a `ready-for-agent` ticket without anyone opening a session. A systemd timer (`scripts/systemd/`) runs it every 5 minutes |
| `scripts/intake.mjs` | The intake lane: checks every `triage` ticket before any code, on its own timer every 5 minutes |
| `scripts/qodo-gate.mjs` | The `qodo-gate` status for a PR: no open High or Medium and a complete review of the head |
| `scripts/systemd/install.mjs` | Writes the factory's systemd units with this checkout's folder and this Node |
| `scripts/room-stand-in.mjs` | A stand-in for the room server, so the browser tests and the device check use no Realtime messages |
| `scripts/group-check.mjs`, `scripts/flake-or-regression.mjs` | The runners for the `group-device-check` and `flake-or-regression` skills |

## Tickets
Short and precise, about 1,500 characters: the outcome, Given/When/Then acceptance, and only the decisions on the must-ask list (what users see, security or privacy and heap's security rules, data loss or anything hard to undo, money or quota, message format, a PRD conflict, scope). Name functions and elements, never line numbers: they move. No implementation steps. Label it `triage`: the intake lane checks it, asks me only must-ask questions in the Decisions issue and decides the rest.

## Docs
Requirements: `docs/PRD.md`. Design and message types: `docs/ARCHITECTURE.md`. Threats: `docs/THREAT-MODEL.md`. Tests: `docs/TESTING.md`. Every ticket cites its PRD ID (for example S6) and every PR names the IDs it covers. Tickets are worked with the `work-ticket` skill (`.claude/skills/work-ticket/`).

## Setup
```sh
npm install
npx playwright install chromium
npm run serve        # http://127.0.0.1:5199/ (local only)
```

To let the factory pick up tickets (Linux, user systemd), see "Run the factory" in `README.md`. In short:
```sh
node scripts/systemd/install.mjs
systemctl --user daemon-reload
systemctl --user enable --now qodo-agent.timer qodo-intake.timer
```
Then label a ticket `triage`. Progress is in `~/.local/state/qodo-agent/events.log`.

## Verify
```sh
npm run test:unit            # every tests/*.test.mjs
npm run test:browsers        # two-browser test, direct then relay, against the room server's stand-in (no internet)
npm test                     # both
npm run test:browsers:live   # the same against the real Supabase project: by hand only, once at the end of a piece of work
```
The stand-in (`scripts/room-stand-in.mjs`) uses none of the free plan's Realtime messages. Anything under `web/` that only works with it is a bug: the site has no test-only path.

## Rules
Builders follow these rules. Reviewers flag any change that breaks one, even if all tests pass.

### Security and privacy

**1. Every message from another device is checked or dropped** (the Stranger Rule)
- **Rule:** every kind of message another device can send (photos, moves, requests, file pieces, screen joins and connection setup) has a check in `web/check.js`. A message is used only after its check accepts it. If there's no check for it or the check fails, the message is dropped: never guessed at, repaired or half-used.
- **Where:** every place that reads another device's data: `onMessage` in `web/index.html`, the room handlers in `web/net.js` (presence, clock, pushes, layouts, join results, who is let in, screen moves, signals) and `onSignal` in `web/peers.js`.
- **Why:** anyone with the room code is in the room. On Day 1 most review findings were one device able to crash, flood or stall the others by sending something unexpected.
- **Breaks it:** `prints.set(m.pid, m)` straight from a message, without `validPrint(m)` first.
- **Checked by:** `tests/check.test.mjs` tests the checks themselves. `npm run test:browsers` sends malformed messages to a live device during a real transfer. In review: any handler that reads a message before its check and any new message type without one.

**2. The room server only ever sees sealed bytes** (the Deaf Relay Rule)
- **Rule:** the room server never sees photos, keys or filenames in readable form. Anything relayed is sealed with `web/seal.js` first: a fresh random IV per message, sender and receiver bound in as associated data. Secrets come from `crypto.getRandomValues`, never `Math.random`.
- **Allowed in the clear:** room codes, device ids and names, screen sizes, public keys and WebRTC setup messages. `Math.random` is fine for things that aren't secret, like where a print lands.
- **Where:** `web/peers.js`, `web/seal.js` and anything that calls `signal()`.
- **Why:** the point of the site is that nobody in the middle can look at your photos, including us.
- **Breaks it:** `signal(peer, { file: bytes })` without `seal()` first.
- **Checked by:** the relay run of `npm run test:browsers`; in review, anything sent through `signal()` that isn't sealed.

**6. Details stay out unless we can name them** (the Allowlist Rule)
- **Rule:** metadata leaves the device only as fields we have named and chosen to keep. Everything else is dropped. Today that is JFIF's and Adobe's fixed fields, the ICC colour profile and a rewritten Orientation. A file sent without being cleaned (another format or a JPEG that can't be read) shows the sender "details not removed". Filenames are not covered yet (OQ5).
- **Where:** `web/strip.js`, the picker in `web/index.html` and anything that decides what leaves the device.
- **Why:** a photo can reveal where someone lives. On Day 3 Qodo found details leaking two ways with one cause, copying by default: segments kept because of their marker. Other formats sent without a warning.
- **Breaks it:** keeping a segment because of its marker instead of its fields. `return { file }` with no warning for a format we don't clean.
- **Checked by:** `tests/strip.test.mjs` puts private bytes inside kept segments and checks JPEG, HEIC, PNG, WebP, MOV and MP4 fixtures. `npm run test:browsers` changes Keep details mid-batch in both directions (see Rule 3). In review: any segment kept because of its marker and any `return { file }` without a warning.

### Network reliability

**3. No device can hold up anyone else** (the One Slow Phone Rule)
- **Rule:** one slow, broken or hostile device must never stall anyone else. Each device's work is capped and timed out on its own. Nothing waits forever on another device. The one shared queue is the relay's pacing, which keeps the room under the server's rate limit: only frames that are ready to send go in it, never work that is waiting on a device. Decide before the first `await`. Count something as done only once it is done. A wait that gives up tells its caller. Anything counted as done is then undone so it is tried again. Limits are named constants, not loose numbers: `LIMITS` in `web/check.js` (with `holders` and the aside caps `asidePerDevice`, `asidePrints`, `asideMs`, `asideWithdrawnPerDevice` and `asideWithdrawn`), `HOLD`, `RELAY_GAP`, `SEND_TIMEOUT`, `DRAIN_CHECK` and `ICE_QUEUE` in `web/peers.js`, `MAX_BATCH`, `PER_DEV`, `DEADLINE`, `NO_MATCH_AFTER` and the inbox limits `INBOX_QUEUE`, `INBOX_BATCH`, `INBOX_BATCH_BYTES` and `INBOX_SEND_TIMEOUT` in `web/net.js`.
- **Where:** `web/peers.js` (links, keys, relay queues), `web/net.js` (pushes, layouts), transfers in `web/index.html`.
- **Why:** phones drop off Wi-Fi, lock their screens and lag. On Day 1 a single bad key could block the relay for the whole room.
- **Breaks it:** a choice read again after an `await` (#26: Keep details read per file). Work counted as done before it happened (#18: a peer marked as sent while the print could still be dropped). An error that blames the other device for a failure it didn't cause.
- **Checked by:** `tests/peers.test.mjs` (sends give up after `SEND_TIMEOUT`, a failed relay frame doesn't block the queue) and `npm run test:browsers` (a silent device times out, a print dropped while a key was late is announced again). In review: any wait without a cap or timeout, anything in the shared relay queue that waits on a device, any limit that isn't a named constant and any state counted as done before the work finished.

**4. A file is kept only if it matches its fingerprint** (the Fingerprint Rule)
- **Rule:** a received file is only kept if every piece is the expected length and the whole file matches the SHA-256 sent with its print. Otherwise it is thrown away and fetched again from someone else.
- **Where:** receiving files in `web/index.html`, piece checks in `web/check.js`.
- **Why:** a device can claim to hold a photo and send anything. On Day 1 empty pieces could be saved as a "photo".
- **Breaks it:** `files.set(fid, new File(parts, name))` before comparing the SHA-256.
- **Checked by:** `tests/check.test.mjs` (piece lengths) and `npm run test:browsers` (files arrive byte-identical).

### Verification

**5. Joining and transfer changes pass the two-browser test before merging** (the Two-Browser Rule)
- **Rule:** any change to joining, linking or transfer passes `npm run test:browsers` (direct and relay) before it is merged. This includes fixes written by review tools and agents.
- **Where:** every pull request that touches `web/`.
- **Why:** on Day 1 a review tool's fix looked right and broke the site twice: it crashed as soon as two devices connected and screens could never join. Only this test caught it.
- **Checked by:** CI runs `npm test` against the room server's stand-in on every PR. Once at the end, `npm run test:browsers:live` runs by hand against the real room server, and its output goes in the PR description. If a run couldn't happen (for example no internet for the live run), the PR says so. It never claims a pass it didn't see.

### The factory

**8. Stop only for what's mine to decide** (the Decide-and-Log Rule)
- **Rule:** an agent stops only for the left column of the work-ticket skill's table (step 1). Everything else it decides and lists under Assumptions in its report and the PR description, where I correct it.
- **Must ask:** a choice the ticket and its Decisions don't settle is mine when it is about **what users see**, **accessibility**, **security or privacy**, **heap's security rules** (rules 1, 2 and 6), **data loss**, **hard to undo** (deleting data, removing a feature, changing what's stored), **money or quota**, **message format** (a new or changed message between devices, or old and new versions meeting in one heap), **prd conflict** (it contradicts or goes beyond a line of `docs/PRD.md`) or **scope or past decisions** (it grows the ticket or contradicts a logged decision). The runner enforces this list (`MUST_ASK` in `scripts/runner-lib.mjs`) and a test keeps the two the same.
- **Why:** "the agent stopped instead of guessing" was the biggest cause of stops left after the runner's false alarms (8 of about 50, 13–30 Nov).
- **Checked by:** the work-ticket skill's table (step 1); in review, any stop for something the table says to decide.

**7. The runner trusts what GitHub shows, not its own notes** (the Fresh Read Rule)
- **Rule:** the runner decides from what GitHub shows now, all of it: every page of comments, events and labels, read with `allPages`. What it saves between runs (counts, markers like `lastAsk` and `pushedAt`, local files like `<n>-pr-body.md`) is only a note. When a note and GitHub disagree, GitHub wins. Nothing is marked posted, read or done until GitHub shows it happened.
- **Where:** `scripts/agent-watch.mjs` and `scripts/runner-lib.mjs`: every read of tickets, PRs, comments, events and labels, and everything the runner saves about them. Rule 3 covers the same idea in `web/`.
- **Why:** this was the most common cause in Qodo's reviews of the runner: 8 of its 26 findings, across 4 PRs. I wrote the rule from #48, #51 and #53, then checked it against #60, which it hadn't seen. It predicted 3 of #60's 6 findings. The rest belong to other causes.
- **Breaks it:** reading only the first 100 comments or events (#48). Changing the local PR description and not the PR (#51). Moving `lastAsk` past an instruction that hasn't been carried out (#53). Saving a proof as posted when it was only rehearsed (#60).
- **Checked by:** `tests/runner-lib.test.mjs` (`allPages` reads past 100, every list read in `agent-watch.mjs` goes through `allPages` or an explicit `--limit`, `publishPlan` works out what to post from the PR itself, `askPlan` marks a comment read). In review: any GitHub read that stops at one page, any decision made from a saved note that GitHub could contradict and anything marked done before GitHub shows it.

Anything a run finds outside its ticket (a finding the scope check defers, `npm test` red on main too, the agent's proposed rule or skill changes and notes) becomes a `found-by: factory` ticket, which waits until I label it `triage` (the factory never builds its own tickets without me), or a comment on the ticket that already has it. A Qodo finding whose repro passes on the branch doesn't stop the run: the PR lists it as disputed, and Qodo keeps it open, so `qodo-gate` stays red until I confirm or dismiss it.

## Known gaps
These are known. Don't flag them as new findings. Do flag any change that makes them worse.
- The room server could swap public keys during key exchange. The four check words (S3) catch it, but only when two people compare them, and comparing is optional.
- Anyone with the room code can ask to join. The host lets each device in (S4), unless they chose to let everyone in. Device ids aren't tied to keys yet (S2).
- Files from other devices aren't checked for what they contain, only for size and fingerprint. A file could be harmful.
- HEIC, PNG, WebP and video are sent with their details. The sender sees "details not removed" (S17).
