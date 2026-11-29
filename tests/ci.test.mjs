// CI runs the unit tests only (owner, 29 Nov): the two-browser test uses the real Supabase project, and
// CI running it on every push took heap past the free plan's 2 million Realtime messages a month
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ci = readFileSync(new URL('../.github/workflows/tests.yml', import.meta.url), 'utf8');

test('CI runs the unit tests and not the two-browser test, which would use the live room server', () => {
  assert.match(ci, /- run: npm run test:unit/);
  assert.doesNotMatch(ci, /test:browsers|two-browser\.mjs/);
  assert.match(ci, /free plan/i, 'says why');
});
