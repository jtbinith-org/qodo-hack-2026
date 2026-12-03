// work-ticket uses the two Day 13 skills: flake-or-regression when a browser test fails, and
// group-device-check before a ui or sharing ticket is called done.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const file = (p) => new URL(`../${p}`, import.meta.url);
const skill = () => readFileSync(file('.claude/skills/work-ticket/SKILL.md'), 'utf8');
// the text of one numbered step, from its heading to the next "## "
const step = (n) => { const s = skill(), i = s.indexOf(`\n## ${n}.`); assert.ok(i >= 0, `no step ${n}`); const j = s.indexOf('\n## ', i + 1); return s.slice(i, j < 0 ? undefined : j); };
const unattended = () => { const s = skill(), i = s.indexOf('\n## Unattended runs'); return s.slice(i, s.indexOf('\n## ', i + 1)); };

test('both skills the work-ticket skill names exist', () => {
  assert.ok(existsSync(file('.claude/skills/flake-or-regression/SKILL.md')));
  assert.ok(existsSync(file('.claude/skills/group-device-check/SKILL.md')));
});

test('a failing browser test goes to flake-or-regression before any fix or stop', () => {
  const s = step(4);
  assert.match(s, /flake-or-regression/);
  assert.match(s, /before you (fix|change) anything or stop/i);
  assert.match(s, /inconclusive/);   // an inconclusive verdict is reported, never read as "not this branch"
});

test('a ui or sharing ticket is checked with group-device-check before it is called done', () => {
  const s = step(4);
  assert.match(s, /group-device-check/);
  assert.match(s, /area: ui/); assert.match(s, /area: sharing/);
  assert.match(s, /STOP is never a pass/);
  assert.match(s, /PASS on what was checked/);
});

test('the PR description carries both results', () => {
  const s = step(6);
  assert.match(s, /group-device-check/); assert.match(s, /flake-or-regression/);
});

