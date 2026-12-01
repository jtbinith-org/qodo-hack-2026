// CI runs `npm test` on every PR into main: the unit tests, then the two-browser test against the room server's
// stand-in (#180). It never runs the live room server: on 29 Nov CI running the two-browser test against it on every
// push took heap past the free plan's 2 million Realtime messages a month
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ci = readFileSync(new URL('../.github/workflows/tests.yml', import.meta.url), 'utf8');

test('CI runs npm test: the unit tests, then the two-browser test against the stand-in', () => {
  assert.match(ci, /- run: npm run test:unit/);
  assert.match(ci, /npm run test:browsers/);
  assert.ok(ci.indexOf('npm run test:unit') < ci.indexOf('npm run test:browsers'), 'unit tests first');
});

test('CI never runs the live room server', () => {
  assert.doesNotMatch(ci, /--live|test:browsers:live/);
  assert.doesNotMatch(ci, /secrets\./, 'it needs no secrets');
  assert.match(ci, /free plan/i, 'says why');
});

test('a failed two-browser run is re-run once, with a warning on the run (#100)', () => {
  assert.match(ci, /npm run test:browsers \|\| \{ echo "::warning::[^"]+"; npm run test:browsers; \}/);
});
