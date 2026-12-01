// Replays of #169's intake and build stops on 1 Dec (#217): the factory must not stop again for any of
// them, and must still stop for the things that should stop it. The fixtures are shaped like the
// checkers' real output that day; `lines` stands in for main's files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as lib from '../scripts/runner-lib.mjs';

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
