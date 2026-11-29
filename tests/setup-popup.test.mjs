// Code, name and joining in one popup with tabs (owner, 29 Nov): over the website, centred on a laptop and a
// sheet from the bottom on a phone, like a browser window's tabs. The last tab says how joining went
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const css = (html.match(/<style>([\s\S]*?)<\/style>/) || [, ''])[1];
const setup = (html.match(/<div id="setup" class="setup" role="dialog" aria-modal="true" aria-labelledby="setuptabs" hidden>([\s\S]*?)<\/div><!-- \/setup -->/) || [, ''])[1];

test('one popup holds the code, the name and the join, in that order, with tabs and a close button', () => {
  assert.ok(setup, 'the popup');
  assert.deepEqual([...setup.matchAll(/<button type="button" role="tab" data-step="([a-z]+)"[^>]*><b>(\d)<\/b>([^<]+)<\/button>/g)].map((m) => [m[1], m[2], m[3]]),
    [['code', '1', 'Code'], ['name', '2', 'Name'], ['wait', '3', 'Join']]);
  assert.match(setup, /<button type="button" id="setupclose" aria-label="Close">×<\/button>/);
  const at = (k) => setup.indexOf(`id="s-${k}"`);
  assert.ok(at('code') > 0 && at('code') < at('name') && at('name') < at('wait'), 'the three steps are in it');
  assert.doesNotMatch(setup, /‹ Back/, 'the tabs and × replace Back');
});

test('the website stays behind the popup; Start a heap has only the Name tab', () => {
  assert.match(html, /const SETUP = \['code', 'name', 'wait'\];/);
  assert.match(html, /const open = SETUP\.includes\(k\)/);
  assert.match(html, /\$\('setup'\)\.hidden = !open;/);
  assert.match(html, /\$\('s-home'\)\.hidden = k !== 'home' && !open; \$\('s-home'\)\.inert = open;/);
  assert.match(html, /const tabsFor = \(\) => \(pending\.mode === 'start' \? \['name'\] : \['code', 'name', 'wait'\]\);/);
});

test('a finished tab takes you back to it; the ones ahead wait their turn', () => {
  assert.match(html, /function showTabs\(k\) \{/);
  assert.match(html, /b\.setAttribute\('aria-selected', String\(s === k\)\);/);
  assert.match(html, /b\.disabled = s !== k && \(!done \|\| k === 'wait'\);   \/\/ while joining, the earlier tabs wait: Cancel goes back/);
  assert.match(html, /\$\('setuptabs'\)\.onclick = \(e\) => \{ const s = e\.target\.closest\('\[data-step\]'\)\?\.dataset\.step; if \(s && !e\.target\.closest\('button'\)\.disabled\) screen\(s\); \};/);
  assert.match(html, /\$\('setupclose'\)\.onclick = \(\) => \(\$\('s-wait'\)\.hidden \? screen\('home'\) : \$\('waitcancel'\)\.click\(\)\);/);
});

test('the Join tab says how it went: waiting, or not let in this time with Try again and Home', () => {
  assert.match(html, /<div class="step" id="s-wait" hidden>[\s\S]*<button type="button" id="waitagain" class="big" hidden>Try again<\/button>[\s\S]*<button type="button" id="waithome" hidden>Home<\/button>/);
  assert.match(html, /bounce\(\{ k: 'no', host, code: room \}\)/);
  assert.match(html, /else if \(why\?\.k === 'no'\) notLetIn\(why\);/);
  assert.match(html, /function notLetIn\(why\) \{[\s\S]*?\$\('waittitle'\)\.textContent = `\$\{why\.host\} didn’t let you in this time`;[\s\S]*?screen\('wait'\);/);
});

test('centred on a laptop, a sheet from the bottom on a phone, in the website’s look', () => {
  assert.match(css, /#setup \{[^}]*position: fixed; inset: 0; z-index: 20;[^}]*background: var\(--scrim\)/, 'above the website’s sticky nav');
  assert.match(css, /#setup \.panel \{[^}]*border: 2px solid var\(--ink\);[^}]*border-radius: 22px 22px 0 0/);
  assert.match(css, /@media \(min-width: 700px\) \{ #setup \{ align-items: center; \} #setup \.panel \{[^}]*border-radius: 22px;/);
  assert.match(css, /#setuptabs button\[aria-selected="true"\] \{[^}]*background: var\(--paper\)/);
  assert.match(css, /#setup \.step \{[^}]*min-height: 0/);
});

test('the tabs are numbered by what is shown: Start a heap’s only tab is 1 Name (owner, 29 Nov)', () => {
  assert.match(html, /if \(i >= 0\) b\.querySelector\('b'\)\.textContent = String\(i \+ 1\);   \/\/ numbered among the tabs shown/);
});
