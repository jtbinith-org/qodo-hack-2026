// heap2 part 2 (owner, 29 Nov): the top bar and the menu. On a laptop the bar reads he[a]p | the heap's name |
// people and Invite | Join a screen, Map | Add, Picked | menu, with line icons. The menu is grouped into cards
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const css = (html.match(/<style>([\s\S]*?)<\/style>/) || [, ''])[1];
const top = (html.match(/<header id="top" hidden>([\s\S]*?)<\/header>/) || [, ''])[1];
const menu = (html.match(/<div id="menubox" class="pop" hidden>([\s\S]*?)<!-- \/menubox -->/) || [, ''])[1];

test('the top bar, left to right, with its icons', () => {
  const ids = [...top.matchAll(/id="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, ['heapname', 'heapsub', 'people', 'invitetop', 'joinbtn', 'mapbtn', 'topacts', 'menu']);
  assert.match(top, /^\s*<span class="topmark" aria-hidden="true">he<i><\/i>p<\/span>/);
  assert.match(top, /<button id="joinbtn" type="button" aria-label="Join a screen"><i class="ic" style="--ic:url\(img\/ic\/join\.svg\)" aria-hidden="true"><\/i><span class="long">Join a screen<\/span><span class="short">Join<\/span><\/button>/);
  assert.match(top, /<button id="menu"[^>]*><i class="ic" style="--ic:url\(img\/ic\/menu\.svg\)" aria-hidden="true"><\/i><\/button>/);
  for (const i of ['join', 'people', 'invite', 'list', 'details', 'leave', 'end', 'menu']) assert.ok(existsSync(new URL(`../web/img/ic/${i}.svg`, import.meta.url)), i);
  assert.match(html, /\$\('invitetop'\)\.onclick = \(\) => \$\('invite'\)\.click\(\);/);
});

test('Invite and the wordmark are for laptops; phones keep the short bar', () => {
  assert.match(css, /#invitetop, \.tsep \{ display: none; \}/);
  assert.match(css, /\.topmark \{ display: none; \}/);
  assert.match(css, /@media \(min-width: 1000px\) \{[^@]*#top #invitetop \{ display: inline-flex;/);
  assert.match(css, /#menubox #invite \{ display: none; \}   \/\* on a laptop Invite lives in the top bar \*\//);
});

test('the menu: Screens, People, View, Photos, then leaving and ending apart; the ids are kept', () => {
  assert.deepEqual([...menu.matchAll(/<p class="mgroup">([^<]+)<\/p>/g)].map((m) => m[1]), ['Screens', 'People', 'View', 'Photos']);
  const order = [...menu.matchAll(/id="(joinhow|peoplebtn|invite|listview|keep|leave|endheap|info|closemenu)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ['joinhow', 'peoplebtn', 'invite', 'listview', 'keep', 'leave', 'endheap', 'info', 'closemenu']);
  assert.match(menu, /<div class="mcard danger">\s*<button type="button" class="item" id="leave">/);
  assert.match(menu, /<input id="keep" type="checkbox" role="switch">/);
  assert.match(css, /#menubox #keep \{ appearance: none;/);
});

test('just above 1000px the bar drops the wordmark and the long Join label so everything fits (Qodo on #192)', () => {
  assert.match(css, /@media \(min-width: 1000px\) and \(max-width: 1199px\) \{ \.topmark \{ display: none !important; \} #top #joinbtn \.long \{ display: none !important; \} #top #joinbtn \.short \{ display: inline !important; \} \}/);
  assert.match(css, /#top \.title \{[^}]*min-width: 0;/);
});

test('the menu scrolls on a short phone instead of running off the top (Qodo on #192)', () => {
  assert.match(css, /#menubox \.sheet \{[^}]*max-height: calc\(100dvh - 12px\); overflow-y: auto; overscroll-behavior: contain;/);
});
