// F16 (#81): a print can't get stuck. The pure rules for where a print comes to rest, in web/layout.js:
// 40 px of it stays on its screen, a print across a shared edge snaps fully onto the screen its centre is on,
// a screen smaller than the print can't take it, and a dragged print changes screen only past a small buffer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../web/layout.js';

// imported this way so a missing helper fails on an assertion, not on the import
const fn = (n) => (typeof L[n] === 'function' ? L[n] : () => assert.fail(`web/layout.js exports ${n}()`));
const { KEEP_ON, SEAM_BUFFER } = L;
const [keepOn, fitInside, inView, canTake, stickyAnchor, settle] = ['keepOn', 'fitInside', 'inView', 'canTake', 'stickyAnchor', 'settle'].map(fn);

const scr = { w: 1000, h: 800 };
const P = (x, y) => ({ x, y, w: 150, h: 150 });

test('the limits are named: 40 px kept on screen, a 24 px buffer at a shared edge', () => {
  assert.equal(KEEP_ON, 40);
  assert.equal(SEAM_BUFFER, 24);
});

test('a print pushed past any outer edge keeps 40 px of its width and of its height on its screen', () => {
  assert.deepEqual(keepOn(P(-500, 100), scr), { x: 40 - 150, y: 100 }, 'left');
  assert.deepEqual(keepOn(P(5000, 100), scr), { x: 1000 - 40, y: 100 }, 'right');
  assert.deepEqual(keepOn(P(100, -900), scr), { x: 100, y: 40 - 150 }, 'top');
  assert.deepEqual(keepOn(P(100, 9000), scr), { x: 100, y: 800 - 40 }, 'bottom');
  assert.deepEqual(keepOn(P(-500, 9000), scr), { x: -110, y: 760 }, 'a corner');
});

test('a print already showing 40 px or more stays exactly where it is', () => {
  for (const b of [P(100, 100), P(-110, 0), P(960, 760), P(0, 0)]) assert.deepEqual(keepOn(b, scr), { x: b.x, y: b.y });
});

test('a print smaller than 40 px keeps all of itself on screen', () => {
  assert.deepEqual(keepOn({ x: -100, y: 2000, w: 20, h: 30 }, scr), { x: 0, y: 770 });
});

test('fitting a print inside its screen moves it fully on, and leaves one already inside alone', () => {
  assert.deepEqual(fitInside(P(-30, 700), scr), { x: 0, y: 650 });
  assert.deepEqual(fitInside(P(900, -10), scr), { x: 850, y: 0 });
  assert.deepEqual(fitInside(P(200, 300), scr), { x: 200, y: 300 });
  assert.deepEqual(fitInside({ x: 50, y: 50, w: 1200, h: 100 }, scr), { x: 0, y: 50 }, 'wider than the screen: its left edge shows');
});

test('in view means fully inside the screen', () => {
  assert.equal(inView(P(0, 0), scr), true);
  assert.equal(inView(P(850, 650), scr), true);
  assert.equal(inView(P(851, 0), scr), false);
  assert.equal(inView(P(-1, 0), scr), false);
  assert.equal(inView(P(0, -5000), scr), false);
});

test('a screen smaller than the print in either direction can\'t take it', () => {
  assert.equal(canTake({ w: 390, h: 844 }, P(0, 0)), true);
  assert.equal(canTake({ w: 150, h: 150 }, P(0, 0)), true);
  assert.equal(canTake({ w: 149, h: 844 }, P(0, 0)), false);
  assert.equal(canTake({ w: 390, h: 100 }, P(0, 0)), false);
  assert.equal(canTake(undefined, P(0, 0)), false, 'no screen at all');
});

// two screens side by side: me at 0..1000, them at 1000..1390
const rects = { me: { x: 0, y: 0, w: 1000, h: 800 }, them: { x: 1000, y: 0, w: 390, h: 844 } };

test('while dragged, a print changes screen only once its centre is the buffer past the shared edge', () => {
  assert.equal(stickyAnchor('me', 1010, 400, rects, SEAM_BUFFER), 'me', '10 px past: still mine');
  assert.equal(stickyAnchor('me', 1023, 400, rects, SEAM_BUFFER), 'me', '23 px past: still mine');
  assert.equal(stickyAnchor('me', 1024, 400, rects, SEAM_BUFFER), 'them', '24 px past: theirs');
  assert.equal(stickyAnchor('them', 990, 400, rects, SEAM_BUFFER), 'them', 'and back the other way: no flick back');
  assert.equal(stickyAnchor('them', 970, 400, rects, SEAM_BUFFER), 'me');
});

test('with no buffer the screen under the centre wins; off every screen the anchor stays; a gone anchor gives way at once', () => {
  assert.equal(stickyAnchor('me', 1001, 400, rects), 'them');
  assert.equal(stickyAnchor('me', 5000, 400, rects, SEAM_BUFFER), 'me');
  assert.equal(stickyAnchor('gone', 1001, 400, rects, SEAM_BUFFER), 'them');
});

test('a print let go across a shared edge snaps fully onto the screen its centre is on', () => {
  // centre at 1050 (on theirs), left edge over mine: fully on theirs, local to their screen
  assert.deepEqual(settle({ x: 975, y: 300, w: 150, h: 150 }, 'them', rects), { anchor: 'them', x: 0, y: 300 });
  // centre at 950 (on mine), right edge over theirs: fully on mine
  assert.deepEqual(settle({ x: 875, y: 300, w: 150, h: 150 }, 'me', rects), { anchor: 'me', x: 850, y: 300 });
});

test('a print let go at an outer edge, touching no other screen, only keeps its 40 px', () => {
  assert.deepEqual(settle({ x: -60, y: 300, w: 150, h: 150 }, 'me', rects), { anchor: 'me', x: -60, y: 300 });
  assert.deepEqual(settle({ x: 1300, y: 760, w: 150, h: 150 }, 'them', rects), { anchor: 'them', x: 300, y: 760 }, 'below their screen: only the 40 px');
  assert.deepEqual(settle({ x: 1300, y: 900, w: 150, h: 150 }, 'them', rects), { anchor: 'them', x: 300, y: 804 });
});
