# Architecture: heap

How the product is built. What it must do is in the [PRD](PRD.md). How it is attacked is in the [threat model](THREAT-MODEL.md). How it is tested is in [TESTING.md](TESTING.md). The engineering rules every change follows are in [AGENTS.md](../AGENTS.md).

## 1. Overview
The product is a static website hosted on GitHub Pages, with no server code of its own. Supabase Realtime is the only server: it tracks who is in each room and passes messages between devices. Content travels directly between devices where the network allows it.

```mermaid
flowchart LR
  subgraph A["Device A (browser)"]
    direction TB
    UI["index.html<br/>shared space, prints, drag, save"]
    NET["net.js + layout.js<br/>room, clock, screen joins"]
    PEERS["peers.js + seal.js<br/>direct link or encrypted relay"]
    CHK["check.js<br/>checks everything received"]
    UI --> NET
    UI --> PEERS
    CHK --- UI
  end
  S[("Supabase Realtime<br/>presence + messages")]
  B["Device B (browser)<br/>same code"]
  NET <-->|"room, clock, joins,<br/>connection setup"| S
  PEERS <-->|"sealed relay<br/>(fallback)"| S
  S <--> B
  PEERS <==>|"WebRTC data channel (direct)"| B
```

## 2. Components
| Component | File | Responsibility |
|---|---|---|
| Shared space | `web/index.html` | Prints, dragging, saving, requesting and receiving files |
| Room | `web/net.js` | Presence and the shared clock. Screen joins: taps on the join strips (C15) and moves on the map (C16). The host's list of who is let in (S4) |
| Who is in | `web/gate.js` | Unique names (S19): a name whose name key matches someone who joined earlier is sent back. Who the host has let in (S4). Whether a device is past the first `LIMITS.devices` (15) to join (S7) |
| Layout | `web/layout.js` | Where each screen sits in the shared space |
| Links | `web/peers.js` | Direct WebRTC links. The encrypted relay when those fail |
| Encryption | `web/seal.js` | ECDH P-256 key exchange, HKDF, AES-256-GCM and the four check words (S3) |
| Details | `web/strip.js` | Removes location and camera details from JPEG photos before sending (S6) |
| Validation | `web/check.js` | A check for every message type, piece lengths and SHA-256 |
| Save all | `web/saveall.js` | Which received photos Save all hands over (F13): the share sheet once with all of them, or downloads `DOWNLOAD_GAP` apart. Remembers what was handed over so nothing is saved twice |
| Demo | `web/demo.js` | Demo mode (`?demo`, #210): Sam’s phone, a pretend second screen beside the table. The page runs as usual with a pretend room and pretend links in place of `net.js` and `peers.js`: both ends are on the page, keys, sealing and check words come from `seal.js`, Sam’s phone checks what it gets with `check.js` and the photos go through `strip.js`. No room server client, socket or WebRTC connection is made. Leaving puts the tab’s storage back as it was |
| Invite | `web/invite.js` | Which room a page opens (S16): a `?room=CODE&auto` link, then this tab's room in `sessionStorage`, then the lobby. The invite link and its QR code (drawn on the device by the vendored qrcode-generator). A join counts once the channel reports `live`: only then does the code leave the address bar (the history entry is replaced) and go into `sessionStorage`. A join that fails first, or reports nothing for `JOIN_TIMEOUT`, is shut down and the lobby comes back with the code |

## 3. Message flow
```mermaid
sequenceDiagram
  participant A as Device A (owner)
  participant S as Supabase
  participant B as Device B
  A->>S: presence: name, screen size
  S->>B: A is here
  A->>S: public key, WebRTC offer
  S->>B: forwards setup
  B->>S: public key, WebRTC answer
  S->>A: forwards setup
  Note over A,B: direct link if the network allows, else sealed relay
  A->>B: print: name, size, SHA-256 + thumbnail
  Note over B: user drags the print onto B's screen
  B->>A: want
  A->>B: file in 64 KB pieces (24 KB on the relay)
  Note over B: checks the SHA-256. Mismatch: discard, ask another holder
  B->>A: have (B can now share it too)
```

## 4. The time keeper
One device keeps the shared clock and pairs join taps into screen joins. Other devices sync their clocks to it and accept layouts only from it. It also shares the host's list of who is let in (S4) and moves a screen on the map only once one of the two screens says yes (C16).

| | |
|---|---|
| **Today** | The device with the earliest join time. Each device reports its own join time. A device can claim to be first (S1.1, threat T-S2) |
| **Planned** | The host (the device that created the room) is the time keeper. The room link carries the host's key fingerprint after the `#`, which browsers never send to the server. Joiners accept clock replies and layouts only from the device holding that key (S1.1, S1.4, S2). The host's key is kept between reloads (see Keys). The fingerprint in shared links then keeps matching for the room's lifetime |
| **Open** | Who takes over when the host leaves (OQ8) |

**How often clocks sync (C3, N3, #169).** Every device that isn't the time keeper pings it, on a timer that ticks every `PING_TICK` (500 ms), only while it is `live`. The time keeper sends no pings. The pace is the first that applies:

| State | Pace | When |
|---|---|---|
| Settling | every tick | The first `SETTLE_PINGS` (20) pings after the time keeper changes to another device, including on arrival |
| Join burst | every tick | `JOIN_BURST` (4) pings when joining starts from calm. The clock samples are cleared first (a phone that slept may be well off), and a reply to a ping sent before the clear is dropped. Until a fresh reply comes, the offset keeps its last value |
| Joining | every `PING_JOIN` (2 s) | While join mode is open (`net.joining(true)` in `openJoin`, `false` in `closeJoin`), until `JOIN_LINGER` (10 s) after it closes, and until `JOIN_LINGER` after this device's latest push. Join mode open for `JOIN_MAX` (2 min) since it opened or the latest push goes calm, and closing it then adds no linger |
| Calm | every `PING_CALM` (30 s) | Everything else: 20 pings in 10 minutes instead of 300 |

At most `SAMPLE_MAX` (30) replies are kept. After `leave()` nothing is sent and `joining()` does nothing.

## 5. Messages
Every message from another device is checked before use. Most checks are in `web/check.js`. Some room messages are checked in `web/net.js` and `web/layout.js`. Anything without a check is dropped. This table is the list to update when a message type is added.

**Room messages** (through Supabase)

Each room has one channel everyone is on, `heap:<code>` (**heap**), and each device has its own **inbox**, `heap:<code>:<id>` (#168). A message for one device goes to its inbox, so Supabase counts it as 2 messages, not N + 1 for a room of N. Each device listens on its inbox with no presence, and its presence says `inbox: 1` while the inbox is subscribed. A message goes to the inbox only if the device's id is like heap's own (`INBOX_ID`) and its presence says `inbox: 1`; otherwise, as for an older tab or a device not in presence right now, it goes on the heap channel. Every device still listens on the heap channel for the inbox's events, so older tabs can reach it. The inbox hears only those events, with the same handlers and checks as on the heap channel. Sending to an inbox is a POST to Supabase's broadcast endpoint (`/realtime/v1/api/broadcast`), one queue per recipient: in order, one POST in flight, at most `INBOX_BATCH` (10) messages and `INBOX_BATCH_BYTES` (200 KB) in each, at most `INBOX_QUEUE` (64) waiting and `INBOX_SEND_TIMEOUT` (5 s) per POST (`web/net.js`). A lost batch isn't sent again: the messages that matter are already retried. An inbox isn't private: anyone with the room code can post to one, as anyone could send on the heap channel. `unjoin`, `joinok` and `unmove` are for the time keeper but have no `to`, so they go on the heap channel.
| Message | Carries | Accepted from | Check | Channel |
|---|---|---|---|---|
| presence | name, screen size, join time, and `inbox: 1` while its inbox is subscribed (#168). Planned: signing public key (S2) | Any device | `validPeerMeta` (`inbox` missing or `1`). Then the name is cleaned by `cleanName` and a device whose name key matches someone who joined earlier is sent back (`nameTaken` in `web/gate.js`, S19). Planned: the stricter `validName` (§6.1) | heap |
| `ping` | clock request. Sent every 500 ms while settling or in a join burst, every 2 s while joining and every 30 s otherwise (see §4, #169) | Any device | `validPing`. Only the time keeper answers | inbox |
| `pong` | clock reply | Should be the time keeper only (S1.4) | `validPong` | inbox |
| `push` | a tap on a join strip (C15): the edge, where along it (`along`) and when | Devices in the room. Only the time keeper uses it | `validPush` in `net.js`: the device named in `dev` is in presence, the edge is one of the four, `along` is within that edge and the time is within 10 s of the shared clock | heap |
| `arrange` (planned, C16) | a mini-map request: "put me below Sam" | Devices in the room. Only the device named can accept | `validArrange` (to write) | not decided |
| `arrange-ok` · `arrange-no` (planned, C16) | the answer to a mini-map request | Only the device that was asked | `validArrangeReply` (to write) | not decided |
| `layout` | how screens are joined | The time keeper only | `isValidJoins` and the sender is the time keeper. One from another device in the room isn't used: the latest from each is kept in case this device hasn't yet heard that it took over. When it does, that layout is checked again and used. The time keeper's own layout, or any change of time keeper, clears what was kept (#61) | heap |
| `layoutask` | "send your layout again", with the asker's id in `from` and the new time keeper's in `to`. Sent when this device's time keeper changes to another device and nothing usable was kept from it (#61). Sent again about every `ASK_EVERY` (2 s, jittered) until that time keeper's layout arrives, at most `ASK_TRIES` (5) times, and stopped when the time keeper changes or the device leaves | Devices in the room. Only the time keeper named in `to` answers, by sending `layout` to the room at most once every `LAYOUT_GAP` (1 s) | `validLayoutAsk` | inbox |
| `joined` · `retry` · `nomatch` | join results, each with the sender's id in `from` and the times of the pushes it answers (`tA`/`tB` · `pushes` · `t`) | The time keeper only (a forged `from` still passes until #24) | `isValidJoins` and `validJoined` · `validRetry` · `validNoMatch`, and the sender is the time keeper | heap |
| `admits` | who is let in (S4): whether the heap is open, the ids and name keys let in, the ones turned away (`no`) and when the heap ends (`ended`) | The time keeper only | `validAdmits` in `net.js` and `from` is the time keeper | heap |
| `admitsask` | "send who is let in again", with the asker's id in `from` and the time keeper's in `to`. Sent whenever another device becomes this device's time keeper, on arrival too, then again about every `ASK_EVERY` (2 s, jittered), at most `ASK_TRIES` (5) times, until the list arrives | Devices in the room. Only the time keeper named in `to` answers, by sending `admits` at most once every 300 ms | `to` is this device, it is the time keeper and `from` is in presence (`net.js`) | inbox |
| `unjoin` | undo a join (4.4): the two screens (`a`, `b`) and the sender in `from` | One of the two screens. Only the time keeper uses it | `a` and `b` are strings, `from` is one of them and is in presence (`net.js`) | heap |
| `moveask` | "move your screen" (4.7): the join `j`, who asks (`by`) and the screen asked (`to`) | Devices in the room. Only the screen named in `to` uses it | `isValidJoins` on `j` and `by` is in presence (`net.js`) | inbox |
| `moveno` | "no" to a `moveask` | The screen that was asked. Only the device named in `to` uses it | `from` is in presence (`net.js`) | inbox |
| `joinok` | "yes" to a `moveask`: the join `j`, who asked (`by`) and who said yes (`from`) | One of the two screens in `j`. Only the time keeper uses it | `from` is in presence. Then `applyMove`: `isValidJoins` on `j`, `from` is one of its two screens and `by` is the time keeper or one of them (`net.js`) | heap |
| `moved` | a move the time keeper made: the join `j` and who asked (`by`) | The time keeper only | `isValidJoins` on `j` and `from` is the time keeper (`net.js`) | heap |
| `unmove` | Undo after a move (4.12) | Devices in the room. Only the time keeper uses it, for the sender's own last move | `from` is in presence (`net.js`) | heap |
| `unmoved` | whether that Undo worked: the screen (`a`) and `ok` | The time keeper only | `a` is a string, `ok` is true or false and `from` is the time keeper (`net.js`) | heap |
| `pair` | hello from your own other device (4.9), with the token from the screen that showed the QR code | Devices in the room. Only the device named in `to` uses it and only if the token is the one it showed | `from` is in presence and `token` is a string of at most 64 characters (`net.js`) | inbox |
| `sig` | connection setup: public key, WebRTC offer or answer, network candidate or a sealed relay frame | Any device in the room. The sender isn't proven yet (S2) | `validSignal`: exactly one kind per message. Then `inRoom` (S1.6): setup naming this device's own id is dropped, and setup from an id not in presence is held, at most `EARLY_SIG_HOLD` messages and `EARLY_SIG_BYTES` from each of at most `EARLY_SIG_SENDERS` ids for at most `EARLY_SIG_TTL` ms (`web/net.js`). It is passed on only if presence lists the sender in time. A relay frame from an absent id this device already holds a key for (`peers.linked`) is passed on marked away, so a transfer survives a short presence gap. `web/peers.js` opens it first, so a forged one is dropped and takes no slot. It holds the real ones, at most `ABSENT_RELAY_HOLD` frames and `ABSENT_RELAY_BYTES` per id for `ABSENT_RELAY_TTL` ms. `ABSENT_RELAY_TTL` counts from when the first held frame arrived, not from when it was opened, and stops when presence lists the sender again, even if frames ahead of the hold are still being opened. Once a hold has expired, every later relay frame from that id is dropped until presence lists it again: no new hold starts in the same absence, so its ordered stream never resumes after a gap. A room connection made by Try again can't know what the one before it marked away, so it announces (`onReturn`) each linked id the first time its own presence lists it, which closes any hold the old connection left. They are used only if `net.js` says presence lists the sender again in time (`onReturn`, `peers.returned`) and presence still lists it when they come to be used (`present`), so a departed device's recorded frames can't be replayed under its id. Each device's relay frames start opening as they arrive and are used in the order they came. At most `RELAY_RX` frames and `RELAY_RX_BYTES` of them per device wait at once; more are dropped on arrival. Once an offerer has both an offer waiting and any key from its peer (in either order, first-time or reply), it sends that same offer once more after `OFFER_RESEND` if it is still unanswered, once per offer (`web/peers.js`), so an offer dropped here costs a delay, not the direct link | inbox |

**Device messages** (direct link or sealed relay)

These use neither channel when the direct link is up. A sealed relay frame goes in a `sig`, so it goes to the inbox like any `sig`.

| Message | Carries | Accepted from | Check |
|---|---|---|---|
| `print` | a shared item's name, type, size, SHA-256, place. Planned: whether it is for the joined group or everyone (F11, F12), a signature (S2) and, later, piece hashes (R1) | Its owner, or a holder once the owner has left (C13) | `validPrint`, `printFrom` |
| `move` | a print's new place | Any device | `validMove` |
| `want` | a request for a file | Any device. Planned: only devices it was shared with (S10) | `validPidMsg`, then only for a file we hold, at most `LIMITS.wholeSends` (3) whole sends per device per file in any `LIMITS.wholeWindow` (60 s) (S1.5) |
| `have` | "I now hold this file" | Any device | `validPidMsg` |
| `need` | a request for missing pieces | Any device | `validNeed`, then only for a file we hold and `askKind`: a list that repeats a piece or names one past the end is dropped. No list, or one covering over half the pieces, counts as a whole send with `want`. Fewer pieces: at most once per `LIMITS.pieceGap` (1 s) per device per file (S1.5) |
| `chunk` | one piece of a file | Only the device the file was requested from | `validChunk`: expected transfer, size, index and exact length. A finished thumbnail is decoded only if `thumbFits` accepts it: one JPEG frame of at most 400 × 400 with nothing after its end marker (S14) |
| `dropcheck` | "check whether this print landed on you" | Any device | `validPidMsg` |
| `moves` | a whole deck's new place: its prints' ids and one place | Any device | `validMoves`: at most `LIMITS.prints` ids |
| `give` | a print sent with Send to…, with where it lands and its order (`seq`) | Its owner or a device that holds it | `validPidMsg`, then only for a print we know whose owner or holders include the sender. One sent before a take-back from the same device is dropped |
| `gone` | "I let my copy go" (2D.13) | Any device | `validPidMsg`. The sender is taken off the print's holders and its announce kept aside goes (`printsAside`) |
| `stop` | "stop sending me this file" | Any device | `validPidMsg`. It stops only what is being sent to that device. At most `LIMITS.stops` are kept |
| `takeback` | "I took this back before it arrived" (2D.4) | Only the device it is coming from | `validPidMsg` and the file is coming from the sender. Its announce kept aside goes too (`printsAside`). At most `LIMITS.stops` take-backs are kept |
| `tookback` | the answer to `takeback`: whether the copy had already arrived (`kept`) | Any device. Used only for a print this device owns | `validPidMsg` |
| `unshare` | "I took this off the table" | Its owner only | `validPidMsg` and the sender is the print's owner. Its print can't come back from aside (`printsAside`) |
| `vouch` | "let my other device in" (4.9): its id in `who` | Devices in the heap. Only the time keeper uses it | `isDevId`, then `validVouch`: `who` is in presence. It counts only while the heap is open and the device that vouched is still in it. One for a device not in presence yet waits up to `VOUCH_WAIT` (60 s), at most `VOUCH_MAX` (50) at once (`web/index.html`) |
| `got` (planned, F14) | "this file arrived and passed its fingerprint" | Devices it was sent to | `validPidMsg` |

## 6. Keys
| | |
|---|---|
| **Made** | A new ECDH P-256 key pair when the page opens. The private key can't be exported |
| **Shared** | The public key is sent in a `sig` message to each device, with a commitment to a random secret for the check words. A device that receives a first key answers with its own |
| **Used for** | Each pair of devices derives one AES-256-GCM key with HKDF-SHA256 (salt: `'phototable:'` + the room code, a leftover from the project's old name; info: both device ids, sorted). Every relayed frame gets a fresh random IV and is bound to sender and receiver as associated data |
| **Lives** | Today in memory only: reloading makes new keys. Planned (S18): every device's keys are stored in IndexedDB as non-exportable keys for the tab's lifetime, so a reload keeps them (see Identity). They are deleted when the tab closes, at the latest at the next start-up. Leave deletes them too (S13). The host's keys are kept until the room expires (S11), so the fingerprint in shared links keeps matching. Keys outlive the tab only with "Remember this device" (S20) |
| **Accepted** | The first key from each device. Later keys are ignored |
| **Checked (S3)** | Optional, behind "Check this device". Both screens show four words made from the SHA-256 of both public keys, the room and a random 16-byte secret from each device (`checkWords`). Each word is one byte of the hash, picked from a list of 256, so the four words carry 32 bits for now. The PRD's 2,048-word list (44 bits) is #275. Each device sends a commitment to its secret (`commitTo`) with its key and sends the secret only once the other's commitment has arrived (`web/peers.js`). So a device in the middle must fix its keys and secrets before it sees the real ones: it gets one guess at the words. A secret that doesn't match its commitment gives no words |
| **Tied to the id (planned, S2, #24)** | A device's id is the first 128 bits of the SHA-256 of its two public keys (encryption then signing, each in raw form), in base64url. Both keys are announced together. Keys that don't hash to their id are dropped, so nobody can claim another device's id or attach their own signing key to it. No signed message is accepted until its sender's keys have been checked against its id |
| **Signing (planned, S2)** | A second key pair, ECDSA P-256, made at the same time and also non-exportable. Its public key is announced in presence. Room messages (which every device sees, so no pair key covers them) and anything passed on for someone else (piece hashes, R1) are signed with it. Every device checks the signature and drops anything that doesn't match |

### 6.1 Identity (planned: S2, S18, S20. S19 in part)
There are no accounts. A device is known by what it holds, not by who the person is.

| Part | Where it comes from | How long it lasts |
|---|---|---|
| Device id | Today random. Planned: the hash of both public keys (S2, #24), so it lasts as long as the keys | The tab's lifetime (S18) |
| Name | Typed by the person. Cleaned by `cleanName` and compared by its name key (S19). Planned: checked by `validName` | The tab's lifetime |
| Encryption and signing keys | Made in the browser. The private keys can't be exported | The tab's lifetime. Longer only if the person turns on "Remember this device" (S20) |
| Colour and three emoji | Picked from the id: one of 12 colours and three emoji from a list of 128, about 2²⁵ looks. A visual aid only: a key can be made over and over until its look matches someone's, so nothing relies on it | As long as the keys |

**Surviving a reload (S18).** `sessionStorage` holds a random tab id, which survives a reload and is cleared when the tab closes. Keys can't go in `sessionStorage` (it only stores text), so they are kept in IndexedDB as non-exportable `CryptoKey` objects under that tab id. Each tab holds a Web Lock named after its tab id for as long as it is open (`navigator.locks.request(tabId, …)`). On load, a tab with a stored tab id asks for that lock with `ifAvailable: true`. If it gets it, it is the same tab after a reload and reuses its id, name and keys. "Duplicate tab" copies `sessionStorage`, so a duplicate has the same tab id. The original still holds the lock: the duplicate can't get it, so it makes a new tab id and starts as a new device. On every start-up the site also tries the lock of each other stored tab id. A free lock means that tab has closed, so its keys are deleted. Received files and pieces are never stored, only kept in memory (S13).

**Names (S19).** Today `cleanName` in `web/check.js` removes control, direction and invisible characters and keeps at most 20 characters as seen on screen. `nameKey` in `web/gate.js` folds case, spaces, every combining mark (after NFKC, then NFKD) and look-alike characters (`0` for o, `1` and `l` for i, `3` for e, `5` for s, `7` for t, `8` for b). A device whose name key matches someone who joined earlier (at the same moment, the smaller id) is sent back to pick another name (`nameTaken`). The name key and `validName` below are planned.

The planned name key, used only for comparing:
```js
// accents come off Latin, Greek and Cyrillic letters only: Indic vowel signs are marks too and must stay
const nameKey = (s) => s.normalize('NFKC').normalize('NFD')
  .replace(/([\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}])\p{M}+/gu, '$1').normalize('NFC')
  .toUpperCase().toLowerCase().trim().replace(/\s+/g, ' ');
```
`toUpperCase().toLowerCase()` also folds `ß` to `ss`. `toLocaleLowerCase()` isn't used, because Turkish `İ` and `ı` change with the locale. `validName` refuses:
- control characters, private-use and unassigned code points plus invisible format characters: zero-width space, word joiner, `U+FEFF` and every text-direction control (`U+200E`, `U+200F`, `U+061C`, `U+202A`–`U+202E`, `U+2066`–`U+2069`). The zero-width joiner and non-joiner are allowed only between two letters or two emoji, because emoji such as 👩‍👩‍👧 and scripts such as Persian and Devanagari need them;
- script mixes that UTS #39's "Highly Restrictive" level doesn't allow. Each character's `Script_Extensions` must fit one script or one of Latin + Han + Hiragana + Katakana (Japanese), Latin + Han + Bopomofo or Latin + Han + Hangul (Korean). Common and Inherited characters (digits, punctuation, emoji) fit with any. So `Ѕam` (Cyrillic Ѕ with Latin) is refused and `山田さくら` is allowed;
- names longer than 24 characters as seen on screen (counted with `Intl.Segmenter`).

Two kinds of look-alike can't all be caught: look-alikes inside one script ("5am", "rn" for "m") and a name written entirely in another script that happens to look the same (Cyrillic `сор` beside Latin `cop`). Neither can the colour and emoji, which only help honest people tell devices apart. "New device" (S20) and the four words (S3) are what catch a deliberate look-alike.

**Remembered devices (S20).** Off by default and only ever the person's own choice. When turned on, the device's keys are kept in IndexedDB until "Forget". Its presence then says `remember: true`. Other devices store the public keys and name only of devices whose presence says `remember: true`, also in IndexedDB. Nobody stores a device that didn't opt in. When a device turns it off or taps Forget, its presence says `remember: false` and devices that see that delete what they stored for it. A device whose key is known shows "seen before". A known name on a key that isn't known shows "new device". Nothing about this is sent to the server.

## 7. File checks on send and receive
Where each check sits. Planned steps are marked with their requirement.

```mermaid
flowchart LR
  subgraph Send["1. Sender"]
    direction TB
    P1["Pick a file"] --> P2["Check its real type (S5)"] --> P3["Remove metadata from JPEG (S6)"] --> P4["SHA-256 of the cleaned file"] --> P5["Make a thumbnail"] --> P6["Announce the print to everyone"]
  end
  subgraph Recv["2. Receiver"]
    direction TB
    R1["Print arrives. Check it (C10)"] --> R2["Check thumbnail size before decoding (S14)"] --> R3["Show the print"] --> R4["Drag: request the file"] --> R5["Check every piece"] --> R6["Verify SHA-256 (C11)"] --> R7["Keep it"]
  end
  Send ==> Recv
```
Metadata must be removed before the SHA-256 is taken. Otherwise the receiver's fingerprint check fails.

## 8. Engineering rules
The rules in [AGENTS.md](../AGENTS.md) shape the design:
1. **Stranger:** every message from another device is checked or dropped.
2. **Deaf Relay:** the room server only ever sees sealed bytes.
3. **One Slow Phone:** no device can hold up anyone else.
4. **Fingerprint:** a file is kept only if it matches its fingerprint.
5. **Two-Browser:** joining and transfer changes pass the two-browser test before merging.
6. **Allowlist:** metadata leaves the device only as fields we have named and chosen to keep.
7. **Fresh Read:** the runner decides from what GitHub shows now, not its own notes.

## 9. Dependencies
| Dependency | Used for | Notes |
|---|---|---|
| Supabase Realtime | Presence and messages | Free tier. See technical risks |
| GitHub Pages | Hosting | Static files only |
| Google STUN server | Finding a direct route between devices | No TURN server: blocked networks use the relay |
| supabase-js, hash-wasm, exifr, qrcode-generator | Client libraries | MIT licensed, vendored in `web/vendor/` (qrcode-generator 2.0.4 draws the Invite QR code on the device, #102) |
| three.js | The home page's 3D scenes and the map's 3D screens (`web/map3d.js`) | MIT licensed, vendored in `web/scenes/vendor/` |

## 10. Constraints
- **No server code.** GitHub Pages serves static files only. It cannot send security headers. Protections that need headers use workarounds in the page (S12, S15).
- **No TURN server.** When a direct link is blocked, files use the encrypted relay instead.
- **Supabase free tier.** Message rate and project activity limits apply (see technical risks).

## 11. Deploy
A GitHub Actions workflow (`.github/workflows/pages.yml`) publishes to GitHub Pages on every push to `main`: the `web/` folder at `/heap/` and, at the root, the old universal sharing app frozen at the `universal-sharing-final` tag. There is no build step: the files are served as they are.

## 12. Technical risks
| Risk | Likelihood | Impact | Mitigation |
|---|:---:|:---:|---|
| iPhones may run out of memory on large files. A file is held in memory while it arrives | Medium | Medium | A lower limit on phones. Or write pieces to storage as they arrive |
| The relay is limited to a few messages a second on the free tier. Large relayed files are slow | High | Low | Prefer direct links. Show progress (F2) |
| iOS pauses the page when the screen locks, interrupting transfers | High | Medium | Missing pieces are requested again on wake. Warn before locking |
| Some networks block WebRTC (hotels, mobile data) | High | Low | The encrypted relay covers this, more slowly |
| The host's page reloads or is closed before its key is stored (planned design). Shared links stop matching the time keeper | Medium | High | Store the host key in IndexedDB (Keys). If it is lost anyway, the host makes a new link and the old one stops working |
| A private browsing window or a browser clearing storage loses the tab's IndexedDB keys. A reload then looks like a new device (S18) and "Remember this device" can't work (S20) | Medium | Low | Treat it as a new device. Say so in settings when storage isn't available |
| Auto-fetching joined prints (F11) and sharing with everyone (F12) send far more data than dragging one print. The relay is slow and rate-limited | High | Medium | The 20 MB limit (OQ9). Prefer direct links. Later, pieces spread between devices instead of all coming from the sender (R2, R3) |
| Removing metadata from HEIC and video in the browser is much harder than JPEG. The vendored exifr library can read metadata but not remove it | High | Medium | S6 covers JPEG first (`web/strip.js`, which copies the image segments it keeps and drops the rest). Every other file (HEIC, PNG, WebP, video) is sent with a "details not removed" warning. S17 covers the other formats later. Check whether the iPhone file picker already converts HEIC to JPEG |

## 13. Later: spreading pieces through the room (R1–R5)
Not built. Today a file comes from one holder at a time and every pair of devices can link directly. This is the design the later requirements point at, so changes before then don't block it.

**Two networks, as now.** The room server is a star: presence, the clock, joins and introductions. The devices form a mesh for content. A private send ("Send to…") always uses one direct link between the two devices or the sealed relay. It never travels through a third device. Only shared-with-everyone and joined-group files spread.

**Where data gets lost today and what handles it**
| Layer | Loses data? | Handled by |
|---|---|---|
| One WebRTC link | Packets drop. Data channels are reliable and ordered: SCTP resends only the missing parts (selective acknowledgements) | The browser |
| The relay | Yes. Supabase broadcasts have no acknowledgement and can be dropped under load | `need`: the receiver lists the missing pieces every 1.5 s and only those are sent again |
| A holder going away | Yes: a phone locks, leaves or goes slow | Today: the transfer asks the same device again and gives up after a minute (C12). Later: R2 |

**Gaps in today's code that R2 closes:** `need` always goes to the device the transfer started with, even when other holders are listed. Pieces are only accepted from that one device. A change of piece size (direct to relay) throws away the pieces already received. A bad piece is only found by the whole-file SHA-256 at the end, so the whole file is fetched again and the sender can't be told apart. "I have it" claims aren't checked. The whole file is held in memory.

**Each piece has a state**
```mermaid
stateDiagram-v2
  [*] --> Missing
  Missing --> Requested: ask a holder (rarest first)
  Requested --> Checking: arrives
  Requested --> Missing: timeout or the holder left
  Checking --> Have: piece hash matches (R1)
  Checking --> Missing: hash wrong, sender gets a strike
  Have --> [*]
```

**How it spreads (R3).** Each device links to a few neighbours (about 4–6: its joined screens plus a few others), so links grow with the number of devices instead of its square. Devices tell their neighbours which pieces they hold. Rarest pieces are asked for first. Each device serves only a few others at once. The sender hands different pieces to different neighbours first. Near the end, the last pieces are asked from several holders and the first to arrive wins, so one slow phone can't hold up the finish (Rule 3). Requests in flight are capped per neighbour and every request has a timeout.

**Repair pieces (R5).** Only if R4 shows the relay losing a lot. Reed–Solomon adds a fixed number of repair pieces. Fountain codes (RaptorQ, for example) can make any number, so different devices can send different repair pieces without coordinating. Either costs encoding work on phones.

**Why not a library.** WebTorrent does this in the browser over WebRTC. It brings its own wire protocol and public trackers, which don't fit the Deaf Relay rule. It is also a large dependency to review. A small version built on the existing messages and checks fits better.
