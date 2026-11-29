// The Checkly monitor (monitoring/checkly/heap-invite-qr.spec.js) runs every hour against the live
// heap, in Checkly, not in CI. This test keeps it honest in CI: every element it finds by ID must
// still be on heap's pages, so a redesign that renames one fails here before the monitor goes red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Read this way so a missing file fails on an assertion, not on the read
const read = (path) => { try { return readFileSync(new URL(path, import.meta.url), 'utf8'); } catch { return ''; } };
const spec = read('../monitoring/checkly/heap-invite-qr.spec.js');
const pages = { 'web/index.html': read('../web/index.html'), 'web/site.html': read('../web/site.html') };
const ids = [...new Set([...spec.matchAll(/locator\('#([\w-]+)/g)].map((m) => m[1]))];
const idIn = (html, id) => new RegExp(`\\sid="${id}"`).test(html);

test('the Checkly monitor is in the repo and finds the heap by element IDs', () => {
  assert.ok(spec.length > 0, 'monitoring/checkly/heap-invite-qr.spec.js exists');
  for (const id of ['herostart', 's-name', 'yourname', 'go', 'invitebox', 'link', 'invcode', 'qr']) assert.ok(ids.includes(id), `the monitor uses #${id}`);
});

test("every ID the Checkly monitor uses is on heap's pages", () => {
  assert.ok(ids.length > 0, 'the monitor uses some IDs');
  for (const id of ids) {
    const where = Object.keys(pages).filter((f) => idIn(pages[f], id));
    assert.ok(where.length > 0, `#${id} (used by the Checkly monitor) is in web/index.html or web/site.html`);
  }
});

test("the invite note the monitor checks is still in Invite's .warn", () => {
  const note = spec.match(/const INVITE_NOTE = '([^']+)'/)?.[1];
  assert.ok(note, 'the monitor names its INVITE_NOTE');
  const box = pages['web/index.html'].match(/<div id="invitebox"[\s\S]*?<!-- \/invitebox -->/)?.[0] || '';
  // any element whose class list includes warn, with its text even if it's nested (Qodo on #214)
  const warns = [...box.matchAll(/<(\w+)[^>]*\bclass="[^"]*\bwarn\b[^"]*"[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' '));
  assert.ok(warns.some((w) => w.includes(note)), `an element with class warn in Invite says "${note}" (found ${JSON.stringify(warns)})`);
});

test('the monitor holds no email address or local path', () => {
  assert.ok(spec.length > 0, 'the monitor exists');
  assert.doesNotMatch(spec, /[\w.+-]+@[\w-]+\.[\w.]+/, 'no email address');
  assert.doesNotMatch(spec, /\/home\/|\/Users\/|[A-Z]:\\/, 'no local path');
});

test("the monitor checks the QR code holds this heap's link, module by module (Qodo on #214)", () => {
  assert.match(spec, /const want = window\.qrcode\(0, 'M'\); want\.addData\(link\); want\.make\(\);/, 'builds the expected code from #link with the same settings drawQr uses');
  assert.match(pages['web/index.html'], /const qr = window\.qrcode\(0, 'M'\); qr\.addData\(text\); qr\.make\(\);/, "drawQr still uses those settings");
  assert.match(spec, /want\.isDark\(r, k\) !== dark\(r, k\)/, 'compares every module');
  assert.match(spec, /expect\(qr\.mismatched, [^)]*\)\.toBe\(0\);/, 'fails on any mismatch');
});
