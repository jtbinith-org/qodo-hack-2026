// Replays of #169's intake and build stops on 1 Dec (#217): the factory must not stop again for any of
// them, and must still stop for the things that should stop it. The fixtures are shaped like the
// checkers' real output that day; `lines` stands in for main's files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as lib from '../scripts/runner-lib.mjs';
import { readFileSync } from 'node:fs';

const ok = { clarity: 1, acceptance: 1, size: '1-4h', independent: true, impact: 2 };
const files = { 'web/index.html': ['', 'function openJoin() {', "$('joincancel').onclick = closeJoin;", ''], 'web/net.js': ['', 'let pings = 0;', ''] };
const lines = (f) => files[f] || null;
const claim = (o) => ({ file: 'web/index.html', line: 2, quote: 'function openJoin() {', ...o });
const log = { open: [], answered: [{ id: 8, tickets: [169], question: 'PRD conflict on C3: … Accept and update the PRD?', answer: 'Yes: update C3', how: 'decided' }] };
const decide = (A, B = ok, l = log) => lib.intakeDecide?.({ A: { rubric: ok, claims: [claim({ claim: 'x', verdict: 'holds' })], ...A }, B, lines, log: l });

test('replay 1: 7 design questions, only 1 on the must-ask list: 1 waits for me, 6 are decided by the factory', () => {
  const q = (i, must_ask = null) => ({ question: `q${i}`, decides_design: true, recommended: `r${i}`, must_ask, affects: 'acceptance 2' });
  const r = decide({ questions: [q(1), q(2), q(3), q(4, 'what users see'), q(5), q(6), q(7)] });
  assert.equal(r.open.length, 1); assert.equal(r.decide.length, 6); assert.equal(r.verdict.state, 'needs-decision');
});
test('replay 3: 9 statements that hold at other lines are moved, never wrong', () => {
  const r = decide({ claims: Array.from({ length: 9 }, (_, i) => claim({ claim: `c${i}`, verdict: 'moved' })) });
  assert.equal(r.verdict.state, 'ready'); assert.equal(r.corrections.length, 9);
});
test('replay 4: a PRD conflict I already accepted (D-8) is reused, not asked again', () => {
  const r = decide({ prd: { conflicts: [{ prd: 'C3', why: 'w', reuse: 'D-8' }] } });
  assert.equal(r.verdict.state, 'ready'); assert.deepEqual(r.reused.map((d) => d.id), [8]);
});
test('replay 6: a wrong statement that changes nothing about what gets built ("six callers", there are 5) is a correction, not a stop', () => {
  const r = decide({ claims: [claim({ claim: 'closeJoin has six callers', verdict: 'wrong', line: 3, quote: "$('joincancel').onclick = closeJoin;", material: false, note: '5 callers' })] });
  assert.equal(r.verdict.state, 'ready'); assert.equal(r.corrections.length, 1);
});
test('still stops: a wrong statement the acceptance depends on sends the ticket back', () => {
  const r = decide({ claims: [claim({ claim: 'pings stop on leave', verdict: 'wrong', material: true, note: 'they don\'t' })] });
  assert.equal(r.verdict.state, 'not-ready');
});
test('still stops: a statement the checker says is wrong without saying whether it matters counts as material', () => {
  assert.equal(decide({ claims: [claim({ claim: 'x', verdict: 'wrong' })] }).verdict.state, 'not-ready');
});
test('bounded: more than 3 must-ask questions means the ticket needs a fix, not a long quiz', () => {
  const q = (i) => ({ question: `q${i}`, decides_design: true, recommended: 'r', must_ask: 'what users see', affects: 'acceptance 1' });
  assert.equal(decide({ questions: [q(1), q(2), q(3), q(4)] }).verdict.state, 'not-ready');
});
test('bounded: a question that names neither an acceptance line nor a must-ask reason is decided by the factory', () => {
  const r = decide({ questions: [{ question: 'q', decides_design: true, recommended: 'r', must_ask: 'what users see' }] });
  assert.equal(r.open.length, 0, 'no acceptance line named'); assert.equal(r.decide.length, 1);
});
test('still stops: the vague spike of #49 (both scorers 3) is not ready', () => {
  assert.equal(decide({ rubric: { ...ok, clarity: 3 } }, { ...ok, clarity: 3 }).verdict.state, 'not-ready');
});
test('replay 5: after intake, a new question or an immaterial wrong statement in the build lane never stops the build', () => {
  assert.equal(lib.buildWisdomPlan?.({ passedIntake: true, questions: 1, materialWrong: 0 }), 'proceed');
  assert.equal(lib.buildWisdomPlan({ passedIntake: true, questions: 0, materialWrong: 1 }), 'stop', 'a material wrong fact still stops it');
  assert.equal(lib.buildWisdomPlan({ passedIntake: false, questions: 1, materialWrong: 0 }), 'ask', 'no intake: as before');
});
test('replay 2: a ticket I just labelled is seen, though the label search lags', () => {
  assert.ok(lib.withLabel?.([{ number: 169, labels: [{ name: 'triage' }] }, { number: 170, labels: [] }], 'triage', [170]).map((t) => t.number).join() === '169,170');
});

