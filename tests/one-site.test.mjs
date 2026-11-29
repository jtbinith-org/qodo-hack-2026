// One site (owner, 29 Nov): /heap/ is the website and the app together. The approved home page design is the
// app's home screen, in its own shadow root so its styles and the app's can't touch each other; its Start a
// heap and Join with a code run the app's own Start and Join in place
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const at = (p) => new URL('../' + p, import.meta.url);
const site = readFileSync(at('web/site.html'), 'utf8');
const app = readFileSync(at('web/index.html'), 'utf8');
const js = readFileSync(at('web/site.js'), 'utf8');
const wf = readFileSync(at('.github/workflows/pages.yml'), 'utf8');

test('the home page design and everything it loads live with the app', () => {
  for (const s of ['hp-hero', 'hp-scroll', 'hp-wordmark']) assert.match(site, new RegExp(`<iframe[^>]*src="scenes/${s}\\.html\\?`), s);
  for (const f of ['scenes/hp-hero.html', 'scenes/hp-scroll.html', 'scenes/hp-wordmark.html', 'scenes/hp-look.js', 'scenes/icons/a.svg', 'scenes/vendor/three.module.js',
    'scenes/vendor/three.core.js', 'scenes/vendor/three-LICENSE', 'scenes/vendor/addons/utils/BufferGeometryUtils.js', 'scenes/fonts/anton-latin-400-normal.woff2',
    'scenes/fonts/anton-LICENSE', 'scenes/fonts/schibsted-grotesk-latin-700-normal.woff2', 'scenes/fonts/schibsted-grotesk-LICENSE', 'img/a.svg']) assert.ok(existsSync(at('web/' + f)), f);
  for (const m of site.matchAll(/src="(img\/[^"]+)"/g)) assert.ok(existsSync(at('web/' + m[1])), m[1]);
  assert.ok(!existsSync(at('home/index.html')), 'no separate website');
});

test('its buttons run the app in place, not a link to another page', () => {
  assert.doesNotMatch(site, /APP_URL|href="app\//);
  assert.match(site, /<a class="btn solid" id="herostart" href="#start" data-act="start">/);
  assert.match(site, /<a class="btn" id="herojoin" href="#join" data-act="join">/);
  assert.equal([...site.matchAll(/data-act="start"/g)].length, 3, 'the nav, the hero and the sign-off');
  assert.equal([...site.matchAll(/data-act="join"/g)].length, 2, 'the nav and the hero');
  assert.match(js, /if \(act === 'start'\) start\(\); else if \(act === 'join'\) join\(\);/);
});

test('it is the app’s home screen, in a shadow root that the page scrolls', () => {
  assert.match(app, /<div id="s-home" class="site"><div id="heapsite"><\/div>/);
  assert.match(app, /import\('\.\/site\.js'\)\.then\(\(\{ mountSite \}\) => mountSite\(\{ host: \$\('heapsite'\), scroller: \$\('lobby'\), start: \(\) => \$\('new'\)\.click\(\), join: \(\) => \$\('joinwith'\)\.click\(\), demo: \(\) => location\.assign\(location\.pathname \+ '\?demo'\) \}\)\)/);
  assert.match(js, /host\.attachShadow\(\{ mode: 'open' \}\)/);
  assert.match(js, /const res = await fetch\('site\.html'\);/);
  assert.match(js, /scroller\.addEventListener\('scroll'/);
  assert.doesNotMatch(site, /:root \{|^\s*html \{|^\s*body \{/m, 'its styles are for its own root');
  assert.match(site, /:host \{ display: block; --ink: #382A2B;/);
});

test('one address: Pages publishes the whole thing at /heap/, and /heap/app/ links from before still work', () => {
  const lines = wf.split('\n').map((l) => l.trim());
  assert.ok(lines.includes('cp -R web/. _site/heap/'));
  assert.ok(!lines.some((l) => /home\/|_site\/heap\/app/.test(l)));
  const fwd = readFileSync(at('web/app/index.html'), 'utf8');
  assert.match(fwd, /location\.replace\('\.\.\/' \+ location\.search \+ location\.hash\)/);
});

test('the app still calls the shared space a heap, never a table', () => {
  for (const s of ['<b>The heap is empty</b>', '<h2 id="sharetitle">Add to the heap</h2>', 'The heap closes for everyone. People get 5 minutes to save photos they haven’t saved yet.',
    '‹ Heap</button>', 'Drag one out to put it on the heap or send it.', '`${added} on the heap`', "'Nothing on the heap yet.'", "'Decks on the heap'"]) assert.ok(app.includes(s), s);
});

test('what the page says about privacy stays true', () => {
  assert.match(site, /<strong>Device to device<\/strong><span>Photos go from screen to screen\. Nothing is stored on a server\.<\/span>/);
  assert.match(site, /<summary>Can anyone else see my photos\?<\/summary><p>Not once you’ve checked\./);
});

test('Join with a code opens the code screen even for a tab that was in a heap before; an invite link still wins', async () => {
  const { pickRoom } = await import('../web/invite.js');
  assert.deepEqual(pickRoom('', 'ABCDEFGHJK', '#join'), { fill: '', join: null, from: 'join' });
  assert.equal(pickRoom('?room=ABCDEFGHJK&auto', 'BCDEFGHJKM', '#join').join, 'ABCDEFGHJK');
  assert.match(app, /else if \(opening\.from === 'join'\) \$\('joinwith'\)\.click\(\);/);
});
