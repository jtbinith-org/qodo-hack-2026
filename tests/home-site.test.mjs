// The home page is a website of its own (owner, 29 Nov): home/ is published at /heap/ and the app moves to
// /heap/app/. The page is the approved home-final design, as it is; its 3D scenes play in frames from home/scenes/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const at = (p) => new URL('../' + p, import.meta.url);
const page = readFileSync(at('home/index.html'), 'utf8');
const app = readFileSync(at('web/index.html'), 'utf8');
const wf = readFileSync(at('.github/workflows/pages.yml'), 'utf8');

test('the page and everything it loads are in home/', () => {
  for (const s of ['hp-hero', 'hp-scroll', 'hp-wordmark']) assert.match(page, new RegExp(`<iframe[^>]*src="scenes/${s}\\.html\\?`), s);
  for (const f of ['scenes/hp-hero.html', 'scenes/hp-scroll.html', 'scenes/hp-wordmark.html', 'scenes/hp-look.js', 'scenes/icons/a.svg',
    'scenes/vendor/three.module.js', 'scenes/vendor/three.core.js', 'scenes/vendor/three-LICENSE', 'scenes/vendor/addons/utils/BufferGeometryUtils.js',
    'scenes/fonts/anton-latin-400-normal.woff2', 'scenes/fonts/anton-LICENSE', 'scenes/fonts/schibsted-grotesk-latin-700-normal.woff2', 'scenes/fonts/schibsted-grotesk-LICENSE',
    'fonts/anton-LICENSE', 'fonts/schibsted-grotesk-LICENSE', 'img/a.svg']) assert.ok(existsSync(at('home/' + f)), f);
  for (const m of page.matchAll(/src="(img\/[^"]+)"/g)) assert.ok(existsSync(at('home/' + m[1])), m[1]);
});

test('Start a heap and Join with a code open the app next to the page, wherever it is served', () => {
  assert.match(page, /const APP_URL = new URL\('app\/', location\.href\)\.href;/);
  assert.doesNotMatch(page, /const APP_URL = 'https:/);
  assert.match(page, /href="APP_URL#join"/);
});

test('an invite link or QR code made before the move (/heap/?room=…) still opens the app', () => {
  const head = page.slice(0, page.indexOf('</head>'));
  assert.match(head, /if \(new URLSearchParams\(location\.search\)\.has\('room'\)\) location\.replace\('app\/' \+ location\.search \+ location\.hash\);/);
});

test('Pages publishes the page at /heap/ and the app at /heap/app/', () => {
  const lines = wf.split('\n').map((l) => l.trim());
  assert.ok(lines.includes('mkdir -p _site/heap/app'));
  assert.ok(lines.includes('cp -R home/. _site/heap/'));
  assert.ok(lines.includes('cp -R web/. _site/heap/app/'));
});

test('the app calls the shared space a heap, never a table', () => {
  for (const s of ['<b>The heap is empty</b>', '<h2 id="sharetitle">Add to the heap</h2>', 'The heap closes for everyone. People get 5 minutes to save photos they haven’t saved yet.',
    '‹ Heap</button>', 'Drag one out to put it on the heap or send it.', '`${added} on the heap`', "'Nothing on the heap yet.'", "'Decks on the heap'"]) assert.ok(app.includes(s), s);
  const shown = app.replace(/\/\/[^\n]*/g, '');   // comments may still say table: only what people see counts
  assert.doesNotMatch(shown, /The table is empty|Add to the table|table closes|‹ Table|on the table/);
});

test('what the page says about where photos go is true even when two screens can only reach each other through the room server', () => {
  assert.doesNotMatch(page, /go straight from one screen/);
  assert.match(page, /<strong>Device to device<\/strong><span>Photos go from screen to screen\. Nothing is stored on a server\.<\/span>/);
  // the promise holds once the check words match: until then the keys come through the room server unchecked (Qodo on #181)
  assert.match(page, /<details><summary>Can anyone else see my photos\?<\/summary><p>Not once you’ve checked\. When someone joins, both screens show four check words: if they match, nobody is in the middle, not even our room server\. If two screens can’t reach each other directly, the photos pass through that server encrypted\.<\/p><\/details>/);
  assert.doesNotMatch(page, /so it can’t see them/);
});

test('Join with a code opens the code screen even for a tab that was in a heap before; an invite link still wins', async () => {
  const { pickRoom } = await import('../web/invite.js');
  assert.deepEqual(pickRoom('', 'ABCDEFGHJK', '#join'), { fill: '', join: null, from: 'join' }, 'not back into the remembered heap');
  assert.deepEqual(pickRoom('', null, '#join'), { fill: '', join: null, from: 'join' });
  assert.equal(pickRoom('?room=ABCDEFGHJK&auto', 'BCDEFGHJKM', '#join').join, 'ABCDEFGHJK', 'an invite link is the newest choice');
  assert.equal(pickRoom('', 'ABCDEFGHJK').join, 'ABCDEFGHJK', 'without #join, the tab goes back in as before');
  assert.match(app, /const opening = pickRoom\(location\.search, stored\.get\(\), location\.hash\);/);
  assert.match(app, /if \(location\.hash === '#join'\) history\.replaceState\(null, '', location\.pathname \+ location\.search\);   \/\/ used once/);
  assert.match(app, /else if \(opening\.from === 'join'\) \$\('joinwith'\)\.click\(\);/);
});