// Qodo on #225, test first
test('Qodo #225 (1): a Wisdom check that verified nothing never marks a ticket ready; intake tries it again', () => {
  assert.equal(lib.intakeDecide({ A: { rubric: ok, claims: [] }, B: ok, lines, log }).verdict.state, 'retry');
});
test('Qodo #225 (2): a ticket edited after intake hasn\'t passed intake', () => {
  const c = (body) => ({ user: { login: 'jtbinith' }, body: `<!-- intake:169 body:${lib.bodyHash(body)} -->\n**Intake: ready for the agent** · priority 18 (ICE)` });
  assert.equal(lib.passedIntake([c('the ticket')], 169, 'jtbinith', 'the ticket'), true);
  assert.equal(lib.passedIntake([c('the ticket')], 169, 'jtbinith', 'the ticket, edited'), false);
  assert.equal(lib.passedIntake([c('the ticket')], 169, 'jtbinith', 'the ticket\n\n### Decisions (from the Decisions issue #224)\n- **D-1** q → a'), true, 'its Decisions section doesn\'t count');
});
test('Qodo #225 (5): a score that isn\'t a number counts as the worst', () => {
  assert.equal(decide({ rubric: { ...ok, clarity: 'low' } }).verdict.state, 'not-ready');
  assert.equal(decide({}, { ...ok, acceptance: undefined }).verdict.state, 'not-ready');
});
test('Qodo #225 (6): a multiline answer is kept on one line, so it reads back', () => {
  const body = lib.renderDecisions({ answered: [{ id: 3, tickets: [71], question: 'Who?', answer: 'Any holder.\nNot only the owner.', how: 'decided' }] });
  assert.equal(lib.readDecisions(body, [], 'jtbinith').answered[0].answer, 'Any holder. Not only the owner.');
});
test('Qodo #225 (7): a question already answered is reused even without its D-number', () => {
  const l = { open: [], answered: [{ id: 4, tickets: [169], question: 'Does JOIN_MAX count from opening?', answer: 'From the latest', how: 'accepted' }] };
  const r = decide({ questions: [{ question: 'does join_max count from opening?', decides_design: true, recommended: 'r', must_ask: 'what users see', affects: 'acceptance 2' }] }, ok, l);
  assert.deepEqual(r.reused.map((d) => d.id), [4]); assert.equal(r.open.length, 0);
});
test('slimmer (1 Dec): intake never edits a ticket; the build lane gives the agent the decisions from the Decisions issue', () => {
  const src = readFileSync(new URL('../scripts/intake.mjs', import.meta.url), 'utf8'), run = readFileSync(new URL('../scripts/agent-watch.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /'issue', 'edit', String\(t\.number\)/, 'no ticket body edits');
  assert.match(run, /function freshTicket[\s\S]*?ticketDecisions\(/, 'the agent reads them from the Decisions issue');
});
test('slimmer (1 Dec): a ticket that passed intake skips the build lane\'s Wisdom check', () => {
  assert.match(readFileSync(new URL('../scripts/agent-watch.mjs', import.meta.url), 'utf8'), /if \(skipBuildWisdom\(\{ comments: ic, n, owner: OWNER, body: issue\(n\)\.body, base: s\.base \}\)\) \{[\s\S]*?\n    else wisdomCheck\(n, s\);/);
});
test('the log is saved before labels move (Qodo on #225)', () => {
  const src = readFileSync(new URL('../scripts/intake.mjs', import.meta.url), 'utf8');
  const save = src.indexOf('saveLog(d, log);   // before'), label = src.indexOf('setLabels(r.n');
  assert.ok(save > 0 && save < label, 'saveLog before the ticket is labelled');
});
test('Qodo #225 (8): a PRD conflict I answered "No" stays a conflict until the ticket changes', () => {
  const l = { open: [], answered: [{ id: 8, tickets: [169], question: 'PRD conflict on C3: … Accept and update the PRD?', answer: 'No: change the ticket to match the PRD', how: 'accepted' }] };
  const r = decide({ prd: { conflicts: [{ prd: 'C3', why: 'w', reuse: 'D-8' }] } }, ok, l);
  // Qodo on #225 (10): it stays tied to D-8, no new question; the ticket goes back for a fix
  assert.equal(r.verdict.state, 'not-ready'); assert.equal(r.prdConflicts.length, 0, 'no second question for the same conflict');
  assert.match(r.verdict.why.join(), /D-8/);
  l.answered[0].answer = 'Yes: update C3';
  assert.equal(decide({ prd: { conflicts: [{ prd: 'C3', why: 'w', reuse: 'D-8' }] } }, ok, l).verdict.state, 'ready', 'then Yes: ready');
});
test('Qodo #225 (9): the blind scorer scores the ticket with its answers applied', () => {
  const src = readFileSync(new URL('../scripts/intake.mjs', import.meta.url), 'utf8');
  assert.match(src, /'answers\.md'/); assert.match(src, /answers in \.agent\/answers\.md/);
});
// Qodo on #226
test('Qodo #226 (2): the intake comment records the main commit it checked; the build skips Wisdom only on that commit', () => {
  const body = 'the ticket', c = { user: { login: 'jtbinith' }, body: lib.intakeComment({ n: 9, body, main: 'abc1234def', verdict: { state: 'ready', why: [] }, a: ok, b: ok, ice: 18 }) };
  assert.equal(lib.intakeMain?.([c], 9, 'jtbinith'), 'abc1234def');
  assert.equal(lib.skipBuildWisdom?.({ comments: [c], n: 9, owner: 'jtbinith', body, base: 'abc1234def' }), true);
  assert.equal(lib.skipBuildWisdom({ comments: [c], n: 9, owner: 'jtbinith', body, base: 'fff0000aaa' }), false, 'main moved since intake');
});
test('Qodo #226 (1, 3): on the skip path the agent gets the intake check as its Wisdom notes, and an old factory Decisions section is dropped locally', () => {
  const run = readFileSync(new URL('../scripts/agent-watch.mjs', import.meta.url), 'utf8');
  assert.match(run, /putAgentFile\(s, 'wisdom\.md', /); assert.match(run, /ownText\(t\.body\)/);
});
test('Qodo #226 (4): my decisions in a ticket have their own heading and are fact-checked; only the factory\'s section is skipped', () => {
  for (const f of ['2-feature', '3-enhancement', '5-bug']) assert.match(readFileSync(new URL(`../.github/ISSUE_TEMPLATE/${f}.yml`, import.meta.url), 'utf8'), /label: My decisions/);
  for (const s of ['agent-watch.mjs', 'intake.mjs']) assert.match(readFileSync(new URL(`../scripts/${s}`, import.meta.url), 'utf8'), /"### Decisions \(from the Decisions issue/, s);
});
test('Qodo #226 (5, 6): a reused decision is linked to the ticket that reused it, and unverified claims reach the agent', () => {
  const src = readFileSync(new URL('../scripts/intake.mjs', import.meta.url), 'utf8');
  assert.match(src, /for \(const q of r\.reused\) if \(!q\.tickets\.includes\(r\.n\)\) q\.tickets\.push\(r\.n\);/);
  const c = lib.intakeComment({ n: 9, verdict: { state: 'ready', why: [] }, a: ok, b: ok, ice: 18, unverified: [{ claim: 'pings stop on leave', file: 'web/net.js', line: 3, why: "its quote isn't at the cited line" }] });
  assert.match(c, /Couldn't verify[\s\S]*pings stop on leave/);
});
