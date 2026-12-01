# Testing: universal sharing

How the product is tested. Requirement IDs are in the [PRD](PRD.md). Misuse cases are in the [threat model](THREAT-MODEL.md#misuse-cases). The design being tested is in [ARCHITECTURE.md](ARCHITECTURE.md).

## 1. Approach (V-model)
Each level of specification is paired with the level of testing that proves it. Development itself is iterative and tracked on the project board. The V-model is used to plan the tests.

```mermaid
flowchart TB
  subgraph Spec["Specify"]
    direction TB
    R["Requirements<br/>goals, user stories, misuse cases"]
    SS["System specification<br/>PRD requirements"]
    AR["Architecture<br/>ARCHITECTURE.md"]
    MD["Module design<br/>one job per file"]
  end
  subgraph Verify["Verify"]
    direction TB
    AT["Acceptance tests<br/>Given / When / Then on real devices"]
    ST["System tests<br/>two-browser test, direct and relay"]
    IT["Integration tests<br/>messages between live devices"]
    UT["Unit tests<br/>check.js, seal.js, layout.js"]
  end
  C(["Code"])
  R --> SS --> AR --> MD --> C --> UT --> IT --> ST --> AT
  R -.- AT
  SS -.- ST
  AR -.- IT
  MD -.- UT
```

## 2. Test plan
Which level of test proves each requirement. Results are recorded on each requirement's issue.

| Requirements | Level | Test |
|---|---|---|
| G1, N1 | Acceptance | A first-time user shares one photo from an iPhone to a laptop, timed from opening the link to "Tap to save" |
| G1, N1 | System | The two-browser test records time to ready and transfer time, direct and relay. The measured relay speed is written into the test output so the 15 s target can be checked against real numbers |
| N4 | Acceptance | Share a file using only the keyboard, then with VoiceOver |
| US1–US17 | Acceptance | Each Given / When / Then on real devices |
| Misuse cases | Acceptance, Integration | Each attack must fail. The threat model says which run automatically |
| C2–C9, C13 | System | Two-browser test, direct and relay (exists) |
| C3, N3 (how often clocks sync, #169) | Unit | `tests/net.test.mjs`: a device that has just arrived sends `SETTLE_PINGS` pings `PING_TICK` apart, then the next `PING_CALM` after the last, and settles again the same way when the time keeper changes. A settled device with nothing joining sends 20 pings in 10 minutes. `joining(true)` from calm clears the samples (a reply to an older ping is dropped), pings within `PING_TICK`, sends `JOIN_BURST` pings `PING_TICK` apart, then one every `PING_JOIN`, and a second `joining(true)` changes nothing. `joining(false)` and a push without join mode each keep one ping every `PING_JOIN` for `JOIN_LINGER`, then go calm. Join mode open `JOIN_MAX` with no push goes calm, closing it then stays calm, and a push or opening it again is fast again. The time keeper and a device that isn't live send no pings, and after `leave()` nothing is sent and `joining()` does nothing. After 5 calm minutes, with A's clock samples 5 s off, two devices that open join mode and push 300 ms apart join first try (exists) |
| C6 | System | The two-browser test puts a print on B's screen with a plain move. B taps it: it says "Receiving…", asks once even when tapped again while the photo is arriving, and the file arrives byte-identical. A print whose middle is on another screen still says "Drag it onto your screen first" and fetches nothing. With every incoming slot taken, a tap says "Too many photos arriving. Try again in a moment" and asks for nothing. Your own print says "Already yours" (exists) |
| C5 (time keeper hand-over, #61) | Unit, System | `tests/net.test.mjs`: when the time keeper leaves, devices that hear it late, in either order, still end up with the new time keeper's layout. A layout from a device that isn't the time keeper is still not used, nor one it sent before the time keeper's own, nor one naming a device that has since left. When a late layout from the old time keeper arrives after the new one's, the device asks the new time keeper for its layout and ends up with it. A lost ask or a lost answer is asked for again, asking stops once the layout arrives, and a device that never gets an answer gives up after `ASK_TRIES` asks at least `LAYOUT_GAP` apart. Only the time keeper answers a layout ask, a malformed one is dropped, and a flood of asks gets at most one answer per `LAYOUT_GAP`. The two-browser test holds back B's and C's presence updates in a four-device room so C hears A leave after B has sent a new layout, then has B leave straight away (exists) |
| C14, F1, F5, F7–F10 | System | New two-browser cases (to write) |
| N2, Q2 | System | Two-browser test in Chromium and WebKit |
| Q1 | System | Two-browser test as a required GitHub check, against the room server's stand-in so it costs no Realtime messages (#180). `tests/room-stand-in.test.mjs`: broadcasts reach every other subscriber of the topic in order after `STAND_IN_LAG` (the sender only with `self: true`), payloads arrive as JSON copies, `track` and leaving (including a closed page or one that navigates away) sync presence to every subscriber after `STAND_IN_PRESENCE_LAG`, a payload over `STAND_IN_MAX_BYTES` is refused and recorded, counts are 1 + N per send, nothing under `web/` mentions the stand-in and `npm test` never uses `--live`. `tests/room-stand-in-browser.test.mjs`: the same through real browser windows, and any request or WebSocket to `*.supabase.co` is recorded and blocked. `tests/ci.test.mjs`: CI runs `npm test`, never the live room server (exists) |
| S1.6 | Unit, Integration | `tests/net.test.mjs`: setup from a device in the room is passed on. Setup from an id not in the room, or naming this device's own id, never is. Setup that arrives just before its sender's presence is passed on, in order, once presence lists it, and dropped if presence doesn't list it within `EARLY_SIG_TTL`. What is held is capped at `EARLY_SIG_HOLD` messages and `EARLY_SIG_BYTES` per id and `EARLY_SIG_SENDERS` ids, and a frame too big to hold takes no slot. Relay frames from a linked device presence doesn't list are passed on marked away, in order, and its return is announced once presence lists it again. A relay frame under the id of a linked device that has left is only ever passed on marked away (replay). One from an unlinked absent id isn't either, and setup from a linked absent device is still held. `tests/peers.test.mjs`: an offer the other device never answered is sent once more `OFFER_RESEND` after that device's key arrives, whether the key came before or after the offer and whether it was a reply, and at most once however many keys arrive. An offer answered in time isn't sent again, nor is a later offer by an earlier one's timer, but a later unanswered offer gets its own resend. A second answer is ignored. `linked(peer)` is true only once a good key has arrived and opens no connection. Relay frames from a device that is away are used only once it is back, in order. Forged ones take no slot in the hold. The hold is capped at `ABSENT_RELAY_HOLD` frames and `ABSENT_RELAY_BYTES` and is dropped after `ABSENT_RELAY_TTL`. Once it has expired, later frames from the same absence are dropped too, and a new absence after the device is back is held again. A gap that long at the relay's pace loses no chunk. Each device's relay frames are used in the order they came, even when a later one opens sooner. Frames waiting to be opened are capped at `RELAY_RX` and `RELAY_RX_BYTES` per device. A held frame expires `ABSENT_RELAY_TTL` after it came, however long it took to open. Held frames from a device that returned in time are used even if opening them took longer than `ABSENT_RELAY_TTL`, and they aren't used if the device has gone again by the time they would be. The two-browser test has a stranger that isn't in presence send B a key, an offer and a candidate: B opens no connection (exists) |
| C10, N3, S1.1, S1.2, S1.4, S2, S7, S10 | Integration | The attack or malformed message is sent between live devices and must change nothing |
| S1.3 | Unit, System | `tests/peers.test.mjs`: a device that never sends its key or never drains its buffer is given up on after 10 s, a draining or throttled link finishes, a dropped message is reported so a print can be announced again when a late key arrives, and one relay frame that fails to send doesn't block later frames. The two-browser test asks for a photo from a silent device while two others keep transferring, checks a read error isn't blamed on the other device and holds back a device's key for 11 s so a print to it is dropped, then checks the print is announced again once the key comes (exists) |
| S1.5 | Unit, Integration | `tests/asks.test.mjs`: 3 whole sends per device per file in any 60 s, again after 60 s, dropped asks not counted, per device and per file, piece asks once a second with retries 1.5 s apart never dropped, counters forgotten when a device leaves and capped with stale ones going first, and which needs count as whole. The two-browser test has B send A 20 wants for one photo, then 20 needs listing every piece of another file: A sends each at most 3 times, and a third device that asks once still gets the photo (exists) |
| S3 | Integration | Matching words. A swapped key makes them differ |
| C1, C11 | Unit | `tests/check.test.mjs` (exists) |
| S6 | Unit, System | `tests/strip.test.mjs`: iPhone- and Android-style JPEG fixtures lose GPS and camera details, stay upright and a JPEG without metadata is unchanged. The two-browser test sends one with and one without "Keep details" (exists) |
| S5, S12 | Unit | New fixtures for file types and links (to write) |
| `seal.js`, `layout.js` | Unit | Key derivation, sealing and layout solving (to write) |
| F2 | System | Progress and error messages appear during a transfer and a failed fingerprint check (to write) |
| F3 | Acceptance | Save a received photo to the camera roll on an iPhone and an Android phone (manual) |
| F4 | System | A file already held is marked and not requested again (to write) |
| F6 | System | 50 prints added at once never fully cover each other (to write) |
| S4 | Integration | A device the host hasn't accepted receives nothing (to write) |
| S9 | Integration, Acceptance | A blocked device's prints disappear. A stranger's thumbnail is blurred (to write) |
| S11 | Integration | A room's code stops working 30 minutes after the last device leaves (to write) |
| S13 | Unit, System | `tests/net.test.mjs` (#204): leaving twice runs the cleanup and `removeChannel` once in total. A `SUBSCRIBED`, `CHANNEL_ERROR`, `TIMED_OUT` or `CLOSED` reported after leaving changes no status, tracks nothing and emits nothing, and a room that hasn't been left reports them as before. A leave while `track` is under way emits no status once it resolves, and a `track` that rejects after the leave or a `removeChannel` that throws or rejects is logged, not left unhandled, and the room still counts as left. After leaving no call sends, tracks, emits or starts a timer, a time keeper that leaves mid-burst sends no layout or result, and nothing that comes in is used. A listener that leaves during an event stops that event reaching the listeners after it (exists). `tests/leave-mid-event.test.mjs`: a listener that leaves during `leader` or `pushed` also stops the handler that emitted, so no ask or burst timer starts after the leave (exists). `tests/resize-track-leave.test.mjs`: a resize's `track` still under way at the leave is handled, and if it rejects it is logged with `console.warn`, not left unhandled (exists). `tests/held-sig-after-leave.test.mjs`: an `onSignal` that leaves on the first held setup message gets no more of it (exists). After Leave, no received file or thumbnail is left in memory and the tab's keys are gone from IndexedDB (to write) |
| S14 | Unit, System | `tests/thumb.test.mjs`: a thumbnail over 400 × 400 pixels, whose size can't be read or with bytes after its end marker is not decoded. The two-browser test sends 400 × 400, 401 × 400, a 30000 × 30000 image bomb and a 400 × 400 with 30000 bytes after its end: only the first is decoded, the others show a plain card (exists) |
| S15 | Acceptance | The site loaded inside another site's frame refuses to run (manual) |
| S16 | Unit, System | `tests/invite.test.mjs`: a `?room=CODE&auto` link wins over the tab's stored room, a stored code is checked with `isRoomCode`, the invite link is `?room=CODE&auto` only, the address bar keeps everything but `room` and `auto`, and a join counts once on `live` and fails once on `channel_error`, `timed_out`, `closed` or `JOIN_TIMEOUT`, ignoring a failed attempt's late `live`. The two-browser test: once joined the address bar has no code and Back has no page with it, Invite shows a QR code drawn on the device and the link, Copy copies it or selects it with "Couldn't copy. The link is selected", the link joins the same room, a reload goes back in, a new tab doesn't, and a join that fails before `live` shows the lobby again with the code and joins on the next try (exists). The host fingerprint in the QR code waits for #24 (to write) |
| S8 | Integration | A client without a token from the site cannot join a room's channel (to write) |
| Q3 | Acceptance | The Qodo review standards list shows one fingerprint standard (manual) |
| S17 | Unit | HEIC, PNG, WebP and video fixtures with GPS arrive without it (to write) |
| L2 | Acceptance | A first-time user joins screens with only the on-screen guide (manual) |
| C15 | System | Two browsers click facing join strips within 2 s and join where they clicked. Non-facing strips don't join and nor do taps 3 s apart. Two phones stack on one laptop edge with one laptop tap each. A lone tap shows no match (to write). Undo is tested with #85 |
| C16 | Integration | A mini-map request joins nothing until the other device accepts. "No" leaves both screens as they were (to write) |
| F11, F12 | System | Three devices: a print dropped into a joined space is fetched by both others with no drag. A print shared with everyone reaches a device that isn't joined. A 30 MB file waits for a tap. Nothing is fetched by itself during a join's 10-second Undo window, nor prints from before the join (to write) |
| F13 | Unit, System | `tests/saveall.test.mjs`: 12 received photos go to the share sheet in one call, made inside the tap. Own photos, thumbnails and prints never fetched are left out and full photos still arriving are counted. A batch the share sheet can't take, or no share sheet, downloads one at a time `DOWNLOAD_GAP` apart. A cancel does nothing. Another failure downloads nothing until the next tap, which downloads everything not yet handed over, then the share sheet is tried again. Nothing is handed over twice, and a tap during a download batch starts nothing. The two-browser test taps Save all on a laptop: all 5 received files download byte-identical, and a second tap downloads nothing (exists) |
| Demo mode (#210) | Unit, System | `tests/demo.test.mjs`: with the room server client, sockets, WebRTC and fetch rigged to throw, a whole demo both ways uses none of them. Sam’s first photo arrives sealed, checked and opened by the real `seal.js` and `check.js`. The wire never carries a piece of it in the clear. A box changed on the way doesn’t open and the panel says so. A photo changed after its hash was sent fails the check, isn’t kept and the panel says so. A photo dropped on the seam reaches Sam’s screen, one left on mine isn’t fetched. The check words match. Leaving puts storage back. The banner is always on top. Every bundled photo has a licence entry. A browser run at 1280 × 800 and 390 × 844 (and with reduced motion) shows Sam’s phone join, its photo arrive in about 7 s, the drag back and the ending, with no request leaving the site (manual) |
| F13 | Acceptance | "Save all" opens the share sheet once with every received photo on an iPhone and an Android phone (manual) |
| F16 | System | A drag ended by `pointercancel` puts the print back. A print pushed past the screen edge keeps 40 px on screen. A print dropped across a shared edge ends fully on one screen (to write) |
| F17 | System | Click, move, click moves a print with no button held. Esc puts it back (to write) |
| F18 | Acceptance | On a real iPhone and Android phone, using the site never triggers a back swipe, a pull-down panel or the home bar (manual) |
| S18 | System | Reloading a joined device mid-transfer keeps its id, name and join. The transfer restarts and finishes. No received bytes are in IndexedDB. A duplicated tab gets a new id. After a tab closes, the next start-up deletes its stored keys (to write) |
| S19 | Unit | A table of names: "Sam" clashes with "sam", "SAM", "Ｓａｍ" and " Sam "; "José" clashes with "Jose"; "Sam M" doesn't clash with "Sam"; names with a zero-width space, a text-direction override, Latin mixed with Cyrillic ("Ѕam") or 25 characters are refused; "山田さくら" (Han with Hiragana) is allowed; two different Devanagari names that differ only in a vowel sign don't clash; "👩‍👩‍👧" is allowed and counts as one character (to write) |
| S20 | System | With "Remember this device" on, a reload in a new tab shows "seen before" to the other device. A different device using the same name shows "new device". Forget clears both. A device that never turned it on isn't stored by anyone (to write) |
| R1–R4 | System | Chaos runs of the browser test: a share of relay frames dropped, a holder stopped halfway, a device delayed, a piece corrupted. Each must still end with the right SHA-256. Results go to the R4 dashboard (later) |

## 3. Running the tests
```sh
npm run test:unit            # unit tests
npm run test:browsers        # two-browser test, direct then relay, against the room server's stand-in (no internet)
npm test                     # both
npm run test:browsers:live   # the two-browser test against the real Supabase project: by hand only
```

The room server is a stand-in by default (`scripts/room-stand-in.mjs`, #180). It runs inside the test, so a run needs no internet and uses none of the free plan's 2 million Realtime messages a month (the November runs used more than that). Each test window gets it in place of `web/vendor/supabase.js`; `web/` doesn't change. The run fails if any page reaches `*.supabase.co` or the stand-in refuses a message (`tests/room-stand-in.test.mjs`, `tests/room-stand-in-browser.test.mjs`). At the end it prints how many messages the run would have cost on the real server. Faked: the room server and the Supabase client. Real: heap's code, WebRTC between the windows, `seal.js`, `check.js`, the 127.0.0.1 web server and every timer. What the stand-in can't show (real delays, dropped messages, rate limits, reconnects, the real library) is left to `npm run test:browsers:live`, run by hand once at the end of a piece of work. `scripts/group-check.mjs` uses the stand-in too, and `--live` the same way.

On every PR into main, GitHub Actions runs `npm test` (the unit tests, then the two-browser test against the stand-in) in the same Playwright image the factory uses (`.github/workflows/tests.yml`). It never runs the live room server. The `protect main` ruleset makes that `npm test` job a required check, so a red PR can't merge (Q1, #34). The two-browser run is retried once with a warning, because of a known flaky step (#100, #178).