test('an unattended run names the skills for the owner instead of running them', () => {
  const s = unattended();
  assert.match(s, /flake-or-regression/); assert.match(s, /group-device-check/);
  assert.match(s, /can't run (them|either)/i);
});

// Qodo on #147 (162e35b)
test('#147 50c924fd: "already flaky" with more branch hits than main goes to the owner, not straight on', () => {
  const s = step(4);
  assert.match(s, /hit it more often than main/);
  assert.match(s, /- \[ \]/);
});
test('#147 e5c52867: an unattended run never fixes a browser step it didn\'t write, and an unrun device check is an unticked box', () => {
  const s = unattended();
  assert.match(s, /don't fix it and don't decide whose it is/i);
  // ...until the runner shows it fails only on this branch: then it's this branch's to fix, and no cause found is a stop (Qodo on #226)
  assert.match(s, /If it fails only on this branch, it comes back to you[^\n]*?as this branch's: reproduce it and fix it, test first/);
  assert.match(s, /If you find no cause in this branch, stop/);
  // superseded by the runner running the device check itself (owner's decision, 26 Nov): the agent
  // writes the scenario; anything it can't check becomes an unticked box through the runner's proof
  assert.match(s, /\.agent\/scenario\.json/);
  assert.match(s, /"notChecked"/);
});
test('#147 f3cc8324 (Low, settled by e5c52867): the Not checked items go to one place, as unticked boxes under Notes', () => {
  assert.match(step(4), /each item on that list goes under Notes as an unticked `- \[ \]`/);
  assert.doesNotMatch(step(6), /and its Not checked list\) under Tested/);
});

// One home per rule (1 Dec): each factory rule is written once, so a change can't leave a stale copy
// (Qodo's findings on #226 were two copies of the stop rule disagreeing)
import { MUST_ASK } from '../scripts/runner-lib.mjs';
const rule8 = () => { const s = readFileSync(file('AGENTS.md'), 'utf8'), i = s.indexOf('**8. '); assert.ok(i >= 0, 'no rule 8'); const j = s.indexOf('\n**', i + 5); return s.slice(i, j < 0 ? undefined : j); };
test('the must-ask list in AGENTS.md rule 8 is the one the runner enforces, word for word', () => {
  const line = rule8().split('\n').find((l) => l.startsWith('- **Must ask:**'));
  assert.ok(line, 'rule 8 has no "Must ask" line');
  const listed = [...line.replace('- **Must ask:**', '').matchAll(/\*\*([^*]+)\*\*/g)].map((m) => m[1].toLowerCase());
  assert.deepEqual(listed, MUST_ASK.map((r) => r.toLowerCase()));
});
test('the skill points to rule 8 for the must-ask list instead of restating it', () => {
  assert.match(step(1), /AGENTS\.md rule 8/);
  assert.doesNotMatch(skill(), /money or quota/);
});
test('the unattended section says only a material wrong claim stops a run before it starts (#225)', () => {
  assert.match(unattended(), /A material claim/);
  assert.doesNotMatch(unattended(), /A claim proven wrong stops the run/);
});
test('the intake check reads what each must-ask reason means from rule 8, not from its own copy', () => {
  const src = readFileSync(file('scripts/intake.mjs'), 'utf8');
  assert.match(src, /AGENTS\.md rule 8/);
  assert.doesNotMatch(src, /"hard to undo" is/);
});

// #268 (Qodo's whole-project review): step 7 read Qodo's findings from the rendered PR comments, which
// Qodo edits in place and which can lag. It reads them from Qodo's review session, as the gate does.
test("#268: step 7 reads the findings from Qodo's review session, the same read as scripts/qodo-gate.mjs", () => {
  const gate = readFileSync(file('scripts/qodo-gate.mjs'), 'utf8');
  const args = /sh\(QODO_BIN, \[([^\]]*'--pr-url')/.exec(gate)?.[1].match(/'([^']+)'/g).map((a) => a.slice(1, -1)).join(' ');
  assert.equal(args, 'read pr-review-session findings --pr-url');
  assert.ok(step(7).includes(`qodo ${args} https://github.com/jtbinith/qodo-hack-2026/pull/<PR> --json`), 'step 7 runs the gate\'s read');
  assert.doesNotMatch(step(7), /Read the findings: `gh pr view/, 'the rendered comments are not the source');
});
test("#268: step 7 checks the findings are for the PR's head commit before using them", () => {
  const s = step(7);
  assert.match(s, /headRefOid/);
  assert.match(s, /`review_session\.commit_sha`/);
  assert.match(s, /`status` is `completed` and `review_complete` is `true`/);
  assert.match(s, /don't work from an older review/i);
});
// Qodo's local review of this change (#268)
test('#268 local review: step 7 uses a findings read only when it is whole, as the gate does', () => {
  const s = step(7);
  assert.match(s, /`qar_operation_result_truncated`/);
  assert.match(s, /`finding_count`/);
  assert.match(s, /the number of `findings`/);
});
test("#268 local review: step 7 waits only while Qodo's review is running; a failed or skipped one is reported, not waited on", () => {
  const s = step(7);
  assert.match(s, /wait only while `status` is `started`/);
  assert.match(s, /up to 10 minutes/);
  assert.match(s, /any other `status`[^\n]*NOT DONE/);
});
// Qodo's second local review of this change (#268)
test('#268 local review 2: a review still running after the wait is NOT DONE, not polled for ever', () => {
  assert.match(step(7), /still `started` after 10 minutes[^\n]*NOT DONE/);
});
test('#268 local review 2: an incomplete review goes to the gate, which accepts only the documented local-findings case', async () => {
  const { LOCAL_ONLY_REASON } = await import('../scripts/runner-lib.mjs');
  const s = step(7);
  assert.ok(s.includes(`\`${LOCAL_ONLY_REASON}\``), 'names the one case the gate accepts');
  assert.match(s, /`review_complete` is `false`[^\n]*`node scripts\/qodo-gate\.mjs <PR>`/);
  assert.doesNotMatch(s, /or `review_complete` not `true`, waiting won't help/);
});
// Qodo's PR review of #269
test('#269: a review still not for the head after the wait is NOT DONE, and the hand-back names both commits', () => {
  const s = step(7);
  assert.match(s, /`review_session\.commit_sha` still isn't the head, or `status` is still `started` after 10 minutes[^\n]*NOT DONE/);
  assert.match(s, /stop and hand back, naming the head commit and the commit Qodo last reviewed/);
});
test("#269: step 7 reads nothing from Qodo's rendered PR or inline comments", () => {
  const s = step(7);
  assert.doesNotMatch(s, /gh pr view <PR> --json comments/);
  assert.doesNotMatch(s, /pulls\/<PR>\/comments/);
  assert.match(s, /`category`/);
});
