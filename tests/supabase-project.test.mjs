// The room server moved to a new free Supabase project (owner, 29 Nov): the old one went past the
// free plan's 2 million Realtime messages a month, almost all of it from tests, and was paused
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const net = readFileSync(new URL('../web/net.js', import.meta.url), 'utf8');

test('heap uses the new Supabase project, with only its publishable key', () => {
  assert.match(net, /const SUPABASE_URL = 'https:\/\/nyvutckalryqakntkluw\.supabase\.co';/);
  assert.match(net, /const SUPABASE_KEY = 'sb_publishable_WWjUYI8jl1F4_yvW43gjmw_D85r44LV';/);
  assert.doesNotMatch(net, /aimoujzdcaxkejraattw/, 'not the paused project');
  assert.doesNotMatch(net, /sb_secret_|service_role/, 'never a secret key');
});
