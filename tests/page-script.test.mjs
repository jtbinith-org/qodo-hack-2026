// The page's own script is checked as a module: a name declared twice or a typo stops the whole app, and the
// regex tests elsewhere can't see that (29 Nov: a second `refused` blanked the home page)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test("index.html's module script parses", () => {
  const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  const scripts = [...html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length >= 1);
  const dir = mkdtempSync(join(tmpdir(), 'heap-page-'));
  scripts.forEach((code, i) => {
    const f = join(dir, `page-${i}.mjs`); writeFileSync(f, code);
    const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  });
});
