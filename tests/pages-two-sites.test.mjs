// #157: one Pages deploy, two apps. universal sharing stays at the root (frozen at a tag), heap (its website and the app
// together, 29 Nov) is at /heap/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as invite from '../web/invite.js';

const wf = readFileSync(new URL('../.github/workflows/pages.yml', import.meta.url), 'utf8');

// the steps as written lines, so one copy can't stand in for the other (Qodo on #159)
const lines = wf.split('\n').map((l) => l.trim());
// pinned to the tag's commit, so moving the tag can't change what the root serves
const FROZEN = '4e58f6f80f007e37235af59af21c2a670d4ac203';   // universal-sharing-final
// actions are pinned to a commit, with the tag in a comment (#268)
const checkout = wf.match(new RegExp(`uses: actions/checkout@[0-9a-f]{40} # v\\d+\\s*\\n\\s*with:\\s*\\n\\s*ref: ${FROZEN}\\s*(?:#[^\\n]*)?\\n\\s*path: (\\S+)`));

test('the root is built from the universal-sharing-final commit, pinned', () => {
  assert.ok(checkout, 'a checkout of the frozen tag into its own folder');
  assert.ok(lines.includes(`cp -R ${checkout[1]}/web/. _site/`), "the tag's web/ is copied to the site root");
});

test("the root copy is the tag's, not main's", () => {
  assert.ok(!lines.includes('cp -R web/. _site/'), "main's web/ isn't copied to the root");
});

test("heap at /heap/ is main's web/", () => {
  assert.ok(lines.includes('cp -R web/. _site/heap/'), "main's web/ is copied to /heap/");
});

test('the uploaded site is the combined folder, not web/ alone', () => {
  assert.match(wf, /upload-pages-artifact@[0-9a-f]{40} # v\d+[\s\S]*?path:\s*_site/);
  assert.doesNotMatch(wf, /upload-pages-artifact@[\s\S]*?path:\s*web\s*$/m);
});

test('an invite made at /heap/ opens /heap/, and one at the root opens the root', () => {
  assert.equal(invite.inviteLink('https://jtbinith.github.io/qodo-hack-2026/heap/', 'ABCDEFGHJK'), 'https://jtbinith.github.io/qodo-hack-2026/heap/?room=ABCDEFGHJK&auto');
  assert.equal(invite.inviteLink('https://jtbinith.github.io/qodo-hack-2026/', 'ABCDEFGHJK'), 'https://jtbinith.github.io/qodo-hack-2026/?room=ABCDEFGHJK&auto');
});

test('the frozen root site uses the same room server as /heap/: its address and key come from web/net.js at build time', () => {
  assert.match(wf, /url=\$\(grep -o "SUPABASE_URL = '\[\^'\]\*'" web\/net\.js\); key=\$\(grep -o "SUPABASE_KEY = '\[\^'\]\*'" web\/net\.js\)/);
  assert.match(wf, /sed -i "s\|SUPABASE_URL = '\[\^'\]\*'\|\$url\|; s\|SUPABASE_KEY = '\[\^'\]\*'\|\$key\|" frozen\/web\/net\.js/);
  assert.match(wf, /grep -q "\$url" frozen\/web\/net\.js && grep -q "\$key" frozen\/web\/net\.js/, 'the build fails if the swap didn’t happen');
  assert.ok(wf.indexOf('frozen/web/net.js') < wf.indexOf('cp -R frozen/web/. _site/'), 'before it is copied in');
});
