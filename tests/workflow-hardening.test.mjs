// #197: Arnica's scan (Day 16) found the GitHub token left in checkouts and Pages permissions on the build job.
// These pin the fix: no saved token, the narrowest permissions, and only this repository deploys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const dir = new URL('../.github/workflows/', import.meta.url);
const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
const read = (f) => readFileSync(new URL(f, dir), 'utf8');
const pages = read('pages.yml');

// the text of one job: from its "  name:" line to the next job at the same indent
const job = (wf, name) => {
  const m = wf.match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [\\w-]+:\\n|$)`));
  assert.ok(m, `job ${name} exists`);
  return m[1];
};

test('every checkout leaves no GitHub token behind (persist-credentials: false)', () => {
  for (const f of files) {
    const wf = read(f);
    const steps = wf.split(/\n\s*- /).filter((s) => /uses: actions\/checkout@/.test(s));
    for (const s of steps) assert.match(s, /persist-credentials: false/, `${f}: ${s.split('\n')[0]}`);
  }
});

test('pages.yml grants only contents: read at the top; Pages and OIDC write are on the deploy job alone', () => {
  const top = pages.slice(0, pages.indexOf('\njobs:'));
  assert.match(top, /\npermissions:\n  contents: read\n/);
  assert.doesNotMatch(top, /pages: write|id-token: write/);
  assert.doesNotMatch(job(pages, 'build'), /pages: write|id-token: write/);
  const deploy = job(pages, 'deploy');
  assert.match(deploy, /permissions:[\s\S]*pages: write/);
  assert.match(deploy, /permissions:[\s\S]*id-token: write/);
});

test('only this repository deploys, so a fork with Actions on never publishes a copy of the site', () => {
  for (const name of ['build', 'deploy']) {
    assert.match(job(pages, name), /if: github\.repository == 'jtbinith\/qodo-hack-2026'/, name);
  }
});

test('tests write invisible characters as escapes, so a reader can see them', () => {
  for (const f of ['share.test.mjs', 'review160.test.mjs', 'name.test.mjs']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/u, f);
  }
});

// #268 (Qodo's whole-project review): a tag can be moved to other code, a commit can't. Every action is
// pinned to a full commit SHA, with the tag it was read from in a comment so a reader knows the version.
test('every uses: is pinned to a full commit SHA, with its tag in a comment', () => {
  let n = 0;
  for (const f of files) {
    for (const line of read(f).split('\n').filter((l) => /^\s*(-\s+)?uses:/.test(l))) {
      n++;
      assert.match(line, /uses: [\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+(\.\d+)*\s*$/, `${f}: ${line.trim()}`);
    }
  }
  assert.ok(n >= 5, `found ${n} uses: lines`);
});
