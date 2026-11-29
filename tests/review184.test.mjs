// Qodo's review of #184: the fixes for all 5 findings
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const css = (html.match(/<style>([\s\S]*?)<\/style>/) || [, ''])[1];

test('1: the Code tab always means joining, so a full heap or a wrong code comes back to the right tabs', () => {
  assert.match(html, /if \(k === 'code'\) pending\.mode = 'join';   \/\/ a code is always for joining/);
});

test('2: Try again only rejoins a heap that is still there', () => {
  assert.match(html, /\$\('waitagain'\)\.onclick = \(\) => \{ \$\('code'\)\.value = why\.code; askName\('join', why\.code\); pending\.typed = true; \};/);
});

test('3: while the popup is open, nothing behind it can be reached with the keyboard', () => {
  assert.match(html, /for \(const el of document\.body\.children\) if \(el !== \$\('lobby'\) && !el\.matches\('\[aria-live\], \[role="status"\], \[role="alert"\], script'\)\) el\.inert = open;/);
});

test('4: closing the popup puts focus back where it was on the website', () => {
  assert.match(html, /if \(open && !wasOpen\) setupFrom = deepActive\(\);/);
  assert.match(html, /if \(!open && wasOpen && k === 'home'\) \{ setupFrom\?\.isConnected && setupFrom\.focus\(\); setupFrom = null; \}/);
  assert.match(html, /const deepActive = \(\) => \{ let a = document\.activeElement; while \(a\?\.shadowRoot\?\.activeElement\) a = a\.shadowRoot\.activeElement; return a; \};/);
});

test('5: on a narrow phone the tabs fit beside the close button', () => {
  assert.match(css, /#setuptabs button \{[^}]*min-width: 0;/);
  assert.match(css, /@media \(max-width: 400px\) \{ #setuptabs button \{ padding: 10px 10px 11px; gap: 6px; \} #setuptabs button b \{ display: none; \} \}/);
});

test('re-review 1: starting or joining closes the popup first, so the heap behind it can be used', () => {
  assert.match(html, /function start\(room, again = false\) \{\n  if \(!\$\('setup'\)\.hidden\) screen\('home'\);   \/\/ the popup and what it made inert go before the heap shows \(Qodo on #184\)\n  \$\('lobby'\)\.hidden = true;/);
});
