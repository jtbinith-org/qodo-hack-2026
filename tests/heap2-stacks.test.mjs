// heap2 part 3 (owner, 29 Nov): photo stacks on the heap. A wider fan, the cards behind tinted, a big count tab in
// the top card's corner, and the pill under a stack says only whose it is; joined screens get a soft rounded outline
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const frame = (html.match(/function frame\(\) {([\s\S]*?)\n}\nframe\(\);/) || [, ''])[1];

test('the cards behind fan out wider and are tinted', () => {
  assert.match(frame, /ctx\.translate\(i \* p\.w \* 0\.075, -i \* p\.h \* 0\.05\); ctx\.rotate\(i \* 0\.11\);/);
  assert.match(frame, /ctx\.fillStyle = T\.line; ctx\.fill\(\); ctx\.stroke\(\);/);
});

test('a stack of more than one has a big count tab inside the top card’s corner; its pill says only whose', () => {
  assert.match(frame, /if \(deck\.pids\.length > 1\) \{   \/\/ the count tab, inside the top card's corner so a screen edge never cuts it/);
  assert.match(frame, /const tw = 44, th = 34,/);
  assert.match(frame, /ctx\.fillText\(String\(deck\.pids\.length\), tx, ty \+ 1\);/);
  assert.match(frame, /const label = deck\.pids\.length > 1 \? who :/);
});

test('the other joined screens are a soft rounded dashed outline', () => {
  assert.match(frame, /rr\(ctx, layout\.pos\[k\]\[0\] \+ 2, layout\.pos\[k\]\[1\] \+ 2, sizes\[k\]\.w - 4, sizes\[k\]\.h - 4, 18\); ctx\.stroke\(\);/);
  assert.doesNotMatch(frame, /ctx\.strokeRect\(layout\.pos\[k\]/);
});
