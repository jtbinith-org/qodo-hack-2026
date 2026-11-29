# Checkly monitor

`heap-invite-qr.spec.js` is a Checkly browser check on the live heap. It runs in Checkly, not in CI.

## What it checks
Every hour a browser opens https://jtbinith.github.io/qodo-hack-2026/heap/ and:
1. starts a new heap, gives a name and presses Start
2. waits for Invite, which opens only once the room server says this device is in
3. checks the invite link is this page with the new heap's code (`?room=<10-letter code>&auto`)
4. checks the code tiles show the same code and the note still says who can join
5. checks the QR code is a real code: a square canvas, a QR size (21, 25, 29 ... modules), the three corner squares in place and a normal share of dark modules
6. fails on any page error

It uses no account and no photos and stores nothing: each run is a fresh random heap nobody else is in.

## Where it runs
The live schedule is set in Checkly, not in this repo. Each run uses one location, alternating between two, so it joins the room server half as often as running from both every hour.

## Why it's in the repo
- So the check itself can be reviewed like any other code.
- So CI keeps it in step with the site: `tests/checkly-monitor.test.mjs` checks every ID the spec uses is still in `web/index.html` or `web/site.html` and the invite note is still there. A redesign that renames one fails CI before the monitor goes red.

CI doesn't run the spec (it isn't a `tests/*.test.mjs` file) and it isn't run against the live site from here.
