// Unit tests for the factory runner's helpers (scripts/runner-lib.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as lib from '../scripts/runner-lib.mjs';   // a namespace: a helper that doesn't exist yet fails on an assertion, not the import

const diff = (...lines) => ['+++ b/tests/x.mjs', ...lines.map((l) => '+' + l)].join('\n');

test('a unit test name is found', () => {
  assert.deepEqual(lib.testNames(diff("test('a thumbnail over 400 x 400 is not decoded', () => {")), ['a thumbnail over 400 x 400 is not decoded']);
});
test('a check() message on the next line is found (the #41 round 1 case)', () => {
  const names = lib.testNames(diff(
    "  check(fullSaid === 'Too many photos arriving. Try again in a moment' && !fullAsked.wants,",
    '    `tapping while every incoming slot is taken says "${fullSaid}" and asks for nothing (${JSON.stringify(fullAsked)})`);'));
  assert.deepEqual(names, ['tapping while every incoming slot is taken says "']);
});
test('a string inside the check() condition is not taken as its name', () => {
  assert.deepEqual(lib.testNames(diff("check(said === 'Already yours', 'tapping your own print says Already yours');")), ['tapping your own print says Already yours']);
});
test('a template message counts up to its first ${…}', () => {
  assert.deepEqual(lib.testNames(diff('check(ok, `a 400 x 400 thumbnail is shown (${JSON.stringify(x)})`);')), ['a 400 x 400 thumbnail is shown (']);
});
test('removed lines and short names are ignored', () => {
  assert.deepEqual(lib.testNames(['-check(ok, "an old check that was removed");', "+check(ok, 'short');"].join('\n')), []);
});
test('a named FAIL line counts as red, a crash in a named unit test does not', () => {
  const names = ['tapping while every incoming slot is taken'];
  assert.equal(lib.assertionFailures('FAIL tapping while every incoming slot is taken says "Receiving…"', names).length, 1);
  const crash = '✖ tapping while every incoming slot is taken (1ms)\n  ReferenceError: x is not defined\nℹ tests 1';
  assert.equal(lib.assertionFailures(crash, names).length, 0);
  const assertion = '✖ tapping while every incoming slot is taken (1ms)\n  AssertionError [ERR_ASSERTION]: no\nℹ tests 1';
  assert.equal(lib.assertionFailures(assertion, names).length, 1);
});
test("Qodo's escaped titles are decoded", () => {
  assert.equal(lib.decodeEntities?.('Taps can claim a photo is arriving when it isn&#x27;t'), "Taps can claim a photo is arriving when it isn't");
});
test('/agent retry is told apart from an instruction', () => {
  assert.deepEqual(lib.parseAsk?.('/agent retry'), { retry: true });
  assert.deepEqual(lib.parseAsk?.('/agent  say "Getting it…" instead'), { retry: false, text: 'say "Getting it…" instead' });
});

// from Qodo's review of 416e751 and the reviewer's notes
test('a regular expression with a bracket in the condition is skipped', () => {
  assert.deepEqual(lib.testNames(diff("check(/foo\\)/.test(value), 'a meaningful assertion about foo');")), ['a meaningful assertion about foo']);
});
test('a check() in one hunk is not closed by an unrelated hunk', () => {
  const d = ['@@ -1,0 +1,1 @@', '+  check(ok,', '@@ -40,0 +41,1 @@', "+    'an unrelated string here');"].join('\n');
  assert.deepEqual(lib.testNames(d), []);
});
test('a comment inside a wrapped check() is skipped', () => {
  assert.deepEqual(lib.testNames(diff('check(ok, // the second tap', "  'tapping again asks only once');")), ['tapping again asks only once']);
});
test('a retry pushes only when there is something new, otherwise it waits for Qodo again', () => {
  assert.equal(lib.retryPlan?.('abc1234', 'def5678'), 'push');
  assert.equal(lib.retryPlan?.('abc1234', 'abc1234'), 'wait');
});
test('an /agent instruction the agent makes no change for stops and asks the owner, retry or not (Qodo on 0191b36)', () => {
  const plan = (o) => lib.afterOwnerRound?.(o);
  assert.equal(plan({ committed: true, retryAsked: true }), 'check');
  assert.equal(plan({ committed: true, retryAsked: false }), 'check');
  assert.equal(plan({ committed: false, retryAsked: true }), 'stop');    // not 'wait': that could mark the run done with the request undone
  assert.equal(plan({ committed: false, retryAsked: false }), 'stop');
});
test('an old stop file is cleared before each agent run and when the owner reopens a run (#41 at 09:28)', () => {
  assert.deepEqual(lib.staleFiles?.('agent-run'), ['stop.md']);                       // test-output.txt is written just before a fix-tests run, so it stays
  assert.deepEqual(lib.staleFiles?.('reopen'), ['stop.md', 'test-output.txt']);
});
test('what to publish is read from the PR itself, so old runs and half-finished posts are not repeated (Qodo on 829263e)', () => {
  const p1 = '**Red → green, checked by the runner** (not the agent) for main..aaa:\n- a', p2 = '**Red → green, checked by the runner** (not the agent) for aaa..bbb:\n- b';
  const p3 = '**Red → green, checked by the runner** (not the agent) for bbb..ccc:\n- c';
  const plan = (body, comments) => lib.publishPlan?.([p1, p2, p3], body, comments);
  // #41 at 09:51: opened with p1, p2 pushed but never posted
  assert.deepEqual(plan('Closes #41\n\n' + p1, []), { updateBody: true, comment: [p2, p3] });
  // an older run that posted p2 as a comment already: only p3 is missing
  assert.deepEqual(plan('Closes #41\n\n' + p1, [p2]), { updateBody: true, comment: [p3] });
  // interrupted after the description and p2: only p3 is posted again
  assert.deepEqual(plan('Closes #41\n\n' + [p1, p2, p3].join('\n\n'), [p2]), { updateBody: false, comment: [p3] });
  assert.deepEqual(plan('Closes #41\n\n' + [p1, p2, p3].join('\n\n'), [p2, p3]), { updateBody: false, comment: [] });
});
test('a comment over a limit is still marked read, so it cannot stop the run again on every tick (Qodo on 829263e)', () => {
  const L = { commentRounds: 3, retryRounds: 5 };
  const plan = (asked, c, r) => lib.askPlan?.({ asked, commentRounds: c, retryRounds: r, limits: L });
  assert.deepEqual(plan([{ retry: true }], 0, 5), { consume: true, kind: 'retry', stop: 'The /agent retry limit (5) is used up.', commentRounds: 0, retryRounds: 5 });
  assert.deepEqual(plan([{ retry: true }], 3, 1), { consume: true, kind: 'retry', commentRounds: 3, retryRounds: 2 });
  assert.deepEqual(plan([{ retry: false, text: 'x' }, { retry: true }], 1, 0), { consume: true, kind: 'instruction', commentRounds: 2, retryRounds: 0 });
  assert.deepEqual(plan([{ retry: false, text: 'x' }], 3, 0), { consume: true, kind: 'instruction', stop: 'The /agent instruction limit (3) is used up.', commentRounds: 3, retryRounds: 0 });
});
test('every page is read, so a list past 100 is complete', () => {
  const pages = { 1: Array(100).fill('a'), 2: Array(100).fill('b'), 3: ['c'] };
  assert.equal(lib.allPages?.((p) => pages[p] || []).length, 201);
});
test('a retry has its own limit, separate from instructions', () => {
  assert.equal(lib.roundKind?.({ retry: true }), 'retry');
  assert.equal(lib.roundKind?.({ retry: false, text: 'x' }), 'instruction');
});

// Rule 7 (the Fresh Read Rule): a list read from GitHub stops at one page unless it's read with
// allPages. gh's own list commands stop at 30 and a REST list at its page size. #66
test('every GitHub list the runner reads is read to the end, or capped on purpose with --limit (Rule 7, #66)', () => {
  const src = readFileSync(new URL('../scripts/agent-watch.mjs', import.meta.url), 'utf8');
  assert.deepEqual(lib.unpagedReads?.(src), []);
});
test('a list read with a page number but no allPages is still one page (Qodo on #67)', () => {
  const reads = (line) => lib.unpagedReads?.(line).length;
  assert.equal(reads("const c = ghJson('api', `repos/${REPO}/issues/${n}/comments?per_page=100&page=${page}`);"), 1);
  assert.equal(reads("const c = ghJson('api', `repos/${REPO}/pulls/${s.pr}/comments?per_page=100`);"), 1);
  assert.equal(reads("const r = ghJson('issue', 'list', '-R', REPO, '--json', 'number');"), 1);
  assert.equal(reads("const c = allPages((page) => ghJson('api', `repos/${REPO}/issues/${n}/comments?per_page=100&page=${page}`));"), 0);
  assert.equal(reads("const r = ghJson('issue', 'list', '-R', REPO, '--limit', '1', '--json', 'number');"), 0);
  assert.equal(reads("const t = ghJson('api', `repos/${REPO}/issues/${n}`);"), 0);   // one ticket, not a list
});

// The quality gate (work-ticket skill, "Quality gate"), on Qodo's stored reviews of real PRs
// (`qodo read pr-review-session findings`, trimmed to the fields the gate reads).
const fx = (name) => JSON.parse(readFileSync(new URL(`./fixtures/qodo/${name}.json`, import.meta.url)));
const HEAD = (r) => r.review_session.commit_sha;
const gate = (...a) => lib.gateVerdict?.(...a) ?? {};
test("Qodo's action levels map to High, Medium and Low, as its PR comments show them (#87, #89)", () => {
  assert.deepEqual(lib.SEVERITY, { action_required: 'High', remediation_recommended: 'Medium', informational: 'Low' });
});
test('#87 at its last commit: everything fixed or dismissed by the owner, so the gate is met', () => {
  const r = fx('pr-87'), g = gate(r, HEAD(r));
  assert.equal(g.state, 'done'); assert.deepEqual(g.lows, []);
});
test('#89 at 696f158: 3 open Mediums block and the open Low is only flagged', () => {
  const r = fx('pr-89-at-696f158'), g = gate(r, HEAD(r));
  assert.equal(g.state, 'fix');
  assert.deepEqual(g.blocking.map((f) => f.id.slice(0, 8)).sort(), ['1baf3c69', '4bf90ebe', 'b36e79c1']);
  assert.deepEqual(g.lows.map((f) => f.id.slice(0, 8)), ['6e7378d4']);
});
test('#65: three open Highs block', () => {
  const r = fx('pr-65'), g = gate(r, HEAD(r));
  assert.equal(g.state, 'fix'); assert.equal(g.blocking.length, 3);
});
test("#64: Qodo skipped its review of the head, so it isn't done even before counting findings", () => {
  const r = fx('pr-64'), g = gate(r, HEAD(r));
  assert.equal(g.state, 'incomplete'); assert.match(g.why, /skipped/);
});
test("#86: Qodo's review of the head isn't complete, so it isn't done (2 Mediums were open too)", () => {
  const r = fx('pr-86'), g = gate(r, HEAD(r));
  assert.equal(g.state, 'incomplete'); assert.match(g.why, /not complete/);
});
test('a review of an older commit, or one still running, means wait', () => {
  const r = fx('pr-87');
  assert.equal(gate(r, 'f'.repeat(40)).state, 'wait');
  assert.equal(gate({ ...r, review_session: { ...r.review_session, status: 'started' } }, HEAD(r)).state, 'wait');
  assert.equal(gate(null, HEAD(r)).state, 'wait');
});
test('an unknown label or status blocks: a label the gate cannot read is never treated as Low', () => {
  const r = fx('pr-87'), add = (f) => ({ ...r, finding_count: r.findings.length + 1, findings: [...r.findings, { id: 'canary00', title: 'canary', git_sha: HEAD(r), ...f }] });
  assert.equal(gate(add({ action_level: 'critical', attribution_status: 'pending' }), HEAD(r)).state, 'fix');
  assert.equal(gate(add({ action_level: 'informational', attribution_status: 'mystery' }), HEAD(r)).state, 'fix');
  assert.equal(gate(add({ action_level: 'informational', attribution_status: 'pending' }), HEAD(r)).state, 'done');
});
test('a canary: one planted open Medium on a finished review means not done', () => {
  const r = fx('pr-87');
  const g = gate({ ...r, finding_count: r.findings.length + 1, findings: [...r.findings, { id: 'canary01', title: 'planted Medium', action_level: 'remediation_recommended', attribution_status: 'pending', git_sha: HEAD(r) }] }, HEAD(r));
  assert.equal(g.state, 'fix'); assert.deepEqual(g.blocking.map((f) => f.id), ['canary01']);
});
test('a truncated read is not enough to call it done', () => {
  const r = fx('pr-87');
  assert.equal(gate({ ...r, qar_operation_result_truncated: true }, HEAD(r)).state, 'incomplete');
});
test("a failed read of Qodo's review is never taken as clean: wait, and say why", () => {
  const g = gate({ readError: "error: unknown option '--pr-url'" }, 'a'.repeat(40));
  assert.equal(g.state, 'wait'); assert.match(g.why, /couldn't be read.*unknown option/);
});

// Qodo's review of the gate's own PR (#90, 43ac74f), each finding as a test before its fix
test('#90 38d06043: a read that claims more findings than it returns is incomplete, never done', () => {
  const r = fx('pr-87');
  assert.equal(gate({ ...r, finding_count: 3, findings: null }, HEAD(r)).state, 'incomplete');
  assert.equal(gate({ ...r, finding_count: 3, findings: [] }, HEAD(r)).state, 'incomplete');
  assert.equal(gate({ ...r, finding_count: 3 }, HEAD(r)).state, 'done');
});
test("#90 bf2430c8: when the PR's head on GitHub isn't the commit the runner pushed, it isn't done", () => {
  const r = fx('pr-87'), g = gate(r, HEAD(r), { prHead: 'e'.repeat(40) });
  assert.equal(g.state, 'moved'); assert.match(g.why, /eeeeeee/);
  assert.equal(gate(r, HEAD(r), { prHead: HEAD(r) }).state, 'done');
});
test('#90 6bc5fe96: the Lows flagged for the owner say what each one is, not just its title', () => {
  const lines = lib.lowsReport?.({ lows: [{ title: 'PR body says refunds work', action_level: 'informational', description: 'The posted #87 body states that a send is given back. A reader would take it as correct.' }] }) ?? '';
  assert.match(lines, /Low findings for you/);
  assert.match(lines, /Low · PR body says refunds work: The posted #87 body states that a send is given back\./);
  assert.equal(lib.lowsReport?.({ lows: [] }), '');
});
test('#90 470fbdf1: a stopped run says NOT DONE first, a finished one says the gate was met', () => {
  assert.match(lib.stopTitle?.('agent-needs-help') ?? '', /^\*\*NOT DONE\.\*\*/);
  assert.match(lib.stopTitle?.('agent-done') ?? '', /^\*\*Factory run finished\.\*\*/);
});

// Qodo's second review of #90 (0a1c652)
const blocking1 = { id: '3be5f0ac', title: 'Missing comments strand valid fixes', action_level: 'action_required', attribution_status: 'pending',
  location: { file_path: 'scripts/agent-watch.mjs', start_line: 377 }, description: 'continueRun starts a fix round from the stored review. The agent gets only titles.' };
test("#90 3be5f0ac: the agent's gate list carries each finding's place and Qodo's full description", () => {
  const md = lib.gateSection?.({ blocking: [blocking1], lows: [] }, {}) ?? '';
  assert.match(md, /High · Missing comments strand valid fixes \(scripts\/agent-watch\.mjs:377\)/);
  assert.match(md, /The agent gets only titles\./);
});
test("#90 6bc5fe96: Qodo's type for each finding is read from its PR comment (🐞, 📘, 📎)", () => {
  const types = lib.findingTypes?.(readFileSync(new URL('./fixtures/qodo/pr-65-comment.html', import.meta.url), 'utf8')) ?? {};
  assert.equal(types["Publishing skips the PR's real state"], 'Rule violation');
  assert.equal(types['Proofs marked posted before they land'], 'Rule violation');
  assert.equal(types['Existing pull requests get duplicate proofs'], 'Bug');
});
test('#90 6bc5fe96: a Low flagged for the owner gives its type, place and reason', () => {
  const low = { ...blocking1, title: 'PR body says refunds work', action_level: 'informational', location: { file_path: 'web/index.html', start_line: 83 } };
  const md = lib.lowsReport?.({ lows: [low] }, { 'PR body says refunds work': 'Bug' }) ?? '';
  assert.match(md, /Low · Bug · PR body says refunds work \(web\/index\.html:83\): continueRun starts a fix round from the stored review\./);
});

// The runner's GitHub comments and PR text never show the machine's home path, username or
// domain (they leaked into two public comments, #41 and #61, through a crash message and a log path)
test('a crash message with a home path is posted with ~ and without the username or domain', () => {
  const who = { home: '/home/CORP.EXAMPLE.COM/someone', user: 'someone' };
  const crash = 'The runner crashed: Command failed: gh pr edit 52 --body-file /home/CORP.EXAMPLE.COM/someone/.local/state/qodo-agent/41-pr-body.md';
  const out = lib.publicText?.(crash, who) ?? crash;
  assert.match(out, /--body-file ~\/\.local\/state\/qodo-agent\/41-pr-body\.md/);
  assert.doesNotMatch(out, /CORP\.EXAMPLE\.COM|someone|\/home\//);
});
test('a partial path or the username on its own is hidden too', () => {
  const who = { home: '/home/CORP.EXAMPLE.COM/someone', user: 'someone' };
  const out = lib.publicText?.('cwd /home/CORP.EXAMPLE.COM/x, user someone, host CORP.EXAMPLE.COM', who) ?? '';
  assert.doesNotMatch(out, /CORP\.EXAMPLE\.COM|someone/);
  assert.equal(lib.publicText?.('Log: `~/.local/state/qodo-agent/logs/61-1-work.log`', who), 'Log: `~/.local/state/qodo-agent/logs/61-1-work.log`');
});
test('ordinary text is left alone', () => {
  const who = { home: '/home/jdoe', user: 'jdoe' };
  assert.equal(lib.publicText?.('Quality gate met on e620c50: no open High or Medium findings. Meet me at home.', who), 'Quality gate met on e620c50: no open High or Medium findings. Meet me at home.');
});
// Qodo on #97 (ad0aa47)
test('#97 bc54c3e8: proofs shown with redaction are found again on the PR, so nothing is posted twice', () => {
  const who = { home: '/home/runner', user: 'runner' }, show = (t) => lib.publicText?.(t, who) ?? t;
  const proofs = ['Proof from the runner: abc..def\nnpm test passed', 'Proof from the runner: def..123\nnpm test passed'];
  const body = proofs.map(show).join('\n\n'), comments = [show(proofs[1])];
  const plan = lib.publishPlan(proofs, body, comments, show);
  assert.deepEqual(plan, { updateBody: false, comment: [] });
});
test('#97 5d2b2594 (disputed): a short account name is already hidden wherever the home path appears', () => {
  const who = { home: '/home/al', user: 'al' };
  const out = lib.publicText?.('cwd /home/al/x and /home/al', who) ?? '';
  assert.doesNotMatch(out, /\/home\/al/);
  assert.equal(out, 'cwd ~/x and ~');
});

// The agent's settings: sign-in keys and extra denied folders come from an uncommitted local config
test("the agent's settings keep only env and model, plus the local config's sign-in keys and denied folders", () => {
  const user = { env: { A: '1' }, model: 'm', signIn: 'x', permissions: { allow: ['Bash(*)'] }, hooks: {} };
  const s = lib.agentSettings?.(user, { settingsKeys: ['signIn'], denyDirs: ['.work'] }) ?? {};
  assert.deepEqual(Object.keys(s).sort(), ['env', 'model', 'permissions', 'signIn']);
  assert.ok(s.permissions?.deny?.includes('Read(~/.ssh/**)') && s.permissions.deny.includes('Read(~/.work/**)'));
  assert.equal(s.permissions.allow, undefined);
  const plain = lib.agentSettings?.(user, {}) ?? {};
  assert.deepEqual(Object.keys(plain).sort(), ['env', 'model', 'permissions']);
});
// Qodo on #99 (271128c)
test("#99 4074a5ef: the local config can't bring in control settings such as hooks or permissions", () => {
  const user = { env: {}, model: 'm', hooks: { x: 1 }, permissions: { allow: ['Bash(*)'] }, enabledPlugins: { p: true }, mcpServers: {}, signIn: 'x' };
  const s = lib.agentSettings?.(user, { settingsKeys: ['hooks', 'permissions', 'enabledPlugins', 'mcpServers', 'signIn'] }) ?? {};
  assert.deepEqual(Object.keys(s).sort(), ['env', 'model', 'permissions', 'signIn']);
  assert.equal(s.permissions.allow, undefined);
});
test('#99 2c5a216f: a malformed local config is ignored rather than crashing the runner', () => {
  const user = { env: {}, model: 'm' };
  for (const local of [null, 'x', { settingsKeys: 'signIn', denyDirs: 7 }, { settingsKeys: [1, null], denyDirs: [{}] }])
    assert.doesNotThrow(() => lib.agentSettings?.(user, local));
  assert.deepEqual(Object.keys(lib.agentSettings?.(user, { settingsKeys: 'signIn' }) ?? {}).sort(), ['env', 'model', 'permissions']);
});
test("#99 8829f7df: the local config can pass extra env names but can't replace the sandbox PATH or the others the runner sets", () => {
  const base = { PATH: '/sandbox/bin:/usr/bin', HOME: '/h', AGENT_RUN: '1' };
  const env = lib.agentEnv?.(base, { passEnv: ['PATH', 'HOME', 'AGENT_RUN', 'REGION_X'] }, { PATH: '/host', HOME: '/x', AGENT_RUN: '0', REGION_X: 'r' }) ?? {};
  assert.deepEqual(env, { PATH: '/sandbox/bin:/usr/bin', HOME: '/h', AGENT_RUN: '1', REGION_X: 'r' });
  assert.deepEqual(lib.agentEnv?.(base, null, {}), base);
});
// Qodo on #99, second review (d5d3007): a machine that isn't set up stops before any agent work
test('#99 40078388 and 89d294d4: an unset machine is refused before the agent starts, saying what is missing and no paths', () => {
  assert.deepEqual(lib.machineReady?.({ localConfig: true, claude: true }), { ok: true });
  const both = lib.machineReady?.({ localConfig: false, claude: false }) ?? {};
  assert.equal(both.ok, false);
  assert.equal(both.why, "This machine isn't set up: missing local config, claude not on PATH.");
  assert.equal(lib.machineReady?.({ localConfig: false, claude: true })?.why, "This machine isn't set up: missing local config.");
  assert.doesNotMatch(both.why, /\/|~/);
});

// Day 10: the gate's verdict as a `qodo-gate` commit status on the PR head, which the ruleset
// requires, so a PR merges only when the gate says done (or the owner bypasses it on GitHub).
const status = (g) => lib.gateStatus?.(g) ?? {};
test('qodo-gate: only a met gate is green, and it says how many Lows were flagged', () => {
  const r = fx('pr-87'), s = status(gate(r, HEAD(r)));
  assert.equal(s.state, 'success'); assert.match(s.description, /no open High or Medium/);
  const low = { ...r, finding_count: r.findings.length + 1, findings: [...r.findings, { id: 'low00001', title: 'a Low', action_level: 'informational', attribution_status: 'pending', git_sha: HEAD(r) }] };
  assert.match(status(gate(low, HEAD(r))).description, /1 Low flagged/);
});
test('qodo-gate: open High or Medium findings are red and counted', () => {
  const r = fx('pr-89-at-696f158'), s = status(gate(r, HEAD(r)));
  assert.equal(s.state, 'failure'); assert.match(s.description, /3 High or Medium open/);
});
test("qodo-gate: an incomplete or skipped review is red, never green", () => {
  for (const name of ['pr-64', 'pr-86']) { const r = fx(name); assert.equal(status(gate(r, HEAD(r))).state, 'failure', name); }
});
test("qodo-gate: no finished review of the head yet is pending, so it can't merge but isn't a verdict", () => {
  const r = fx('pr-87');
  assert.equal(status(gate(r, 'f'.repeat(40))).state, 'pending');
  assert.equal(status(gate({ readError: 'boom' }, 'a'.repeat(40))).state, 'pending');
});
test('qodo-gate: a head that moved is red', () => {
  const r = fx('pr-87');
  assert.equal(status(gate(r, HEAD(r), { prHead: 'e'.repeat(40) })).state, 'failure');
});
test("qodo-gate: the description fits GitHub's 140-character limit", () => {
  const long = { state: 'incomplete', why: 'x'.repeat(400) };
  assert.ok(status(long).description.length <= 140);
});

// Qodo's review of #104 (84e4f57), each finding as a test before its fix
test('#104 978b8c13: a failed Qodo read never puts the home path or username in the public status', () => {
  const who = { home: '/home/CORP.EXAMPLE.COM/someone', user: 'someone' };
  const g = { state: 'wait', why: "Qodo's review couldn't be read (spawnSync /home/CORP.EXAMPLE.COM/someone/.local/bin/qodo ENOENT)" };
  const d = lib.gateStatus?.(g, who)?.description ?? '/home/CORP.EXAMPLE.COM/someone';
  assert.doesNotMatch(d, /CORP\.EXAMPLE|someone|\/home\//); assert.match(d, /~\/\.local\/bin\/qodo/);
});
test("#104 b72e885c: the runner posts a status whenever it changes, waits included, and doesn't repeat one", () => {
  const ch = (...a) => lib.statusChange?.(...a);
  const wait = { state: 'pending', description: 'Waiting' }, ok = { state: 'success', description: 'met' };
  const k = ch(null, 'a'.repeat(40), ok);
  assert.ok(k, 'first status is posted');
  assert.equal(ch(k, 'a'.repeat(40), ok), null, 'the same status again is not reposted');
  assert.ok(ch(k, 'a'.repeat(40), wait), 'a re-review of the same commit turns a green status back to pending');
  assert.ok(ch(k, 'b'.repeat(40), ok), 'a new head gets its own status');
});
test('#104 2ea70199: the timer copies the whole scripts folder, so a new runner module never needs a unit change', () => {
  const unit = readFileSync(new URL('../scripts/systemd/qodo-agent.service', import.meta.url), 'utf8');
  assert.match(unit, /git -C %h\/qodo-hack-2026 archive -o \S+ origin\/main scripts && tar -x/);   // a failed archive stops the tick, never runs an old copy
});
test('#104 4cda905c: a finding blocking only because its label is unreadable is named as that, not as a High or Medium', () => {
  const r = fx('pr-87'), add = { ...r, finding_count: r.findings.length + 1, findings: [...r.findings, { id: 'canary02', title: 'odd', action_level: 'critical', attribution_status: 'pending', git_sha: HEAD(r) }] };
  const d = lib.gateStatus?.(gate(add, HEAD(r)))?.description ?? '';
  assert.match(d, /1 with a label the gate can't read/); assert.doesNotMatch(d, /1 High or Medium open/);
});
// Day 10: Codebase Wisdom checks the ticket's claims before any code is written. The runner doesn't
// take the investigator's word: each claim must cite a file, a line and a quote, and the quote must
// really be there (within 3 lines). A claim proven wrong stops the run; one it can't check goes on
// to the agent as an assumption to test.
const FILES = { 'web/peers.js': ['a', 'b', "  if (payload.from !== s.leader) return;   // fromLeader", 'd', 'e'] };
const at = (file, line) => FILES[file] || null;
const wisdom = (j) => lib.wisdomVerdict?.(j, at) ?? {};
const claim = (o) => ({ claim: 'results from anyone but the time keeper are dropped', verdict: 'holds', file: 'web/peers.js', line: 3, quote: 'payload.from !== s.leader', ...o });
test('wisdom: a cited claim that holds lets the work start', () => {
  const w = wisdom({ claims: [claim()] });
  assert.equal(w.state, 'proceed'); assert.equal(w.held.length, 1); assert.deepEqual(w.wrong, []);
});
test('wisdom: a claim proven wrong by a real quote stops the run before any code', () => {
  const w = wisdom({ claims: [claim(), claim({ claim: 'the late device keeps join results', verdict: 'wrong' })] });
  assert.equal(w.state, 'stop'); assert.equal(w.wrong.length, 1); assert.match(w.wrong[0].claim, /keeps join results/);
});
test("wisdom: a quote that isn't at the cited line isn't evidence, so the claim is only unverified", () => {
  for (const bad of [{ quote: 'something the file never says' }, { line: 50 }, { file: 'web/nope.js' }, { quote: '' }, { quote: 'a' }]) {
    const w = wisdom({ claims: [claim({ verdict: 'wrong', ...bad })] });
    assert.equal(w.state, 'proceed', JSON.stringify(bad)); assert.equal(w.unverified.length, 1); assert.deepEqual(w.wrong, []);
  }
});
test('wisdom: a quote 3 lines away still counts, 4 lines away does not', () => {
  assert.equal(wisdom({ claims: [claim({ line: 6 })] }).held.length, 1);
  assert.equal(wisdom({ claims: [claim({ line: 7 })] }).held.length, 0);
});
test('wisdom: paths outside the repo are never read', () => {
  const seen = [];
  lib.wisdomVerdict?.({ claims: [claim({ file: '../secret' }), claim({ file: '/etc/passwd' }), claim({ file: 'a/../../x' })] }, (f) => { seen.push(f); return null; });
  assert.deepEqual(seen, []);
});
test("wisdom: no result, or a result that checks nothing, can't let the work start", () => {
  for (const j of [null, {}, { claims: [] }, { claims: 'x' }, 'text']) assert.equal(wisdom(j).state, 'invalid', JSON.stringify(j));
});
test('wisdom: an unknown verdict is unverified, never holds', () => {
  const w = wisdom({ claims: [claim({ verdict: 'probably' })] });
  assert.equal(w.unverified.length, 1); assert.equal(w.held.length, 0);
});

// Day 10: Qodo's local review of the unpushed commits, run by the runner before every push. It goes
// through the same gate as the PR review (localRead turns `qodo review --json` into the PR read's shape).
const local = (name, head = 'h'.repeat(40)) => lib.gateVerdict?.(lib.localRead?.(fx(name), head, { status: 0 }), head) ?? {};
test('local review, Day 8 run A: 2 open Mediums block the push', () => {
  const g = local('local-day8-A');
  assert.equal(g.state, 'fix'); assert.deepEqual(g.blocking.map((f) => f.id.slice(0, 8)).sort(), ['07c384af', 'e5fa90a2']);
});
test('local review, Day 8 run J: the dismissed Medium is closed, the High still blocks, the Low is only flagged', () => {
  const g = local('local-day8-J');
  assert.equal(g.state, 'fix'); assert.ok(!g.blocking.some((f) => f.id.startsWith('4bf90ebe')));
  assert.ok(g.blocking.some((f) => f.id.startsWith('240d001d'))); assert.deepEqual(g.lows.map((f) => f.id.slice(0, 8)), ['98ac0a5b']);
});
test('local review: no findings and full coverage lets the push go ahead', () => {
  const r = { ...fx('local-day8-A'), findings: [] };
  assert.equal(lib.gateVerdict?.(lib.localRead?.(r, 'h', { status: 0 }), 'h')?.state, 'done');
});
test("local review: incomplete coverage or finding state is never clean", () => {
  const r = { ...fx('local-day8-A'), findings: [] };
  assert.equal(lib.gateVerdict?.(lib.localRead?.({ ...r, meta: { coverage: { complete: false } } }, 'h', { status: 0 }), 'h')?.state, 'incomplete');
  assert.equal(lib.gateVerdict?.(lib.localRead?.({ ...r, finding_state: { complete: false } }, 'h', { status: 0 }), 'h')?.state, 'incomplete');
  assert.equal(lib.gateVerdict?.(lib.localRead?.({ ...r, meta: {} }, 'h', { status: 0 }), 'h')?.state, 'incomplete');
});
test('local review: output that failed to run or parse is never clean', () => {
  assert.notEqual(lib.gateVerdict?.(lib.localRead?.({ readError: 'boom' }, 'h'), 'h')?.state ?? 'x', 'done');
  assert.notEqual(lib.gateVerdict?.(lib.localRead?.(null, 'h'), 'h')?.state ?? 'x', 'done');
  assert.notEqual(lib.gateVerdict?.(lib.localRead?.({ finding_state: { complete: true }, meta: { coverage: { complete: true } } }, 'h'), 'h')?.state ?? 'x', 'done');
});

// Day 10: a blind reviewer (no Qodo review, no agent report) reviews the PR once Qodo's gate is met.
// Its word isn't enough either: a High or Medium blocks only if its repro test, run by the runner,
// fails on an assertion. Others go to the owner, like Lows. (Blind review found something Qodo
// didn't on Days 7, 8 and 9.)
const blind = (j, runs) => lib.blindVerdict?.(j, runs) ?? {};
const bf = (o) => ({ title: 'late device shows No match', severity: 'Medium', file: 'web/net.js', line: 10, why: 'x', repro: '.agent/blind/late.test.mjs', ...o });
const RED = { ok: false, out: 'not ok 1 - late\n  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal' };
test('blind: a Medium whose repro fails on an assertion blocks', () => {
  const b = blind({ findings: [bf()] }, { '.agent/blind/late.test.mjs': RED });
  assert.equal(b.state, 'fix'); assert.equal(b.blocking.length, 1);
});
test("blind: a repro that passes, crashes or is missing doesn't block: it goes to the owner", () => {
  for (const run of [{ ok: true, out: 'ok 1' }, { ok: false, out: 'SyntaxError: Unexpected token' }, { ok: false, out: "Error [ERR_MODULE_NOT_FOUND]: Cannot find module" }, undefined]) {
    const b = blind({ findings: [bf()] }, run ? { '.agent/blind/late.test.mjs': run } : {});
    assert.equal(b.state, 'done', JSON.stringify(run)); assert.equal(b.flagged.length, 1); assert.deepEqual(b.blocking, []);
  }
});
test('blind: a repro outside .agent/blind/ or not a .test.mjs file is never run or trusted', () => {
  for (const repro of ['tests/net.test.mjs', '.agent/blind/../../x.test.mjs', '/tmp/x.test.mjs', '.agent/blind/x.js']) {
    const b = blind({ findings: [bf({ repro })] }, { [repro]: RED });
    assert.equal(b.state, 'done', repro); assert.deepEqual(lib.blindRepros?.({ findings: [bf({ repro })] }) ?? ['x'], [], repro);
  }
});
test('blind: a finding whose repro fails blocks whatever its label, since real bugs were labelled Low twice (Day 9, #95)', () => {
  assert.equal(blind({ findings: [bf({ severity: 'Low' })] }, { '.agent/blind/late.test.mjs': RED }).state, 'fix');
  assert.equal(blind({ findings: [bf({ severity: 'whatever' })] }, { '.agent/blind/late.test.mjs': RED }).state, 'fix');
  assert.equal(blind({ findings: [bf({ severity: 'Low', repro: undefined })] }, {}).state, 'done', 'a Low with no repro is only flagged');
});
test('blind: a clean review is done; no result at all is invalid, never clean', () => {
  assert.equal(blind({ findings: [] }, {}).state, 'done');
  for (const j of [null, {}, { findings: 'x' }]) assert.equal(blind(j, {}).state, 'invalid', JSON.stringify(j));
});

// Qodo's review of #107 (6242b87), each finding as a test before its fix
const runnerSrc = () => readFileSync(new URL('../scripts/agent-watch.mjs', import.meta.url), 'utf8');
test('#107 7645d535: a local review that exits non-zero is never clean, whatever it printed', () => {
  const clean = { ...fx('local-day8-A'), findings: [] };
  assert.equal(lib.gateVerdict?.(lib.localRead?.(clean, 'h', { status: 0 }), 'h')?.state, 'done');
  assert.notEqual(lib.gateVerdict?.(lib.localRead?.(clean, 'h', { status: 1 }), 'h')?.state ?? 'done', 'done');
  assert.notEqual(lib.gateVerdict?.(lib.localRead?.(clean, 'h', { status: null }), 'h')?.state ?? 'done', 'done');
});
test("#107 db31190a: a local review's own finding count and truncation flag reach the gate", () => {
  const r = fx('local-day8-A');
  assert.equal(lib.gateVerdict?.(lib.localRead?.({ ...r, finding_count: 5 }, 'h', { status: 0 }), 'h')?.state, 'incomplete');
  assert.equal(lib.gateVerdict?.(lib.localRead?.({ ...r, findings: [], qar_operation_result_truncated: true }, 'h', { status: 0 }), 'h')?.state, 'incomplete');
});
test('#107 03259bcb: a manual --post never turns a head green while its blind review is pending or failed', () => {
  const may = (st) => lib.mayPostSuccess?.(st);
  assert.equal(may([]), true, 'no blind review on this head (a PR made by hand): Qodo decides');
  assert.equal(may([{ context: 'blind-review', state: 'success' }]), true);
  assert.equal(may([{ context: 'blind-review', state: 'pending' }]), false);
  assert.equal(may([{ context: 'blind-review', state: 'failure' }, { context: 'blind-review', state: 'success' }]), false, 'the latest blind-review status counts');
  assert.equal(may([{ context: 'qodo-gate', state: 'failure' }, { context: 'blind-review', state: 'success' }]), true);
});
test("#107 5713b871: the blind review's result is published on the PR before the run is marked done", () => {
  const done = runnerSrc().match(/if \(b\.state === 'done'\) \{[\s\S]*?return stop\(n, s, L\.done/)?.[0] || '';
  assert.match(done, /publish\(n, s\)/);
});
test('#107 fe1405c2: local fix rounds start again after each push', () => {
  const push = runnerSrc().match(/const pushed = head\(s\);[\s\S]*?s\.phase = 'review'/)?.[0] || '';
  assert.match(push, /s\.localRounds = 0/);
});

// The blind review of #107 (d4ffccb): its repro, copied from .agent/blind/blind-status.test.mjs
test('blind review of #107: a blind review that reproduced a High is described as a High or Medium, not an unreadable label', () => {
  const blocking = [{ title: 'late device shows No match', severity: 'High', file: 'web/net.js', line: 10, why: 'x', repro: '.agent/blind/late.test.mjs' }];
  const { state, description } = lib.gateStatus?.({ state: 'fix', blocking, lows: [] }) ?? {};
  assert.equal(state, 'failure');
  assert.doesNotMatch(description ?? "label the gate can't read", /label the gate can't read/, description);
  assert.match(description ?? '', /1 High or Medium/, description);
});

// The blind review of #107 (23fbc47), round 3: its repro, copied from .agent/blind/blind-gap.test.mjs
test('blind review of #107 round 3: a head the runner pushed cannot be posted green before its blind review runs', () => {
  const push = runnerSrc().match(/function checkAndPush[\s\S]*?\nfunction openPr[\s\S]*?\n\}/)?.[0] || '';   // PR opening moved into openPr (#113)
  const statuses = /postBlind\(/.test(push)
    ? [{ context: 'blind-review', state: 'pending' }, { context: 'qodo-gate', state: 'pending' }]
    : [{ context: 'qodo-gate', state: 'pending' }];
  assert.equal(lib.mayPostSuccess?.(statuses), false, 'a runner-pushed head with no blind review yet may be posted green by --post');
});

// #96's first factory run (Day 10): its second test: commit added a browser test, but at that commit
// the first test: commit's unit tests still failed, so `npm test` (unit && browsers) never reached the
// browser test and the red check stopped the run for the wrong reason.
test('the red check runs the browser tests even when the unit tests fail', () => {
  const src = readFileSync(new URL('../scripts/agent-watch.mjs', import.meta.url), 'utf8');
  const red = src.match(/function proveRed[\s\S]*?\n\}/)?.[0] || '';
  assert.match(red, /npmTest\(dir, \{ bothSuites: true \}\)/);
  const npm = src.match(/function npmTest[\s\S]*?\n\}/)?.[0] || '';
  assert.match(npm, /test:unit; u=\$\?; echo "#suite direct"; node tests\/two-browser\.mjs; d=\$\?; echo "#suite relay"; node tests\/two-browser\.mjs --relay; r=\$\?/);   // with #221's suite markers
});

// The blind review of #110 (0c967b8): its repro, copied from .agent/blind/relay-hidden.test.mjs
test('blind review of #110: the red check runs the relay browser run even when the direct run fails', () => {
  const src = readFileSync(new URL('../scripts/agent-watch.mjs', import.meta.url), 'utf8');
  const scripts = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts;
  const cmd = src.match(/bothSuites \? \['sh', '-c', '([^']+)'\]/)?.[1];
  assert.ok(cmd, 'bothSuites command not found');
  let expanded = cmd, prev;
  do { prev = expanded; expanded = expanded.replace(/npm run ([\w:]+)/g, (_, k) => `(${scripts[k]})`); } while (expanded !== prev);
  assert.doesNotMatch(expanded, /&&/, `a failing run still short-circuits the next one: ${expanded}`);
});

// Day 10: the factory survives a flaky test run and an incomplete Qodo review, and resumes before a push.
// Measured that day: the first-transfer timeout (#100) stopped a run and turned CI red 3 times, and
// 9 of 31 Qodo PR review runs on this repo were incomplete.
const F = (fails) => ({ ok: false, out: fails.join('\n'), fails });
test('a failed npm test that passes on an identical re-run is flaky: it goes on, and says so', () => {
  const first = F(['FAIL timed out after 90 s at two-browser.mjs:212']), r = lib.testRetry?.(first, { ok: true, out: '', fails: [] }) ?? {};
  assert.equal(r.ok, true); assert.equal(r.flaky, true); assert.match(r.note ?? '', /two-browser\.mjs:212/);
});
test('a failed npm test that fails again is a failure, with the second run\'s lines', () => {
  const r = lib.testRetry?.(F(['FAIL a']), F(['FAIL b'])) ?? { ok: true };
  assert.equal(r.ok, false); assert.deepEqual(r.fails, ['FAIL b']);
});
test('a passing npm test needs no re-run', () => {
  const r = lib.testRetry?.({ ok: true, out: '', fails: [] }) ?? {};
  assert.equal(r.ok, true); assert.equal(r.flaky, false);
});
test('an incomplete review: ask Qodo again once per head, wait for its new run, then stop', () => {
  const plan = (o) => lib.reaskPlan?.(o);
  assert.equal(plan({ head: 'h1', runId: 7 }), 'reask', 'first incomplete review of this head');
  assert.equal(plan({ head: 'h1', runId: 7, asked: { head: 'h1', run: 7 } }), 'wait', 'still the run it saw before asking');
  assert.equal(plan({ head: 'h1', runId: 8, asked: { head: 'h1', run: 7 } }), 'stop', 'the new run is incomplete too');
  assert.equal(plan({ head: 'h2', runId: 9, asked: { head: 'h1', run: 7 } }), 'reask', 'a new head gets its own ask');
});
test('an owner /agent retry on the ticket resumes a run that stopped before its first push', () => {
  const plan = (s, asks) => lib.resumePlan?.(s, asks, { retryRounds: 5 });
  const s = { phase: 'help', branch: 'agent/96-x', dir: '/w/96', retryRounds: 0, stoppedAt: '2026-11-22T22:00:00Z' }, at = '2026-11-22T23:00:00Z';
  assert.equal(plan(s, [{ retry: true, at }]), 'resume');
  assert.equal(plan({ ...s, pr: 112 }, [{ retry: true, at }]), null, 'a run with a PR goes the PR way');
  assert.equal(plan(s, [{ retry: false, text: 'do x', at }]), null, 'only a retry: there is no PR to read instructions from');
  assert.equal(plan(s, []), null);
  assert.equal(plan({ ...s, retryRounds: 5 }, [{ retry: true, at }]), 'limit');
  assert.equal(plan({ ...s, phase: 'done' }, [{ retry: true, at }]), null);
});

// Qodo's review and the blind review of #113 (63bf29a), each finding as a test before its fix
test('#113 355112c7: a re-run that fails with no failing lines keeps the first run\'s lines, and a note without lines falls back to the output', () => {
  const r = lib.testRetry?.(F(['FAIL a']), { ok: false, out: '', fails: [] }) ?? {};
  assert.deepEqual(r.fails, ['FAIL a']);
  const n = lib.testRetry?.({ ok: false, out: 'x\nkilled after 15 min', fails: [] }, { ok: true, out: '', fails: [] }) ?? {};
  assert.match(n.note ?? '', /killed after 15 min/);
});
test('blind review of #113: an /agent retry written before the run stopped never resumes it', () => {
  const s = { phase: 'help', branch: 'agent/96-x', dir: '/w/96', stoppedAt: '2026-11-22T22:00:00Z' };
  assert.equal(lib.resumePlan?.(s, [{ retry: true, at: '2026-11-22T21:00:00Z' }], { retryRounds: 5 }), null);
  assert.equal(lib.resumePlan?.(s, [{ retry: true, at: '2026-11-22T23:00:00Z' }], { retryRounds: 5 }), 'resume');
  assert.equal(lib.resumePlan?.({ ...s, stoppedAt: undefined }, [{ retry: true, at: '2026-11-22T23:00:00Z' }], { retryRounds: 5 }), null, 'no stop time recorded: never resume');
});
test('#113 44689d11: a resume waits while another PR is open', () => {
  const s = { phase: 'help', branch: 'agent/96-x', dir: '/w/96', stoppedAt: '2026-11-22T22:00:00Z' };
  assert.equal(lib.resumePlan?.(s, [{ retry: true, at: '2026-11-22T23:00:00Z' }], { retryRounds: 5 }, { openPr: 113 }), 'wait');
});
test('#113 39277034 and the blind review: a dry run neither records a re-ask nor uses up a retry', () => {
  const src = runnerSrc();
  const reask = src.match(/if \(plan === 'reask'\) \{[\s\S]*?\n          \}/)?.[0] || '';
  assert.match(reask, /if \(!DRY\) \{ s\.reasked/);
  const resume = src.match(/for \(const \{ number: n \} of openTickets\(L\.help\)\) \{[\s\S]*?process\.exit\(0\);\n  \}/)?.[0] || '';
  assert.match(resume, /if \(DRY\) \{ console\.log\(`DRY RUN would resume/);
});
test('#113 304ebe3f: a branch pushed without its PR gets the PR on retry, not "no new commits"', () => {
  const push = runnerSrc().match(/function checkAndPush[\s\S]*?\n\}/)?.[0] || '';
  assert.match(push, /if \(!s\.pr && s\.head && head\(s\) === s\.head\) return openPr\(n, s, why\);/);
});

// #96 on Day 10: the runner asked Qodo again with `/review`, and Qodo answered "Sorry, something went
// wrong ... Please try again manually by commenting /agentic_review on this PR." and never ran.
test('the runner asks Qodo again with the command Qodo names: /agentic_review', () => {
  assert.match(runnerSrc(), /'--body', '\/agentic_review'/);
  assert.doesNotMatch(runnerSrc(), /'--body', '\/review'/);
});

// #96 on Day 10: an /agent round whose agent couldn't start (expired sign-in, exit 1) still used up one
// of the 3 instruction rounds, so the owner's last round was refused.
test("an /agent round whose agent run didn't finish and committed nothing doesn't count", () => {
  assert.equal(lib.roundCounts?.({ finished: false, committed: false }), false);
  assert.equal(lib.roundCounts?.({ finished: false, committed: true }), true, 'it changed something: it counts');
  assert.equal(lib.roundCounts?.({ finished: true, committed: false }), true, 'it ran and chose not to change anything: it counts');
});
test('the owner round gives its count back when the agent run didn\'t finish', () => {
  const src = runnerSrc();
  assert.match(src, /e\.unfinished = true/);
  assert.match(src, /roundCounts\(\{ finished: !e\.unfinished, committed: head\(s\) !== before \}\)/);
});

// Qodo's review and the blind review of #115 (984df74), each finding as a test before its fix
test('#115 6b83a02c and the blind review: a run the machine check stopped before it started is unfinished', () => {
  assert.match(runnerSrc(), /const m = machineCheck\(\); if \(!m\.ok\) \{ const e = new Stop\(m\.why\); e\.unfinished = true; throw e; \}/);
});

// #115, round 2: quoting Qodo's reason kept picking the wrong comment (Qodo edits its comments in place,
// for later heads), and missed the "Sorry" reply on the timeout path (Qodo and the blind review on
// #115). Both stops now link to Qodo's latest comment on the PR instead of quoting it.
test("an incomplete-review stop links to Qodo's latest comment instead of quoting one", () => {
  const src = runnerSrc();
  assert.doesNotMatch(src, /qodoReason/);
  assert.equal((src.match(/\$\{qodoLatest\(s\.pr\)\}/g) || []).length, 2, 'both stops, the second incomplete review and the timeout');
});

// Day 10: every Qodo PR review of a factory branch that had local findings came back incomplete,
// "Qodo could not verify all local findings on this PR." (8 of 8 runs on #112 and #116; 0 of 18 on
// PRs without). The gate accepts that one stated reason, and only when everything else holds.
const LINE = 'Qodo could not verify all local findings on this PR.';
const acc = (o) => lib.acceptLocalOnly?.(o) ?? { ok: true };
const incomplete = (r) => ({ ...r, review_session: { ...r.review_session, review_complete: false } });
const reviewOf = (head, extra = '', at = Date.parse('2099-01-01')) => ({ reviewed: head, at, body: `<h3>Code Review by Qodo</h3> findings <!-- qodo-daily-tip:end -->${extra}\n\n${LINE}\n<!-- https://github.com/x/commit/${head} -->` });
test('an incomplete review whose only stated reason is the local findings is accepted when everything else holds', () => {
  const r = incomplete(fx('pr-87')), h = HEAD(r), a = acc({ read: r, head: h, review: reviewOf(h), ciOk: true });
  assert.equal(a.ok, true); assert.equal(a.g?.state, 'done');
});
test('it is never accepted without that exact reason on this head, with CI red or not finished, or with a High or Medium open', () => {
  const r = incomplete(fx('pr-87')), h = HEAD(r);
  assert.equal(acc({ read: r, head: h, review: { reviewed: h, body: 'no reason given' }, ciOk: true }).ok, false, 'no reason');
  assert.equal(acc({ read: r, head: h, review: reviewOf('f'.repeat(40)), ciOk: true }).ok, false, 'the reason is for another head');
  assert.equal(acc({ read: r, head: h, review: { reviewed: h, body: 'Qodo could not verify all findings on this PR.' }, ciOk: true }).ok, false, 'another reason');
  assert.equal(acc({ read: r, head: h, review: reviewOf(h), ciOk: false }).ok, false, 'CI not green');
  const med = { ...r, finding_count: r.findings.length + 1, findings: [...r.findings, { id: 'med00001', title: 'm', action_level: 'remediation_recommended', attribution_status: 'pending', git_sha: h }] };
  assert.equal(acc({ read: med, head: h, review: reviewOf(h), ciOk: true }).ok, false, 'a Medium is open');
  assert.equal(acc({ read: { ...r, review_session: { ...r.review_session, status: 'started' } }, head: h, review: reviewOf(h), ciOk: true }).ok, false, 'still running');
  assert.equal(acc({ read: { ...r, review_session: { ...r.review_session, commit_sha: 'e'.repeat(40) } }, head: h, review: reviewOf(h), ciOk: true }).ok, false, 'a review of another commit');
  assert.equal(acc({ read: fx('pr-87'), head: h, review: reviewOf(h), ciOk: true }).ok, false, 'a complete review needs no exception');
});

// #202 (Day 19 replay): an incomplete review said only that, even when High or Medium findings were
// open. PR #116's head d264fe6 had 2 open Mediums (saved in evidence/day-19/ on day19-evidence).
test('#202: an incomplete review with High or Medium open names both, and is still red', () => {
  const r = fx('pr-116-at-d264fe6'), g = gate(r, HEAD(r)), s = status(g);
  assert.equal(g.state, 'incomplete');
  assert.equal(s.state, 'failure');
  assert.equal(s.description, "NOT DONE: 2 High or Medium open; Qodo's review of d264fe6 is also not complete");
  assert.deepEqual((g.blocking || []).map((f) => f.title), ['Presence gaps drop relay file chunks', 'A dropped offer can leave peers on relay']);
  const failed = { ...r, review_session: { ...r.review_session, status: 'failed' } };
  assert.equal(status(gate(failed, HEAD(r))).description, "NOT DONE: 2 High or Medium open; Qodo's review of d264fe6 was also failed");
});
test('#202: an incomplete review with nothing High or Medium open says the same as before', () => {
  const r = fx('pr-116-at-d264fe6'), closed = { ...r, findings: r.findings.map((f) => ({ ...f, attribution_status: 'implemented' })) };
  const s = status(gate(closed, HEAD(r)));
  assert.equal(s.state, 'failure');
  assert.equal(s.description, "NOT DONE: Qodo's review of d264fe6 is not complete");
});
test('#202: a review still running is pending, as before', () => {
  const r = fx('pr-116-at-d264fe6'), running = { ...r, review_session: { ...r.review_session, status: 'started' } };
  assert.deepEqual(status(gate(running, HEAD(r))), { state: 'pending', description: "Waiting: Qodo hasn't finished a review of d264fe6 yet" });
});
test("#202: qodo-gate.mjs prints the open High or Medium findings' titles under the verdict", () => {
  const r = fx('pr-116-at-d264fe6'), g = gate(r, HEAD(r));
  const line = lib.gateLine?.({ pr: 116, head: HEAD(r), status: status(g), g }) ?? '';
  assert.equal(line, "PR #116 at d264fe6: failure. NOT DONE: 2 High or Medium open; Qodo's review of d264fe6 is also not complete\n" +
    'Open High or Medium: Presence gaps drop relay file chunks; A dropped offer can leave peers on relay');
  assert.match(readFileSync(new URL('../scripts/qodo-gate.mjs', import.meta.url), 'utf8'), /console\.log\(gateLine\(/);
});

// Qodo's review of #213 (5b46413), each finding as a test before its fix
test('#213 4414dc1e: a null or non-object finding in a complete read blocks as unreadable, never done', () => {
  const r = fx('pr-87'), h = HEAD(r);
  for (const bad of [null, 'x', 7]) {
    const read = { ...r, finding_count: r.findings.length + 1, findings: [...r.findings, bad] };
    const g = gate(read, h);
    assert.equal(g.state, 'fix', `a ${JSON.stringify(bad)} entry`);
    assert.match(status(g).description, /1 with a label the gate can't read/);
  }
  const inc = { ...fx('pr-116-at-d264fe6'), findings: [null] }, gi = gate(inc, HEAD(inc));
  assert.equal(gi.state, 'incomplete'); assert.equal(gi.blocking?.length, 1, 'an incomplete review counts it too');
});
test('#213 033717f0: an out-of-range numeric entity never throws, so the verdict still prints and posts', () => {
  assert.equal(lib.decodeEntities('a &#x110000; b &#99999999; c &#x41;'), 'a � b � c A');
  const r = fx('pr-116-at-d264fe6'), bad = { ...r, findings: r.findings.map((f, i) => (i === 0 ? { ...f, title: 'Bad &#x110000; title' } : f)) };
  const g = gate(bad, HEAD(r));
  let line;
  assert.doesNotThrow(() => { line = lib.gateLine({ pr: 116, head: HEAD(r), status: status(g), g }); });
  assert.match(line, /Open High or Medium: Bad � title; A dropped offer/);
});
test('#213 eda1b365: control characters in a title are not printed, so a title cannot forge lines or terminal codes', () => {
  const r = fx('pr-116-at-d264fe6'), t = 'Real&#10;PR #1 at abc: success. Quality gate met&#27;[2J&#x9b;&#x202e;x';
  const bad = { ...r, findings: r.findings.map((f, i) => (i === 0 ? { ...f, title: t } : f)) };
  const g = gate(bad, HEAD(r)), line = lib.gateLine({ pr: 116, head: HEAD(r), status: status(g), g });
  assert.equal(line.split('\n').length, 2, 'the verdict and one list line, nothing forged');
  assert.doesNotMatch(line.split('\n')[1], /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/);
  assert.match(line, /Open High or Medium: Real PR #1 at abc: success\. Quality gate met \[2J x; A dropped offer/);
});
test("#213 cda8a878: findings the gate can't read are listed apart, not under High or Medium", () => {
  const r = fx('pr-116-at-d264fe6');
  const odd = { ...r, findings: [...r.findings, { id: 'odd00001', title: 'Odd one', action_level: 'something_new', attribution_status: 'pending', git_sha: HEAD(r) }, null] };
  const g = gate(odd, HEAD(r)), line = lib.gateLine({ pr: 116, head: HEAD(r), status: status(g), g });
  const [, real, unread] = line.split('\n');
  assert.equal(real, 'Open High or Medium: Presence gaps drop relay file chunks; A dropped offer can leave peers on relay');
  assert.equal(unread, "Open with a label the gate can't read: Odd one; (unreadable finding)");
});

// Day 10: the owner's own merge into main during an agent run stopped #96 ("Something changed on GitHub").
test("the GitHub footprint watches the run's own branch and the branch names, not every branch's commit", () => {
  const fp = runnerSrc().match(/const footprint = \(s\) => JSON\.stringify\(\{[\s\S]*?\}\);/)?.[0] || '';
  assert.match(fp, /ls-remote', '--heads', 'origin', s\.branch/); assert.match(fp, /names:/);
  assert.doesNotMatch(fp, /refs: sh\('git', \['ls-remote', '--heads', 'origin'\]/);
});
// Day 10: a round the agent stopped by the stopping rule was reported as "judged none valid".
test("a review round with no commit says the agent made no change and points to its report, without claiming why", () => {
  assert.doesNotMatch(runnerSrc(), /The agent judged none of the/);
  assert.match(runnerSrc(), /The agent made no commit for the/);
});

// Qodo's review and the blind review of #117 (afa986c), each finding as a test before its fix
test('#117 70c0b9f1 and the blind review: the local-findings reason must be the only one, in a comment updated after this review run started', () => {
  const r = incomplete(fx('pr-87')), h = HEAD(r);
  assert.equal(acc({ read: r, head: h, review: reviewOf(h, '\n\nQodo could not complete the security review on this PR.'), ciOk: true }).ok, false, 'a second stated reason');
  assert.equal(acc({ read: r, head: h, review: reviewOf(h, '\n\nSorry, something went wrong'), ciOk: true }).ok, false, 'an error alongside it');
  assert.equal(acc({ read: { ...r, review_session: { ...r.review_session, started_at: '2026-11-23T10:00:00Z' } }, head: h, review: reviewOf(h, '', Date.parse('2026-11-23T09:00:00Z')), ciOk: true }).ok, false, 'the comment is older than this review run');
});
test('#117 ba2f8c9a: qodo-gate.mjs applies the same rule, so a manual --post agrees with the runner', () => {
  const g = readFileSync(new URL('../scripts/qodo-gate.mjs', import.meta.url), 'utf8');
  assert.match(g, /acceptLocalOnly\(/); assert.match(g, /export function ciPassed/); assert.match(g, /export function reviewComment/);
  assert.match(runnerSrc(), /import \{[^}]*ciPassed[^}]*reviewComment[^}]*\} from '\.\/qodo-gate\.mjs'/);
});
test("#117 8186b50b and 489b96bb: CI counts only GitHub's latest npm test run, and only when it finished green", () => {
  const g = readFileSync(new URL('../scripts/qodo-gate.mjs', import.meta.url), 'utf8');
  assert.match(g, /filter=latest/); assert.match(g, /runs\.length > 0 && runs\.every\(\(c\) => c\.status === 'completed' && c\.conclusion === 'success'\)/);
});

// Qodo's review and the blind review of #117 (c69f5b7), round 2
test("#117 blind round 2: any other line in Qodo's notice section keeps the review incomplete, however it's phrased", () => {
  const r = incomplete(fx('pr-87')), h = HEAD(r);
  const body = (extra) => `<h3>Code Review by Qodo</h3> findings <!-- qodo-daily-tip:end -->\n\n${LINE}${extra}\n\n<!-- https://github.com/x/commit/${h} -->`;
  assert.equal(acc({ read: r, head: h, review: { reviewed: h, at: Date.parse('2099-01-01'), body: body('') }, ciOk: true }).ok, true);
  assert.equal(acc({ read: r, head: h, review: { reviewed: h, at: Date.parse('2099-01-01'), body: body('\nQodo failed to review 3 files on this PR.') }, ciOk: true }).ok, false);
  assert.equal(acc({ read: r, head: h, review: { reviewed: h, at: Date.parse('2099-01-01'), body: `<h3>Code Review by Qodo</h3> ${LINE} <!-- https://github.com/x/commit/${h} -->` }, ciOk: true }).ok, false, 'no notice section where Qodo puts it: not accepted');
});
test('#117 blind round 2 (Low): a review run with no start time is never accepted', () => {
  const r = incomplete(fx('pr-87')), h = HEAD(r);
  assert.equal(acc({ read: { ...r, review_session: { ...r.review_session, started_at: undefined } }, head: h, review: reviewOf(h), ciOk: true }).ok, false);
});
test("#117 f364e7d1: CI still running is a wait, not a refusal", () => {
  const r = incomplete(fx('pr-87')), h = HEAD(r), a = acc({ read: r, head: h, review: reviewOf(h), ciOk: 'pending' });
  assert.equal(a.ok, false); assert.equal(a.wait, true);
  assert.match(runnerSrc(), /if \(a\.wait\) \{/);
});

// Day 10 (#21): every valid High or Medium was fixed, so each fix opened the next finding and the loop
// didn't converge. A finding is fixed only if this branch introduced it (its repro passes on main and
// fails on the branch) or it's one of the ticket's acceptance cases. Anything else is deferred.
const SCOPE_RED = { ok: false, out: 'not ok 1\n  AssertionError [ERR_ASSERTION]: x' }, PASS = { ok: true, out: 'ok 1' }, CRASH = { ok: false, out: "SyntaxError: The requested module '../../web/net.js' does not provide an export named 'x'" };
const sp = (entries, b, m, ids = entries.map((e) => e.id)) => lib.scopePlan?.(ids, { entries }, b, m) ?? {};
const ent = (o) => ({ id: 'f1', repro: '.agent/scope/f1.test.mjs', acceptance: false, owner: '#24', ...o });
test('scope: a finding this branch introduced is fixed (passes on main, fails here)', () => {
  const p = sp([ent()], { '.agent/scope/f1.test.mjs': SCOPE_RED }, { '.agent/scope/f1.test.mjs': PASS });
  assert.deepEqual(p.fix, ['f1']); assert.deepEqual(p.defer, []);
});
test("scope: a repro that can't even load on main is about new code, so it's fixed", () => {
  assert.deepEqual(sp([ent()], { '.agent/scope/f1.test.mjs': SCOPE_RED }, { '.agent/scope/f1.test.mjs': CRASH }).fix, ['f1']);
});
test('scope: a pre-existing finding (fails on main too) outside the acceptance is deferred to its owner', () => {
  const p = sp([ent()], { '.agent/scope/f1.test.mjs': SCOPE_RED }, { '.agent/scope/f1.test.mjs': SCOPE_RED });
  assert.deepEqual(p.fix, []); assert.equal(p.defer[0]?.id, 'f1'); assert.equal(p.defer[0]?.owner, '#24');
});
test('scope: a pre-existing finding that is an acceptance case is still fixed', () => {
  assert.deepEqual(sp([ent({ acceptance: true })], { '.agent/scope/f1.test.mjs': SCOPE_RED }, { '.agent/scope/f1.test.mjs': SCOPE_RED }).fix, ['f1']);
});
test("scope: a repro that doesn't fail on the branch isn't evidence; the finding stays open for the owner", () => {
  const p = sp([ent()], { '.agent/scope/f1.test.mjs': PASS }, { '.agent/scope/f1.test.mjs': PASS });
  assert.deepEqual(p.fix, []); assert.deepEqual(p.defer, []); assert.deepEqual(p.unproven, ['f1']);
});
test('scope: a finding the agent gave no scope entry for, or an unsafe repro path, is fixed as before', () => {
  assert.deepEqual(sp([], {}, {}, ['f9']).fix, ['f9']);
  assert.deepEqual(sp([ent({ repro: '../x.test.mjs' })], {}, {}).fix, ['f1']);
});
test('scope: an owner that is not a ticket number is recorded as unassigned', () => {
  assert.equal(sp([ent({ owner: 'someone' })], { '.agent/scope/f1.test.mjs': SCOPE_RED }, { '.agent/scope/f1.test.mjs': SCOPE_RED }).defer[0]?.owner, null);
});
test('every fix round (local review, Qodo PR review, blind review) goes through the scope check first', () => {
  const src = runnerSrc();
  for (const kind of ['local', 'pr', 'blind']) assert.match(src, new RegExp(`scopeCheck\\(n, s, [\\s\\S]{0,400}?'${kind}'\\)`), kind);
});

// Qodo's review of #120 (1b5cafe), each finding as a test before its fix
test('#120 29c2bc77 and a05bf49e: blind findings go through the scope agent too, which judges acceptance and copies repros with their helpers', () => {
  const sc = runnerSrc().match(/function scopeCheck[\s\S]*?\n\}/)?.[0] || '';
  assert.doesNotMatch(sc, /items\.every\(\(f\) => f\.repro\)/); assert.match(SCOPE_PROMPT_SRC(), /already has a repro/);
});
function SCOPE_PROMPT_SRC() { return runnerSrc().match(/const SCOPE_PROMPT = [\s\S]*?`;/)?.[0] || ''; }
test('#120 76614eeb: when every blind finding is deferred, blind-review is posted as success', () => {
  assert.match(runnerSrc(), /postBlind\(prHead, \{ state: 'success', description: `Nothing this branch introduced/);
});
test('#120 19be3a47: a local finding\'s review id is read from either shape, and one without an id is never deferred', () => {
  const sc = runnerSrc();
  assert.match(sc, /f\.local_review_id \|\| local\.ids\[f\.id\]/); assert.match(sc, /if \(kind === 'local' && !it\?\.localReviewId\) return false;/);
});
test('#120 14fb16a8: a deferral counts only when Qodo says the finding was dismissed', () => {
  assert.match(lib.dismissedOk?.('{"results":{"a":{"status":"dismissed","reconciled":true}}}', 'a') ? 'ok' : 'no', /ok/);
  assert.equal(lib.dismissedOk?.('{"results":{"a":{"status":"conflict","reconciled":false}}}', 'a'), false);
  assert.equal(lib.dismissedOk?.('not json', 'a'), false);
});
test('#120 f08bd064: a scope entry whose repro file was never written counts as no entry', () => {
  assert.match(runnerSrc(), /existsSync\(join\(s\.dir, e\.repro\)\)/);
});
test('#120 cd258e23: the fix round sees only the in-scope findings, and is told which were deferred', () => {
  assert.match(runnerSrc(), /writeReview\(s, q && q\.reviewed === s\.head \? \{ \.\.\.q, open: q\.open\.filter/);
  assert.match(runnerSrc(), /Deferred, don't fix these/);
});
test('#120 f35d5586: the review-round limit is checked after the scope check', () => {
  const src = runnerSrc(), sc = src.indexOf("'pr');"), lim = src.indexOf('High or Medium findings still open after');
  assert.ok(sc > 0 && lim > sc, 'scope check before the limit');
});
test('#120 fe9292c1: each deferral proof names its head and titles in its first line', () => {
  assert.match(runnerSrc(), /\*\*Deferred by the scope rule\*\* \(\$\{kind\}, \$\{scopeProofCommit\(kind, s, .*?\)\}\): \$\{plan\.defer\.map/);   // the head now comes from scopeProofCommit (#206)
});
// Qodo's review of #120 (6c87d91), round 2
test('#120 98f185aa: the deferral asks Qodo for JSON', () => {
  assert.match(runnerSrc(), /'pr-review-session', 'dismiss', '--json', '--finding-ids'/);
});
test("#120 b5119c30: the owner's /agent rounds skip the local scope check", () => {
  const src = runnerSrc();
  assert.match(src, /if \(local\.g\.state === 'fix' && !ownerRound\) \{/);
  assert.match(src, /checkAndPush\(n, s, 'owner comment', \{ ownerRound: true \}\)/);
});

// #121, from the blind review of #120: a blind finding the runner had already reproduced, whose
// scope copy didn't fail, was dropped and blind-review went green.
test('#121: a blind finding the scope copy does not reproduce stays blocking', () => {
  const src = runnerSrc(), start = src.indexOf('const bplan = scopeCheck('), end = src.indexOf("postBlind(prHead, { state: 'success', description: `Nothing this branch introduced", start);
  assert.ok(start > 0 && end > start, 'blind scope block found');
  assert.match(src.slice(start, end), /bplan\.fix\.includes\(`blind-\$\{i\}`\) \|\| bplan\.unproven\.includes\(`blind-\$\{i\}`\)/);
});
// The blind review of #122 (1d917a8): a bad scope copy that fails everywhere could defer a reproduced blind finding
test("#122: a blind finding is judged on main by the blind review's own repro, not the scope agent's copy", () => {
  const p = lib.scopePlan?.(['blind-0'], { entries: [{ id: 'blind-0', repro: '.agent/blind/late.test.mjs', acceptance: false, owner: '#24' }] }, { '.agent/blind/late.test.mjs': SCOPE_RED }, { '.agent/blind/late.test.mjs': PASS }) ?? {};
  assert.deepEqual(p.fix, ['blind-0'], 'introduced: its own repro passes on main');
  assert.match(runnerSrc(), /if \(f\.repro\) e\.repro = f\.repro;   \/\/ the blind review's own repro/);
});
test('#122 (blind Low): a blind repro that fails on main too is deferred, so its path is accepted as a repro', () => {
  const p = lib.scopePlan?.(['blind-0'], { entries: [{ id: 'blind-0', repro: '.agent/blind/late.test.mjs', acceptance: false, owner: '#24' }] }, { '.agent/blind/late.test.mjs': SCOPE_RED }, { '.agent/blind/late.test.mjs': SCOPE_RED }) ?? {};
  assert.equal(p.defer?.[0]?.id, 'blind-0'); assert.deepEqual(p.fix, []);
});

// Day 10 (#21): the ticket didn't say what happens when a device's presence is late, so the agent
// invented a design (holding early messages) and each review found the next gap in it. Wisdom's
// open questions that decide the design now stop the run before any code, for the owner to answer.
test('design questions: only questions marked as deciding the design stop the run', () => {
  const r = lib.designQuestions?.({ questions: [
    { question: 'What happens when presence arrives after the first setup message?', decides_design: true, why: 'drop vs hold changes the code' },
    { question: 'Which wording for the toast?', decides_design: false },
    'a plain string question (older format)'] }) ?? {};
  assert.equal(r.blocking?.length, 1); assert.match(r.blocking[0].question, /presence arrives/);
  assert.equal(r.other?.length, 2);
});
test('design questions: none, or a malformed list, stops nothing', () => {
  for (const j of [{}, { questions: 'x' }, null, { questions: [{ decides_design: true }] }]) assert.equal(lib.designQuestions?.(j)?.blocking?.length ?? 1, 0, JSON.stringify(j));
});
// Day 10: GitHub answered HTTP 504 once and dropped the connection once, and each stopped a run.
test('a passing GitHub error is retried; a real one is not', () => {
  for (const m of ['gh: HTTP 504', 'HTTP 502: Bad Gateway', 'error connecting to api.github.com', 'read ECONNRESET', 'getaddrinfo EAI_AGAIN api.github.com', 'TLS handshake timeout'])
    assert.equal(lib.transientGh?.(m), true, m);
  for (const m of ['HTTP 404: Not Found', 'HTTP 422: Validation Failed', 'HTTP 403: Resource not accessible', 'a pull request for branch already exists'])
    assert.equal(lib.transientGh?.(m), false, m);
});
test('the runner retries gh on a passing error', () => {
  assert.match(runnerSrc(), /transientGh\(/);
});

// Qodo's review of #123 (60e0dbc), each finding as a test before its fix
test('#123 97ce0912: only reads are retried; a write is never repeated', () => {
  const r = (a) => lib.ghIsRead?.(a);
  assert.equal(r(['api', 'repos/x/pulls/1']), true);
  assert.equal(r(['issue', 'list', '-R', 'x']), true); assert.equal(r(['pr', 'view', '1']), true); assert.equal(r(['pr', 'list']), true);
  assert.equal(r(['api', '-X', 'POST', 'repos/x/statuses/s', '-f', 'state=success']), false);
  assert.equal(r(['api', 'repos/x/issues/1/labels', '-f', 'labels[]=x']), false, 'gh api with fields is a POST');
  assert.equal(r(['api', '--method', 'PATCH', 'repos/x/pulls/1']), false);
  assert.equal(r(['issue', 'comment', '1', '--body', 'x']), false); assert.equal(r(['pr', 'create']), false); assert.equal(r(['issue', 'edit', '1']), false);
});
test('#123 f49af0e8: a command that hit its own timeout is not retried', () => {
  assert.equal(lib.transientGh?.('spawnSync gh ETIMEDOUT'), false);
  assert.equal(lib.transientGh?.('gh: HTTP 504'), true);
});
test('#123 76a9de3d: a design stop is not resumed by /agent retry on the ticket', () => {
  const s = { phase: 'help', branch: 'agent/1-x', dir: '/w/1', stoppedAt: '2026-11-22T22:00:00Z', designStop: true };
  assert.equal(lib.resumePlan?.(s, [{ retry: true, at: '2026-11-22T23:00:00Z' }], { retryRounds: 5 }), null);
});
test('#123 blind round 2: a write flag in joined form also makes gh api a write', () => {
  for (const a of [['api', '--method=POST', 'x'], ['api', '-XPOST', 'x'], ['api', '-XGET', 'x', '-fk=v'], ['api', '--field=k=v', 'x'], ['api', '--raw-field=k=v', 'x'], ['api', '--input=f', 'x'], ['api', '-Fk=v', 'x']])
    assert.equal(lib.ghIsRead?.(a), false, a.join(' '));
  assert.equal(lib.ghIsRead?.(['api', '-XGET', 'x']), true); assert.equal(lib.ghIsRead?.(['api', '--method=GET', 'x']), true);
});

// Day 10 (#72): the design-question gate stopped #72 three times in a row, each with finer questions
// (the second and third about details). After LIMITS.designStops stops on a ticket, its remaining
// questions go to the agent: it decides and lists each choice under Assumptions in the PR.
// Qodo's review and the blind review of #126 (cbe00dc)
test('#126 (blind, reproduced): a bold **Assumptions** section, as the skill writes it, is read for the PR description', () => {
  const line = runnerSrc().split('\n').find((l) => l.startsWith('const assumptions = '));
  const assumptions = new Function(`${line.replace(/^const assumptions = /, 'return ')}`)();
  const report = '# Ticket #72\n\nDid the thing.\n\n**Assumptions**\n- Toast shows for 3 s\n- Downloads 300 ms apart\n\n**Proof**\n- npm test\n';
  assert.equal(assumptions(report), '- Toast shows for 3 s\n- Downloads 300 ms apart');
  assert.equal(assumptions('## Assumptions\n- x\n## Next\n- y\n'), '- x');
  assert.equal(assumptions('No section here\n'), '');
});

// Gate 6 converges (Day 10): after the first blind round, a later round reviews only the fix commits,
// and a reproduced finding that also fails on the head the last round reviewed was in code already
// reviewed: it goes to a ticket instead of blocking. One the fix commits introduced still blocks.
const red = { ok: false, out: 'AssertionError [ERR_ASSERTION]: x' };
const green = { ok: true, out: 'ok' };
test('gate 6 converges: a finding that also fails on the last reviewed head is deferred, not blocking', () => {
  assert.equal(typeof lib.convergePlan, 'function');
  const fs = [{ title: 'old', repro: '.agent/blind/old.test.mjs' }, { title: 'new', repro: '.agent/blind/new.test.mjs' }];
  const p = lib.convergePlan(fs, { '.agent/blind/old.test.mjs': red, '.agent/blind/new.test.mjs': green });
  assert.deepEqual(p.block.map((f) => f.title), ['new']);
  assert.deepEqual(p.defer.map((f) => f.title), ['old']);
});
test('gate 6 converges: a repro that can\'t run on the last reviewed head (missing module, no run) still blocks', () => {
  const fs = [{ title: 'a', repro: '.agent/blind/a.test.mjs' }, { title: 'b', repro: '.agent/blind/b.test.mjs' }];
  const p = lib.convergePlan(fs, { '.agent/blind/a.test.mjs': { ok: false, out: 'Error [ERR_MODULE_NOT_FOUND]: x' } });
  assert.deepEqual(p.block.map((f) => f.title), ['a', 'b']);
  assert.deepEqual(p.defer, []);
});
test('gate 6 converges: with no earlier blind round, everything reproduced blocks', () => {
  const fs = [{ title: 'a', repro: '.agent/blind/a.test.mjs' }];
  assert.deepEqual(lib.convergePlan(fs, null).block.map((f) => f.title), ['a']);
});
test('gate 6 converges: a later blind round is asked about the fix commits since the head it last reviewed', () => {
  const src = runnerSrc();
  assert.match(src, /BLIND_PROMPT\(n, s\.base, blindSince\(s\.blindHead, s\.head\)\)/);
  assert.match(src, /s\.blindHead = s\.head/);
});

// Qodo on #131: an acceptance case still blocks, a retry with no new commit reviews the whole diff,
// and a deferred ticket carries a runnable repro with its helpers.
test('#131 95de16b9: a finding in already-reviewed code that is an acceptance case still blocks', () => {
  assert.equal(typeof lib.convergeAfterScope, 'function');
  const items = [{ id: 'blind-0', title: 'old' }, { id: 'blind-1', title: 'old but acceptance' }, { id: 'blind-2', title: 'new' }];
  // the third argument lists the findings the scope run judged NOT an acceptance case
  const p = lib.convergeAfterScope(items, ['blind-0', 'blind-1'], ['blind-0']);
  assert.deepEqual(p.defer.map((f) => f.title), ['old']);
});
test('#131 62f6bbc3: a finding in already-reviewed code with no acceptance judgment still blocks', () => {
  const items = [{ id: 'blind-0', title: 'judged not acceptance' }, { id: 'blind-1', title: 'no scope entry' }];
  const p = lib.convergeAfterScope(items, ['blind-0', 'blind-1'], ['blind-0']);
  assert.deepEqual(p.defer.map((f) => f.title), ['judged not acceptance']);
  assert.match(runnerSrc(), /plan\.notAcceptance = /);
});
test('#131 9aaf15c9: a blind round on the head it already reviewed reviews the whole diff, not an empty range', () => {
  assert.equal(typeof lib.blindSince, 'function');
  assert.equal(lib.blindSince('abc', 'abc'), null);
  assert.equal(lib.blindSince('abc', 'def'), 'abc');
  assert.equal(lib.blindSince(undefined, 'def'), null);
  assert.match(runnerSrc(), /BLIND_PROMPT\(n, s\.base, blindSince\(s\.blindHead, s\.head\)\)/);
});
test('#131 898e53f5: a deferred ticket carries the whole repro and the helpers it imports', () => {
  assert.equal(typeof lib.reproBundle, 'function');
  const big = 'x'.repeat(7000);
  const files = { 'a.test.mjs': `import { h } from './helper.mjs';\n// ${big}\n`, 'helper.mjs': 'export const h = 1;\n', 'other.mjs': 'unrelated' };
  const md = lib.reproBundle(files, '.agent/blind/a.test.mjs');
  assert.match(md, /\.agent\/blind\/a\.test\.mjs/);
  assert.match(md, /\.agent\/blind\/helper\.mjs[\s\S]*export const h = 1;/);
  assert.ok(md.includes(big), 'the repro is not cut at 6,000 characters');
  assert.doesNotMatch(md, /unrelated/);
});
test('#131 de8f4908 / 340576f0: the last scope entry per finding decides, and an unproven finding is never deferred', () => {
  assert.equal(typeof lib.notAcceptanceIds, 'function');
  const j = { entries: [{ id: 'blind-0', acceptance: false }, { id: 'blind-0', acceptance: true }, { id: 'blind-1', acceptance: false }] };
  assert.deepEqual(lib.notAcceptanceIds(j), ['blind-1']);
  assert.match(runnerSrc(), /\.filter\(\(f\) => bplan\.fix\.includes\(f\.id\)\), b\.older, bplan\.notAcceptance\)/);
});

// #206: a local scope check that defers a finding before the first push has no s.head yet
test('the deferral proof names the commit that was checked, even before the first push (#206)', () => {
  assert.equal(typeof lib.scopeProofCommit, 'function', 'scopeProofCommit exists');
  assert.equal(lib.scopeProofCommit('local', { base: 'b'.repeat(40) }, 'c'.repeat(40)), 'ccccccc', 'local, nothing pushed yet: the branch head the local review checked');
  assert.equal(lib.scopeProofCommit('local', { head: 'a'.repeat(40), base: 'b'.repeat(40) }, 'c'.repeat(40)), 'ccccccc', 'local after a push: still the unpushed head it checked');
  assert.equal(lib.scopeProofCommit('pr', { head: 'a'.repeat(40) }, 'c'.repeat(40)), 'aaaaaaa', 'PR review: the pushed head');
  assert.equal(lib.scopeProofCommit('blind', { head: 'a'.repeat(40) }, 'c'.repeat(40)), 'aaaaaaa', 'blind review: the pushed head');
  assert.equal(lib.scopeProofCommit('pr', {}, undefined), 'unknown', 'never throws');
});

test('scopeCheck writes its proof with scopeProofCommit, not s.head.slice (#206)', () => {
  const src = readFileSync(new URL('../scripts/agent-watch.mjs', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('function scopeCheck('), src.indexOf('\n}\n', src.indexOf('function scopeCheck(')));
  assert.doesNotMatch(body, /s\.head\.slice/, 'no s.head.slice in scopeCheck');
  assert.match(body, /scopeProofCommit\(kind, s, /);
});

// Factory v3 step 1: my own branches and PRs neither block the factory nor stop a run.
// Only agent work counts: branches under agent/ and PRs opened from them.
test('only agent PRs count as open work: my own PRs block neither a new ticket nor a retry', () => {
  const mine = [{ number: 214, headRefName: 'checkly-invite-monitor' }, { number: 216, headRefName: 'demo-one-photo' }];
  assert.deepEqual(lib.agentPrs?.(mine), []);
  assert.deepEqual(lib.agentPrs?.([...mine, { number: 209, headRefName: 'agent/204-a-left-room' }]).map((p) => p.number), [209]);
});
test('the footprint names agent branches only: a branch of mine between two readings changes nothing, an agent/ one does', () => {
  const before = 'aaa\trefs/heads/main\nbbb\trefs/heads/agent/204-a-left-room\n';
  const names = (out) => lib.agentBranchNames?.(out);
  assert.ok(typeof names(before) === 'string');
  assert.equal(names(before + 'ccc\trefs/heads/demo-one-photo\n'), names(before), 'my new branch');
  assert.equal(names(before.replace('aaa', 'eee')), names(before), 'main moved');
  assert.notEqual(names(before + 'ddd\trefs/heads/agent/999-made-by-the-agent\n'), names(before), 'a new agent branch');
});
test('the footprint watches the newest agent PR, so a PR of mine pushing old ones out of the list changes nothing', () => {
  const prs = [{ number: 217, headRefName: 'my-docs' }, { number: 209, headRefName: 'agent/204-x' }, { number: 154, headRefName: 'agent/102-y' }];
  assert.equal(lib.newestAgentPr?.(prs), 209);
  assert.equal(lib.newestAgentPr?.([{ number: 230, headRefName: 'mine' }, ...prs.slice(0, 2)]), 209, 'an old agent PR fell off the list');
  assert.equal(lib.newestAgentPr?.([{ number: 231, headRefName: 'agent/999-z' }, ...prs]), 231, 'a new agent PR');
  assert.equal(lib.newestAgentPr?.([{ number: 5, headRefName: 'x' }]), 0);
});
test('the runner uses the agent-only helpers for the footprint and for "is work open"', () => {
  const src = runnerSrc();
  const fp = src.match(/const footprint = \(s\) => JSON\.stringify\(\{[\s\S]*?\}\);/)?.[0] || '';
  assert.match(fp, /agentBranchNames\(/); assert.match(fp, /newestAgentPr\(/);
  assert.doesNotMatch(src, /ghJson\('pr', 'list', '-R', REPO, '--state', 'open', '--limit', '1'/, 'any open PR still blocks');
  assert.match(src, /agentPrs\(/);
});
// #71's run left a 3.5 GB core dump in the worktree, which stopped the run as an uncommitted change
test('code the agent writes runs in a container that writes no core dumps', () => {
  assert.match(runnerSrc(), /docker run [^`]*--ulimit core=0/);
});
// #71's retry failed its browser test because the Playwright image was gone and was pulled mid-test
test('a machine without the browser image is not ready, and says so without paths', () => {
  const r = lib.machineReady({ localConfig: true, claude: true, image: false });
  assert.equal(r.ok, false); assert.match(r.why, /browser image/); assert.doesNotMatch(r.why, /\//);
  assert.equal(lib.machineReady({ localConfig: true, claude: true, image: true }).ok, true);
});
test('the runner fetches a missing browser image before any test, rather than mid-test', () => {
  assert.match(runnerSrc(), /docker', \['image', 'inspect', IMAGE\]/); assert.match(runnerSrc(), /docker', \['pull', IMAGE\]/);
});

// Factory v3 step 1b: a red `npm test` is checked on main before the agent is asked to fix it.
// #61, #96 and #71 each stopped on a step that was already failing on main (#71: #220 changed the
// header the test expects). Qodo on #221: match each failure with its suite and its assertion, and
// never let a different failure on main excuse a new one on the branch.
const out = (...l) => l.join('\n');
const run = (ok, o) => ({ ok, out: o, fails: o.split('\n').filter((l) => /^FAIL |^✖ /.test(l)) });
test('every failure that also fails on main, in the same suite with the same assertion, is pre-existing; durations and line numbers don\'t count', () => {
  const branch = out('✖ a test (3.1ms)', '  AssertionError [ERR_ASSERTION]: header says 2 here', '#suite direct', 'FAIL timed out after 30 s at two-browser.mjs:919: header');
  const main = out('✖ a test (2.7ms)', '  AssertionError [ERR_ASSERTION]: header says 2 here', '#suite direct', 'FAIL timed out after 30 s at two-browser.mjs:905: header');
  assert.equal(lib.redOnMain?.(branch, [run(false, main)]), 'pre-existing');
});
test('Qodo on #221 (1): a different browser failure on main doesn\'t excuse a new one on the branch', () => {
  assert.equal(lib.redOnMain?.(out('#suite direct', 'FAIL page.click: Timeout 30000ms exceeded.'), [run(false, out('#suite direct', 'FAIL timed out after 60 s at two-browser.mjs:597: files'))]), 'new');
});
test('Qodo on #221 (3): the same test failing on a different assertion, or the same line in the other browser mode, is new', () => {
  assert.equal(lib.redOnMain?.(out('✖ a test (1ms)', '  AssertionError [ERR_ASSERTION]: expected 3'), [run(false, out('✖ a test (1ms)', '  AssertionError [ERR_ASSERTION]: expected 2'))]), 'new');
  assert.equal(lib.redOnMain?.(out('#suite direct', 'FAIL went direct'), [run(false, out('#suite direct', 'PASS went direct', '#suite relay', 'FAIL went direct'))]), 'new');
});
test('Qodo on #221 (6): a crash with no failing line counts as pre-existing when main crashes the same way', () => {
  const crash = out('#suite direct', 'Error: browserType.launch: Target page, context or browser has been closed');
  assert.equal(lib.redOnMain?.(crash, [run(false, crash)]), 'pre-existing');
  assert.equal(lib.redOnMain?.(crash, [run(false, out('#suite direct', 'Error: something else'))]), 'new');
});
test('a unit or browser failure with main green is the branch\'s', () => {
  assert.equal(lib.redOnMain?.(out('✖ the new share test (1ms)'), [run(true, '')]), 'new');
  assert.equal(lib.redOnMain?.(out('#suite direct', 'FAIL page.click: Timeout 30000ms exceeded.'), [run(true, ''), run(true, '')]), 'new');
});
test('the runner checks main before it sends a red npm test to the agent, and marks each browser suite in the output', () => {
  const src = runnerSrc(), i = src.indexOf('redOnMain('), j = src.indexOf("agent(n, s, 'fix-tests'");
  assert.ok(i > 0 && i < j, 'redOnMain runs before the fix-tests agent');
  assert.match(src, /#suite direct/); assert.match(src, /#suite relay/);
});
test('Qodo on #221 (4): a head pushed while red on main says so, never "passes"', () => {
  assert.match(runnerSrc(), /mainRedAt === pushed/);
});
test('Qodo on #221 (5): the machine check (with the browser image) runs before every test run, a retry\'s too', () => {
  const src = runnerSrc(), c = src.indexOf('function checkAndPush('), t = src.indexOf('npmTest(s.dir)', c);
  assert.ok(src.slice(c, t).includes('machineCheck()'), 'machineCheck before the first npmTest in checkAndPush');
});
test('Qodo on #221 (2): every open PR is read to find an agent one, not just the first 100', () => {
  assert.doesNotMatch(runnerSrc(), /'--state', 'open', '--limit', '100'/);
});
test('Qodo on #221 (7): a red branch with no output at all is the branch\'s, and only an explicit pre-existing verdict lets a run go on', () => {
  assert.equal(lib.redOnMain('', [run(false, out('#suite direct', 'FAIL went direct'))]), 'new');
  assert.equal(lib.redOnMain('\n\n', [run(false, '')]), 'new');
  assert.match(runnerSrc(), /if \(verdict === 'pre-existing'\) \{/);
});

// Factory v3 step 2: faster runs. The red check was the biggest machine cost (3.9 h over 65 runs,
// 13–30 Nov): it ran unit + direct + relay for every test: commit on every round.
test('a test: commit that changes only unit test files is red-checked with just those files', () => {
  assert.deepEqual(lib.redCommand?.(['tests/share.test.mjs', 'tests/check.test.mjs']), { both: false, args: ['node', '--test', '--test-timeout=60000', 'tests/share.test.mjs', 'tests/check.test.mjs'] });
});
test('a test: commit that touches the browser test, or any other test file, gets the full red check', () => {
  assert.deepEqual(lib.redCommand?.(['tests/two-browser.mjs']), { both: true });
  assert.deepEqual(lib.redCommand?.(['tests/share.test.mjs', 'tests/fixtures/x.jpg']), { both: true });
});
test('a test: commit proven red once is not run again in a later round (its commit can\'t change)', () => {
  const src = runnerSrc(), red = src.match(/function proveRed[\s\S]*?\n\}/)?.[0] || '';
  assert.match(red, /s\.redProven\?\.\[c\.sha\]/); assert.match(red, /redCommand\(/);
});
test('a head that already passed npm test is not tested again (a retry on the same commit)', () => {
  const src = runnerSrc(), c = src.indexOf('function checkAndPush('), t = src.indexOf('npmTest(s.dir)', c);
  assert.match(src.slice(c, t), /s\.passedAt === head\(s\)/);
  assert.match(src, /s\.passedAt = head\(s\)/);
});
test('the timer checks every 5 minutes, so a retry or an answer is picked up quickly', () => {
  const timer = readFileSync(new URL('../scripts/systemd/qodo-agent.timer', import.meta.url), 'utf8');
  assert.match(timer, /OnUnitInactiveSec=5min/);
});

// Factory v3 step 2b: Qodo's PR review incomplete twice stopped 4 runs (#96, #102, #112, #116).
// Fallback: a full Qodo review on this laptop of the PR's whole change (main..head). Clean, with CI
// green: the run goes on, and the PR says which review the gate used. Anything else still stops.
test('a clean full local review of the PR with CI green stands in for an incomplete PR review', () => {
  const done = { state: 'done', blocking: [], lows: [] };
  assert.equal(lib.fallbackGate?.({ local: done, ciOk: true })?.state, 'done');
  assert.equal(lib.fallbackGate?.({ local: done, ciOk: false })?.state, 'incomplete', 'CI not green');
  assert.equal(lib.fallbackGate?.({ local: { state: 'fix', blocking: [{ id: 'x' }], lows: [] }, ciOk: true })?.state, 'fix', 'findings still block');
  assert.equal(lib.fallbackGate?.({ local: { state: 'incomplete', why: 'x' }, ciOk: true })?.state, 'incomplete');
});
test('Qodo on #222 (1): CI still running is a wait, never a pass', () => {
  const done = { state: 'done', blocking: [], lows: [] };
  assert.equal(lib.fallbackGate({ local: done, ciOk: 'pending' }).state, 'wait');
});
test('Qodo on #222 (2): High or Medium findings the incomplete PR review still has open keep blocking', () => {
  const done = { state: 'done', blocking: [], lows: [] }, open = { state: 'incomplete', blocking: [{ id: 'p1', title: 'x' }] };
  const f = lib.fallbackGate({ local: done, ciOk: true, pr: open });
  assert.equal(f.state, 'fix'); assert.deepEqual(f.blocking.map((x) => x.id), ['p1']);
  const both = lib.fallbackGate({ local: { state: 'fix', blocking: [{ id: 'p1' }, { id: 'l1' }], lows: [] }, ciOk: true, pr: open });
  assert.deepEqual(both.blocking.map((x) => x.id), ['p1', 'l1'], 'one entry per finding');
});
test('Qodo on #222 (3): a gate met by the fallback says so, and qodo-gate.mjs --post keeps it rather than undoing it', () => {
  const f = lib.fallbackGate({ local: { state: 'done', blocking: [], lows: [] }, ciOk: true });
  assert.match(lib.gateStatus(f).description, /^Quality gate met by a full local review/);
  const fell = [{ context: 'qodo-gate', state: 'success', description: lib.gateStatus(f).description }];
  assert.equal(lib.keepsFallback?.(fell), true);
  assert.equal(lib.keepsFallback?.([{ context: 'qodo-gate', state: 'success', description: 'Quality gate met: no open High or Medium, 0 Lows flagged' }]), false);
  assert.equal(lib.keepsFallback?.([]), false);
  const g = readFileSync(new URL('../scripts/qodo-gate.mjs', import.meta.url), 'utf8');
  assert.match(g, /keepFallback\(\{ g, statuses: statusesOf\(head\) \}\)/);   // narrowed by (4)
});
test('the runner falls back to a full local review before it stops on a twice-incomplete PR review', () => {
  const src = runnerSrc(), i = src.indexOf('fallbackGate('), j = src.indexOf("twice: the runner asked Qodo to review again");
  assert.ok(i > 0 && i < j, 'fallbackGate before the twice-incomplete stop');
  assert.match(src, /'review', '--base', mergeBase/);
});
test('Qodo on #222 (4): the fallback\'s green is kept only while the PR review is still incomplete with nothing open', () => {
  const fell = [{ context: 'qodo-gate', state: 'success', description: 'Quality gate met by a full local review: no open High or Medium, 0 Lows flagged' }];
  assert.equal(lib.keepFallback?.({ g: { state: 'incomplete', blocking: [] }, statuses: fell }), true);
  assert.equal(lib.keepFallback({ g: { state: 'fix', blocking: [{ id: 'x' }] }, statuses: fell }), false, 'a completed review with blockers posts its failure');
  assert.equal(lib.keepFallback({ g: { state: 'incomplete', blocking: [{ id: 'x' }] }, statuses: fell }), false, 'an incomplete review that names a blocker posts it');
  assert.equal(lib.keepFallback({ g: { state: 'incomplete', blocking: [] }, statuses: [] }), false);
  assert.match(readFileSync(new URL('../scripts/qodo-gate.mjs', import.meta.url), 'utf8'), /keepFallback\(\{ g, statuses: statusesOf\(head\) \}\)/);
});
test('Qodo on #222 (5): only a complete local review is kept for the head, so a retry after a Qodo hiccup runs it again', () => {
  assert.match(runnerSrc(), /\['done', 'fix'\]\.includes\(s\.fallbackLocal\?\.g\?\.state\)/);
});

// Factory v3, the intake lane (#217): every ticket is checked before any code. Read-only, so it runs
// while a build is going. Clean tickets go straight to ready-for-agent; open questions wait for me in
// one Decisions issue, each with a recommended answer, and an answer is never asked for twice.
const sc = (o = {}) => ({ clarity: 0, acceptance: 0, size: '1-4h', independent: true, ...o });
test('intake: the worse of the two scorers counts, and a ticket is ready only when every line passes', () => {
  assert.equal(lib.intakeVerdict?.({ a: sc(), b: sc(), wrong: [], open: [], prdConflicts: [] }).state, 'ready');
  assert.equal(lib.intakeVerdict({ a: sc(), b: sc({ clarity: 2 }), wrong: [], open: [], prdConflicts: [] }).state, 'not-ready', 'one scorer says vague');
  assert.equal(lib.intakeVerdict({ a: sc({ size: '>4h' }), b: sc(), wrong: [], open: [], prdConflicts: [] }).state, 'split');
  assert.equal(lib.intakeVerdict({ a: sc({ independent: false }), b: sc(), wrong: [], open: [], prdConflicts: [] }).state, 'not-ready');
});
test('intake: wrong facts, open questions or a PRD conflict mean it needs me, never ready', () => {
  assert.equal(lib.intakeVerdict({ a: sc(), b: sc(), wrong: [{ claim: 'x' }], open: [], prdConflicts: [] }).state, 'not-ready');
  assert.equal(lib.intakeVerdict({ a: sc(), b: sc(), wrong: [], open: [{ question: 'q' }], prdConflicts: [] }).state, 'needs-decision');
  assert.equal(lib.intakeVerdict({ a: sc(), b: sc(), wrong: [], open: [], prdConflicts: [{ prd: 'C3', why: 'x' }] }).state, 'needs-decision');
});
test('intake: ICE priority is impact x confidence x ease, from the rubric', () => {
  assert.equal(lib.iceScore?.({ impact: 3, verdict: 'ready', size: '15m-1h' }), 27);
  assert.equal(lib.iceScore({ impact: 2, verdict: 'needs-decision', size: '1-4h' }), 8);
  assert.equal(lib.iceScore({ impact: 1, verdict: 'not-ready', size: '>4h' }), 1);
});
test('decisions: open ones are tick boxes with a number and a recommended answer; ticked or /decide answers are read back', () => {
  const body = lib.renderDecisions?.({ open: [{ id: 14, tickets: [169, 168], question: 'Fast pings with no taps?', recommended: 'Yes, up to JOIN_MAX' }], answered: [{ id: 3, tickets: [71], question: 'Who can share?', answer: 'Any holder', how: 'accepted' }] });
  assert.match(body, /- \[ \] \*\*D-14\*\* \(#169, #168\) Fast pings with no taps\? → Recommended: Yes, up to JOIN_MAX/);
  assert.match(body, /\*\*D-3\*\* \(#71\) Who can share\? → \*\*Any holder\*\*/);
  const ticked = body.replace('- [ ] **D-14**', '- [x] **D-14**');
  const read = lib.readDecisions?.(ticked, [{ user: 'jtbinith', body: '/decide D-14: no, calm at once' }, { user: 'someone', body: '/decide D-3: mine' }], 'jtbinith');
  assert.deepEqual(read.answered.map((d) => [d.id, d.answer, d.how]), [[3, 'Any holder', 'accepted'], [14, 'no, calm at once', 'decided']], 'my /decide wins over the tick; nobody else\'s counts');
  assert.deepEqual(read.open, []);
});
test('intake comment: one table of the rubric, then what needs me, in plain words', () => {
  const c = lib.intakeComment?.({ n: 169, verdict: { state: 'needs-decision', why: ['1 open question'] }, a: sc(), b: sc({ acceptance: 1 }), ice: 8, wrong: [{ claim: 'openJoin is at :2398', correction: 'it is at :2527' }], open: [{ id: 14, question: 'q?', recommended: 'r' }], reused: [{ id: 3, question: 'Who?', answer: 'Any holder' }], prdConflicts: [], held: 12 });
  assert.match(c, /^<!-- intake:169 -->/); assert.match(c, /\*\*Intake: needs your decision\*\*/);
  assert.match(c, /D-14/); assert.match(c, /D-3.*Any holder/); assert.match(c, /openJoin is at :2398/); assert.match(c, /priority 8/);
});
test('intake.mjs is read-only: the scorers write only their result file, nothing is committed or pushed, only my triage label counts', () => {
  const src = readFileSync(new URL('../scripts/intake.mjs', import.meta.url), 'utf8');
  assert.match(src, /Edit\(\/\$\{dir\}\/\.agent\/intake\.json\)/); assert.match(src, /Edit\(\/\$\{dir\}\/\.agent\/score\.json\)/);
  assert.match(src, /const SCORER = \{ tools: 'Read,Glob,Grep,Write'/, 'the blind scorer has no shell and no Qodo');
  assert.doesNotMatch(src, /\['(push|commit)'/, 'never runs git push or git commit');
  assert.match(src, /labelledByMe\(x\.number, L\.triage\)/); assert.match(src, /x\.user\.login === OWNER/);
  assert.match(src, /intake\.lock/, 'its own lock, separate from the build lane');
});
test('the intake timer runs every 5 minutes from its own copy of the scripts', () => {
  const t = readFileSync(new URL('../scripts/systemd/qodo-intake.timer', import.meta.url), 'utf8'), s = readFileSync(new URL('../scripts/systemd/qodo-intake.service', import.meta.url), 'utf8');
  assert.match(t, /OnUnitInactiveSec=5min/); assert.match(s, /intake\/intake\.mjs/);
});
// Intake decides and logs (1 Dec): only questions on the must-ask list wait for me. The rest are decided
// with the recommended answer, logged in the Decisions issue as the factory's, and correctable with /decide.
test('intake: only must-ask questions wait for me; the rest are decided by the factory and logged', () => {
  const qs = [{ question: 'Which clock for pacing?', must_ask: null, recommended: 'performance.now()' }, { question: 'How long do fast pings last?', must_ask: 'what users see', recommended: 'latest of open or push' }];
  const r = lib.splitQuestions?.(qs);
  assert.deepEqual(r.ask.map((q) => q.question), ['How long do fast pings last?']);
  assert.deepEqual(r.decide.map((q) => q.question), ['Which clock for pacing?']);
  assert.deepEqual(lib.splitQuestions([{ question: 'x', must_ask: 'something made up' }]).ask.length, 0, 'only the listed reasons count');
  assert.ok(lib.MUST_ASK?.includes('message format'));
});
test('decisions: the factory\'s own decisions are logged as such and read back', () => {
  const body = lib.renderDecisions({ answered: [{ id: 9, tickets: [169], question: 'Which clock?', answer: 'performance.now()', how: 'factory' }] });
  assert.match(body, /\*\*D-9\*\* \(#169\) Which clock\? → \*\*performance\.now\(\)\*\* \(decided by the factory: \/decide to change it\)/);
  assert.equal(lib.readDecisions(body, [], 'jtbinith').answered[0].how, 'factory');
});
// #169's second intake (1 Dec): 9 "wrong" statements were all old line numbers for code that is still
// there and still does what the ticket says. A line that moved is not a wrong ticket: it never stops a run
// or sends a ticket back, and the correction is shown.
test('Wisdom: a statement that holds but at another line is "moved", counted as held, never a stop', () => {
  const lines = () => ['', 'function openJoin() {', ''];
  const w = lib.wisdomVerdict({ claims: [{ claim: 'openJoin is at :2398', verdict: 'moved', file: 'web/index.html', line: 2, quote: 'function openJoin() {', note: 'it is at 2527' }] }, lines);
  assert.equal(w.state, 'proceed'); assert.equal(w.wrong.length, 0); assert.equal(w.moved?.length, 1); assert.equal(w.held.length, 1);
});
test('the Wisdom prompt asks for "moved" when only the location is out of date', () => {
  assert.match(readFileSync(new URL('../scripts/intake.mjs', import.meta.url), 'utf8'), /holds\|moved\|wrong\|unverified/);
});
// #169 (1 Dec): intake marked it ready, then the build lane's own Wisdom check found one more question
// and stopped it. A ticket that passed intake never stops the build for a design question: the agent
// decides it and lists it under Assumptions in the PR, where I correct it if needed.
test('a ticket whose latest intake says ready has passed intake; anyone else\'s comment doesn\'t count', () => {
  const h = lib.bodyHash('the ticket');
  const ready = { user: { login: 'jtbinith' }, body: `<!-- intake:169 body:${h} -->\n**Intake: ready for the agent** · priority 18 (ICE)` };
  const asked = { user: { login: 'jtbinith' }, body: `<!-- intake:169 body:${h} -->\n**Intake: needs your decision** · priority 8 (ICE)` };
  assert.equal(lib.passedIntake?.([asked, ready], 169, 'jtbinith', 'the ticket'), true);
  assert.equal(lib.passedIntake([ready, asked], 169, 'jtbinith', 'the ticket'), false, 'the latest intake counts');
  assert.equal(lib.passedIntake([{ ...ready, user: { login: 'someone' } }], 169, 'jtbinith', 'the ticket'), false);
  assert.equal(lib.passedIntake([ready], 170, 'jtbinith', 'the ticket'), false);
});
// #169 (1 Dec, 12:03): my push of #225, whose commit messages mention #169, added "referenced" events to
// the ticket during its Wisdom run and stopped it. A mention from elsewhere isn't the agent
test('the footprint counts the ticket\'s own events, not mentions from commits or other issues', () => {
  const ev = [{ event: 'labeled' }, { event: 'referenced' }, { event: 'cross-referenced' }, { event: 'mentioned' }, { event: 'subscribed' }, { event: 'commented' }];
  assert.equal(lib.ownEvents?.(ev).length, 2);
  assert.match(runnerSrc(), /issueEvents: ownEvents\(issueEvents\(s\.n\)\)\.length/);
});

// 1 Dec: a run stopped during its Wisdom check, before any code. `/agent retry` on the ticket resumed
// it into checkAndPush, which stopped with "The agent made no new commits." With no commits since the
// base, a retry starts the run again from the beginning, on the same branch and worktree.
test('an /agent retry on the ticket with no commits since the base starts the run again', () => {
  const base = 'b'.repeat(40), s = { base };
  assert.equal(lib.retryRestarts?.(s, base), true);
  assert.equal(lib.retryRestarts?.(s, 'c'.repeat(40)), false, 'commits since the base: resume from where it stopped');
  assert.equal(lib.retryRestarts?.({ ...s, head: 'c'.repeat(40) }, base), false, 'pushed before');
  assert.equal(lib.retryRestarts?.({}, base), false, 'no base recorded');
});
test('a restart goes through the same steps as a pickup: the intake check as notes, then the work agent', () => {
  const src = runnerSrc();
  const resume = src.slice(src.indexOf('// a run that stopped before its first push'), src.indexOf("checkAndPush(n, s, 'owner retry on the ticket')"));
  assert.match(resume, /retryRestarts\(s, head\(s\)\)/);
  assert.match(resume, /startWork\(n, s\)/);
  const start = src.match(/function startWork\(n, s\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(start, /s\.proofs = \[\]/, 'nothing kept from an earlier start');
  assert.match(start, /putAgentFile\(s, 'wisdom\.md', /); assert.match(start, /agent\(n, s, 'work'/);
  const pickup = src.slice(src.indexOf('const ready = openTickets('));
  assert.ok(pickup.indexOf('startWork(n, s)') > 0 && pickup.indexOf('startWork(n, s)') < pickup.indexOf("checkAndPush(n, s, 'first push')"), 'a pickup uses it too');
});

// A Qodo finding the factory can't reproduce (its repro passed on this branch) no longer stops the run.
// It's listed on the PR as disputed, and stays open in Qodo, so qodo-gate stays red until I decide.
const dsp = (o) => ({ id: 'q1', kind: 'pr', head: 'h1', severity: 'High', title: 'A race in join', ...o });
test('a disputed finding is listed for the owner to confirm or dismiss in Qodo, once each, for the head asked about', () => {
  const lines = lib.disputedLines?.([dsp(), dsp({ id: 'l1', kind: 'local' }), dsp({ id: 'q2', title: 'Old one', head: 'h0' })], 'h1') ?? [];
  assert.deepEqual(lines, ['- Disputed by the factory (its repro passed on this branch): High · A race in join — please confirm or dismiss in Qodo']);
  assert.equal(lib.disputedLines?.([dsp(), dsp({ id: 'q2', title: 'Old one', head: 'h0' })]).length, 2, 'every head when none is given');
});
test('a review whose only open High or Medium findings were disputed on this head carries on, with them still named', () => {
  const g = { state: 'fix', blocking: [{ id: 'q1', title: 'A race in join' }], lows: [] };
  const c = lib.carryDisputed?.(g, [dsp()], 'h1');
  assert.equal(c?.state, 'done'); assert.deepEqual(c?.blocking, []); assert.deepEqual(c?.disputed?.map((f) => f.id), ['q1']);
  assert.equal(lib.carryDisputed?.({ ...g, blocking: [...g.blocking, { id: 'q9' }] }, [dsp()], 'h1')?.state, 'fix', 'one not disputed still blocks');
  assert.equal(lib.carryDisputed?.(g, [dsp()], 'h2')?.state, 'fix', 'disputed on another head');
  assert.equal(lib.carryDisputed?.(g, [dsp({ kind: 'local' })], 'h1')?.state, 'fix', 'a local review id is not the PR finding');
  assert.equal(lib.carryDisputed?.({ state: 'done', blocking: [], lows: [] }, [], 'h1')?.state, 'done');
});
test('qodo-gate stays red while a disputed finding is open in Qodo, even while the blind review runs', () => {
  const disputed = [{ id: 'q1', title: 'A race in join' }];
  for (const g of [{ state: 'done', blocking: [], lows: [], disputed }, { state: 'wait', why: 'the blind review is running', disputed }]) {
    const st = lib.gateStatus(g);
    assert.equal(st.state, 'failure'); assert.match(st.description, /disputed/);
  }
  assert.equal(lib.gateStatus({ state: 'done', blocking: [], lows: [] }).state, 'success');
});
test('the done summary says the gate stays red when findings were disputed', () => {
  assert.match(lib.qodoMet?.('abc1234', { state: 'done', disputed: [{}] }) ?? '', /stays red on abc1234/);
  assert.match(lib.qodoMet?.('abc1234', { state: 'done' }) ?? '', /^Quality gate met on abc1234: no open High or Medium findings from Qodo/);
});
test('the runner no longer stops on a finding it could not reproduce: it carries on and lists it on the PR and in the summary', () => {
  const src = runnerSrc();
  assert.doesNotMatch(src, /throw new Stop\(`No repro failed on this branch/);
  assert.match(src, /g = carryDisputed\(g, s\.disputed, s\.head\);\n\s*if \(g\.state !== 'done'\) gate\(n, s, prHead, g\);/);
  const stopFn = src.match(/function stop\(n, s, label, why\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(stopFn, /disputedLines\(\(s\.disputed/);
  const cp = src.match(/function checkAndPush\([\s\S]*?\n\}/)?.[0] || '';
  assert.match(cp, /const localProof = [^\n]*disputedLines\(/);
  assert.match(src, /blind review is running`, disputed: g\.disputed \}/);
});

// Things a run finds that aren't its ticket's become tickets of their own ("found-by: factory"), so
// nothing is lost: findings the scope check defers, a red npm test that's red on main too, and the
// agent's proposed rule or skill changes and "not in this ticket" notes.
const fc = (o) => ({ title: 'A race in join', file: 'web/net.js', what: 'w', why: 'y', ...o });
test('a found thing has a short fingerprint of its file and title, the same however it is spaced or cased', () => {
  const p = lib.foundPrint?.('web/net.js', 'A race in join');
  assert.match(p ?? '', /^[0-9a-f]{12}$/);
  assert.equal(lib.foundPrint?.(' web/net.js ', 'a  race in JOIN.'), p);
  assert.notEqual(lib.foundPrint?.('web/peers.js', 'A race in join'), p);
  assert.notEqual(lib.foundPrint?.('web/net.js', 'Another race'), p);
});
test('a found ticket says what was found, the evidence, where and why it is not fixed there, behind a hidden fingerprint', () => {
  const c = fc({ ticket: 169, pr: 230, commit: 'abcdef1234567', qodoId: 'q-77', evidence: 'FAIL x', why: 'it fails on main too.' });
  const b = lib.foundBody?.(c) ?? '';
  assert.ok(b.startsWith(`<!-- found:${lib.foundPrint?.('web/net.js', 'A race in join')} from:#169 -->`), b.split('\n')[0]);
  for (const x of ['**What:** w', '```\nFAIL x\n```', 'ticket #169', 'PR #230', 'commit abcdef1', 'Qodo finding `q-77`', '`web/net.js`', "**Why it isn't fixed in #169:** it fails on main too."]) assert.ok(b.includes(x), x);
  assert.notEqual(lib.foundBody?.(c, 'owner').split('\n')[1], b.split('\n')[1], 'a comment on the owner ticket says so');
  assert.match(lib.foundBody?.(fc({ ticket: 1, evidence: 'has ``` in it' })) ?? '', /~~~~\nhas ``` in it\n~~~~/, 'a fence the evidence cannot close');
});
test('the found plan: the owner ticket gets a comment, a known fingerprint gets a comment, the rest are new, each once', () => {
  const known = lib.foundPrint?.('web/net.js', 'Known one');
  const open = [{ number: 24, body: 'a ticket' }, { number: 40, body: `<!-- found:${known} from:#100 -->\nold` }];
  const p = lib.foundPlan?.({ candidates: [fc({ owner: '#24' }), fc({ title: 'Known one' }), fc({ title: 'New one' }), fc({ title: 'new  ONE' }), fc({ title: 'Closed owner', owner: '#99' })], open, from: 169 }) ?? {};
  assert.deepEqual(p.comment?.map((x) => [x.number, x.how]), [[24, 'owner'], [40, 'again']]);
  assert.deepEqual(p.open?.map((c) => c.title), ['New one', 'Closed owner'], 'one per fingerprint; an owner ticket that is not open gets a new one');
  assert.deepEqual(p.rollup?.items, []);
});
test('the found plan says nothing twice: a fingerprint this ticket already noted on an issue is left alone', () => {
  const pr = lib.foundPrint?.('web/net.js', 'A race in join');
  const p = lib.foundPlan?.({ candidates: [fc({ owner: '#24' })], open: [{ number: 24, body: 'a ticket' }], from: 169, texts: () => ['a ticket', `<!-- found:${pr} from:#169 -->\nFound by the factory`] }) ?? {};
  assert.deepEqual(p.comment, []); assert.deepEqual(p.open, []);
});
test('the found plan opens at most 5 new tickets per run, counting this run\'s, and puts the rest in one roll-up', () => {
  const many = Array.from({ length: 7 }, (_, i) => fc({ title: `thing ${i}` }));
  const p = lib.foundPlan?.({ candidates: many, open: [], from: 169 }) ?? {};
  assert.equal(p.open?.length, 5); assert.deepEqual(p.rollup?.items.map((c) => c.title), ['thing 5', 'thing 6']); assert.equal(p.rollup?.number, null);
  const mine = (k, at) => ({ number: 300 + k, created_at: at, body: `<!-- found:${'a'.repeat(11)}${k} from:#169 -->\nx` });
  const open = [mine(1, '2026-12-01T10:00:00Z'), mine(2, '2026-12-01T10:00:00Z'), mine(3, '2026-11-30T10:00:00Z'), { number: 310, created_at: '2026-12-01T10:00:00Z', body: '<!-- found-rollup from:#169 -->\nmore' }];
  const q = lib.foundPlan?.({ candidates: many, open, from: 169, since: '2026-12-01T09:00:00Z' }) ?? {};
  assert.equal(q.open?.length, 3, 'two opened earlier in this run count; one from an earlier run does not');
  assert.equal(q.rollup?.number, 310, 'the open roll-up is added to'); assert.equal(q.rollup?.items.length, 4);
  const r = lib.foundRollup?.(p.rollup?.items ?? [], 169) ?? '';
  assert.ok(r.startsWith('<!-- found-rollup from:#169 -->')); assert.ok(r.includes(`<!-- found:${lib.foundPrint?.('web/net.js', 'thing 6')} from:#169 -->`), 'each item keeps its fingerprint');
});
test('the agent report\'s proposed rule or skill changes and "not in this ticket" notes are read as bullets under their heading', () => {
  const report = ['# #169 Join', '', '## Assumptions', '- the clock is performance.now()', '', '## Proposed rule or skill changes', '- Add to Rule 3: a wait that gives up says so in `web/peers.js`.', '  It would have caught #18.', '- None', '',
    '**Not in this ticket:**', '- [ ] `scripts/intake.mjs` reads only one page of labels.', 'A paragraph ends it.', '- not a note', '**Noticed** (outside the acceptance)', '* The demo banner overlaps the orbs on small screens'].join('\n');
  const notes = lib.reportNotes?.(report) ?? [];
  assert.deepEqual(notes.map((x) => [x.kind, x.file]), [['rule', 'web/peers.js'], ['noticed', 'scripts/intake.mjs'], ['noticed', '']]);
  assert.match(notes[0].text, /It would have caught #18\.$/, 'a continuation line joins its bullet');
  assert.equal(notes[0].title, 'Add to Rule 3: a wait that gives up says so in web/peers.js.');
  assert.equal(notes[1].title, 'scripts/intake.mjs reads only one page of labels.');
  assert.ok(notes.every((x) => x.title.length <= 80));
  assert.deepEqual(lib.reportNotes?.('## Assumptions\n- x\n'), []);
});
test('the runner raises found things from all three sources, through write(), labelled found-by: factory only, never triage or ready-for-agent (Qodo on #228)', () => {
  const src = runnerSrc();
  const raise = src.match(/function raiseFound\(n, s, candidates\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(raise, /allPages\(\(page\) => ghJson\('api', `repos\/\$\{REPO\}\/issues\?state=open&per_page=100&page=\$\{page\}`\)\)/, 'every page of open issues');
  assert.match(raise, /x\.user\.login === OWNER/, 'only my own issues are searched for fingerprints');
  assert.match(raise, /write\([^\n]*gh\('issue', 'create', [^\n]*'--label', L\.found\)/);
  assert.doesNotMatch(raise, /L\.ready/);
  assert.match(raise, /foundPlan\(/); assert.match(raise, /comment\(/);
  assert.match(src, /found: 'found-by: factory'/); assert.match(src, /\[L\.found\]: \[/, 'the label is created with the others');
  const scope = src.match(/function scopeCheck\([\s\S]*?\n\}/)?.[0] || '';
  assert.match(scope, /raiseFound\(n, s, plan\.defer\.map\(/); assert.match(scope, /raisedLine\(/);
  const cp = src.match(/function checkAndPush\([\s\S]*?\n\}/)?.[0] || '';
  const pre = cp.slice(cp.indexOf("if (verdict === 'pre-existing') {"));
  assert.ok(pre.indexOf('raiseFound(') > 0 && pre.indexOf('raiseFound(') < pre.indexOf('break;'), 'a red main is raised');
  const notes = cp.indexOf('raiseFound(n, s, reportNotes(');
  assert.ok(notes > 0 && notes < cp.indexOf("write(`push "), 'report notes are raised before the push');
  assert.match(cp, /const proof = [^\n]*raisedLine\(notes\)/);
});
test('a run working a found-by ticket that meets the same thing again leaves it alone: it is that ticket\'s own subject', () => {
  const pr = lib.foundPrint('web/net.js', 'A race in join');
  const p = lib.foundPlan({ candidates: [fc()], open: [{ number: 301, body: `<!-- found:${pr} from:#169 -->\nx` }], from: 301 });
  assert.deepEqual([p.open.length, p.comment.length, p.rollup.items.length], [0, 0, 0]);
});

// my review of the found-by and disputed changes (1 Dec)
test('a run with disputed findings does not say the PR is ready to merge: it asks for my call', () => {
  assert.match(lib.readyLine?.(12, { disputed: [{}, {}] }) ?? '', /PR #12 needs your call on 2 disputed findings/);
  assert.doesNotMatch(lib.readyLine?.(12, { disputed: [{}] }) ?? 'ready for you to review and merge', /ready for you to review and merge/);
  assert.equal(lib.readyLine?.(12, {}), 'PR #12 is ready for you to review and merge.');
  assert.doesNotMatch(runnerSrc(), /PR #\$\{s\.pr\} is ready for you to review and merge/);   // both done stops use readyLine
});
test('raising a found-by ticket never stops a run: a GitHub error is logged and the run carries on', () => {
  const src = runnerSrc(), i = src.indexOf('function raiseFound('), body = src.slice(i, src.indexOf('\n}\n', i));
  assert.match(body, /try \{/);
  assert.match(body, /catch \(e\) \{[^}]*event\(n, `found-by: factory: couldn't raise/);
});

// Qodo on #228
test('#228: a local-review dispute is shown as checked again by the PR review, never as keeping the gate red', () => {
  const [l] = lib.disputedLines?.([dsp({ kind: 'local', title: 'Only local' })]) ?? [];
  assert.match(l ?? '', /Only local/); assert.match(l ?? '', /Qodo's PR review checks it again/); assert.doesNotMatch(l ?? '', /confirm or dismiss/);
  const stopFn = runnerSrc().match(/function stop\(n, s, label, why\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(stopFn, /disputedLines\(\(s\.disputed \|\| \[\]\)\.filter\(\(d\) => d\.kind === 'pr'\), s\.head\)/);   // the "keeps qodo-gate red" list is the PR review's only
});
test('#228: after I dismiss the disputed findings, the done message says how to post the gate again', () => {
  assert.match(lib.readyLine?.(12, { disputed: [{}] }) ?? '', /node scripts\/qodo-gate\.mjs 12 --post/);
});
test('#228: a found-by ticket is never labelled triage by the runner: I add triage myself before intake builds it', () => {
  const src = runnerSrc(), i = src.indexOf('function raiseFound('), body = src.slice(i, src.indexOf('\n}\n', i));
  assert.doesNotMatch(body, /'--label', 'triage'/);
  assert.match(lib.foundBody?.({ ticket: 3, title: 't', what: 'w', evidence: 'e', why: 'y' }) ?? '', /Label it `triage`/);
});
test('#228: the skill asks for proposed rule or skill changes under their own heading, which the runner reads', () => {
  const skill = readFileSync(new URL('../.claude/skills/work-ticket/SKILL.md', import.meta.url), 'utf8');
  assert.match(skill, /under a \*\*Proposed rule or skill changes\*\* heading/);
  assert.equal(lib.reportNotes('**Proposed rule or skill changes**\n- Add a rule for X\n')[0]?.kind, 'rule');
});
test('#228 round 2: a proposed rule or skill change is found under any heading, Assumptions included', () => {
  const n = lib.reportNotes('## Assumptions\n- Toasts show for 3 s\n- Proposed rule change: AGENTS.md should say X\n- **Proposed skill change:** step 4 should say Y\n') ?? [];
  assert.deepEqual(n.map((x) => x.kind), ['rule', 'rule']);
  assert.match(n[0].text, /AGENTS\.md should say X/);
});
test('#228 round 2: a mixed local review keeps its disputes, and the push lists every one from this push\'s range', () => {
  const src = runnerSrc();
  assert.doesNotMatch(src, /local\.disputed = lplan\.fix\.length \? \[\] :/);
  assert.match(src, /kind: 'local', head: head\(s\), since: s\.head \|\| s\.base/);
  assert.match(src, /const localDisputed = \(s\.disputed \|\| \[\]\)\.filter\(\(d\) => d\.kind === 'local' && d\.since === \(s\.head \|\| s\.base\)\)/);
});

// intake's retry limit (1 Dec; from the parked #229, with Qodo's two findings on it fixed)
test('intake retries a ticket whose check could not finish at most twice per version of it, title included', () => {
  const c = {}, v = lib.ticketVersion?.({ title: 'A', body: 'b' });
  assert.equal(lib.intakeRetry?.(c, 7, v), true);    // 1st retry
  assert.equal(lib.intakeRetry?.(c, 7, v), true);    // 2nd
  assert.equal(lib.intakeRetry?.(c, 7, v), false);   // then it waits for me
  assert.notEqual(lib.ticketVersion?.({ title: 'A fixed', body: 'b' }), v, 'a title edit is a new version');
  assert.notEqual(lib.ticketVersion?.({ title: 'A', body: 'b2' }), v, 'so is a body edit');
  assert.equal(lib.intakeRetry?.(c, 8, v), true);
});
test('intake skips a ticket that has used its retries and tells me so on the ticket, once', () => {
  const src = readFileSync(new URL('../scripts/intake.mjs', import.meta.url), 'utf8');
  assert.match(src, /intake-retries\.json/);
  assert.match(src, /\(retries\[`\$\{x\.number\}:\$\{ticketVersion\(x\)\}`\] \|\| 0\) <= INTAKE_RETRIES/);
  const rl = src.slice(src.indexOf('const retryLater = '), src.indexOf('\n};\n', src.indexOf('const retryLater = ')));
  assert.match(rl, /tell\(t, k\)/);
  const tell = src.slice(src.indexOf('const tell = '), src.indexOf('\n};\n', src.indexOf('const tell = ')));
  assert.match(tell, /gh\('issue', 'comment'/); assert.match(tell, /skipped until its title or text changes/);
});
// Qodo on #231
test('#231: a skip comment that wasn\'t posted is posted on a later pass, without running the check again', () => {
  const src = readFileSync(new URL('../scripts/intake.mjs', import.meta.url), 'utf8');
  const rl = src.slice(src.indexOf('const retryLater = '), src.indexOf('\n};\n', src.indexOf('const retryLater = ')));
  assert.match(rl, /retries\[`\$\{k\}:untold`\] = why; saveRetries\(\); tell\(t, k\)/);   // owed first, then told
  const tell = src.slice(src.indexOf('const tell = '), src.indexOf('\n};\n', src.indexOf('const tell = ')));
  assert.match(tell, /delete retries\[`\$\{k\}:untold`\]; saveRetries\(\)/);
  assert.match(tell, /catch \(e\) \{/);
  assert.match(src, /if \(retries\[`\$\{k\}:untold`\]\) tell\(t, k\);/);   // owed comments, before any check
  assert.doesNotMatch(rl, /retries\[k\] = INTAKE_RETRIES/, 'a failed comment never re-runs the check');
});
test('#231: the retry counts are written whole or not at all (a temp file, then a rename)', () => {
  const src = readFileSync(new URL('../scripts/intake.mjs', import.meta.url), 'utf8');
  assert.match(src, /const saveRetries = \(\) => \{ if \(DRY\) return; writeFileSync\(`\$\{RETRIES\}\.tmp`, JSON\.stringify\(retries\)\); renameSync\(`\$\{RETRIES\}\.tmp`, RETRIES\); \}/);
});
// One check before any code: intake's (1 Dec). The build lane's own Wisdom check caused 2 of #169's 4 stops
// and re-ran whenever main had moved since intake; a ticket intake hasn't passed goes back to intake instead.
test('the build lane runs no Wisdom check of its own: intake is the one check before any code', () => {
  const src = runnerSrc();
  assert.doesNotMatch(src, /function wisdomCheck\(/);
  assert.doesNotMatch(src, /agent\(n, s, 'wisdom'/);
  for (const f of ['skipBuildWisdom', 'buildWisdomPlan', 'designStopPlan']) assert.equal(lib[f], undefined, `${f} is gone`);
});
test('a ready ticket that intake has not passed, or that changed since, goes back to intake before any worktree', () => {
  const src = runnerSrc(), pickup = src.slice(src.indexOf('const ready = openTickets('));
  const i = pickup.indexOf('if (!passedIntake(issueComments(n), n, OWNER, t.body))');
  assert.ok(i > 0 && i < pickup.indexOf('worktree'), 'checked before the worktree');
  assert.match(pickup.slice(i, i + 400), /setLabels\(n, \[L\.triage\], \[L\.ready\]\)/);
});
// Qodo on #232
test('#232: a run only starts work from an intake check of the ticket as it is now', () => {
  const start = runnerSrc().match(/function startWork\(n, s\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(start, /if \(!passedIntake\(ic, n, OWNER, issue\(n\)\.body\)\) throw new Stop\(/);
  assert.ok(start.indexOf('passedIntake(') < start.indexOf("putAgentFile(s, 'wisdom.md'"), 'checked before its notes are used');
});
test('#232: the triage label the runner hands tickets back with is created if it is missing', () => {
  assert.match(runnerSrc(), /\[L\.triage\]: \['0E8A16', 'Intake lane: check this ticket before any code'\]/);
});

// #268 (Qodo's whole-project review): a PR scope check that leaves nothing to fix used to read Qodo again at
// once and, if Qodo still showed a dismissed finding open, check and dismiss it again, with no wait or limit.
const sf = (id, title = `finding ${id}`) => ({ id, title, action_level: 'remediation_recommended', attribution_status: 'pending' });
const swp = (o) => lib.scopeWaitPlan?.({ head: 'a'.repeat(40), limit: 3, waitSec: 60, ...o }) ?? {};
test('#268: the same findings still open after a scope check left nothing to fix are waited on, not checked again', () => {
  const left = { head: 'a'.repeat(40), ids: ['f1', 'f2'], tries: 0 };
  assert.deepEqual(swp({ left, open: [sf('f1')] }), { action: 'wait', tries: 1 });
  assert.deepEqual(swp({ left: { ...left, tries: 1 }, open: [sf('f1'), sf('f2')] }), { action: 'wait', tries: 2 });
});
test('#268: a new head, a new finding or no earlier scope check gets a scope check as before', () => {
  const left = { head: 'a'.repeat(40), ids: ['f1'], tries: 2 };
  assert.equal(swp({ left: null, open: [sf('f1')] }).action, 'scope');
  assert.equal(swp({ left: { ...left, head: 'b'.repeat(40) }, open: [sf('f1')] }).action, 'scope');
  assert.equal(swp({ left, open: [sf('f1'), sf('f9')] }).action, 'scope');
});
test('#268: after the named number of tries it stops, and says why', () => {
  const p = swp({ left: { head: 'a'.repeat(40), ids: ['f1'], tries: 2 }, open: [sf('f1', 'Late keys drop prints')] });
  assert.equal(p.action, 'stop');
  assert.match(p.why || '', /Qodo still shows 1 High or Medium finding open on aaaaaaa/);
  assert.match(p.why || '', /3 reads, 60 s apart/);
  assert.match(p.why || '', /Late keys drop prints/);
  assert.match(p.why || '', /\/agent retry/);
});
test('#268: the runner waits a named time before reading again and limits the tries with a named constant', () => {
  const src = runnerSrc();
  assert.match(src, /scopeWaitSec: \d+,/); assert.match(src, /scopeTries: \d+,/);
  assert.match(src, /scopeWaitPlan\(\{ left: s\.scopeLeft, head: s\.head, open: g\.blocking, limit: LIMITS\.scopeTries, waitSec: LIMITS\.scopeWaitSec \}\)/);
  const none = src.slice(src.indexOf('if (!plan.fix.length) {'), src.indexOf('g = { ...g, blocking: g.blocking.filter((f) => plan.fix.includes(f.id)) };'));
  assert.match(none, /s\.scopeLeft = \{ head: s\.head, ids: g\.blocking\.map\(\(f\) => f\.id\), tries: 0 \}/);
  assert.match(none, /sleep\(LIMITS\.scopeWaitSec \* 1000\); continue;/);
  assert.doesNotMatch(none, /publish\(n, s\); continue;/, 'no read again at once');
});

// #268 (Qodo's whole-project review): acceptLocalOnly accepts an incomplete review in one documented case
// only: Qodo's own notice for the head commit is exactly LOCAL_ONLY_REASON. These pin that, near misses included.
const real = (head, notice = LINE, marker = head) => `<h3>Code Review by Qodo</h3> findings\n<img alt="Grey Divider">\n<!-- qodo-daily-tip:end -->\n\n\n${notice}\n<!-- https://github.com/jtbinith/qodo-hack-2026/commit/${marker} -->\n\n<a href="https://www.qodo.ai"><img alt="Qodo Logo"></a>\n`;
const lo = (o = {}) => { const r = incomplete(fx('pr-87')), h = HEAD(r); return acc({ read: r, head: h, review: { reviewed: h, at: Date.parse('2099-01-01'), body: real(h) }, ciOk: true, ...o(r, h) }); };
test("#268: acceptLocalOnly's documented case is LOCAL_ONLY_REASON, and Qodo's real layout of it is accepted", () => {
  assert.equal(lib.LOCAL_ONLY_REASON, 'Qodo could not verify all local findings on this PR.');
  const a = lo(() => ({}));
  assert.equal(a.ok, true); assert.equal(a.g?.state, 'done');
});
test('#268: a near miss of the reason is never accepted', () => {
  for (const notice of ['qodo could not verify all local findings on this PR.', 'Qodo could not verify all local findings on this PR', 'Qodo could not verify all local findings on this PR. 3 files were skipped.',
    '⚠️ Qodo could not verify all local findings on this PR.', 'Qodo could not verify all findings on this PR.', `${LINE}\n${LINE}`, ''])
    assert.equal(lo((r, h) => ({ review: { reviewed: h, at: Date.parse('2099-01-01'), body: real(h, notice) } })).ok, false, JSON.stringify(notice));
});
test('#268: anything else in the notice section, even behind an HTML comment, keeps it incomplete', () => {
  const notice = `${LINE}\n<!-- qodo-notice -->\nQodo could not complete the security review on this PR.`;
  assert.equal(lo((r, h) => ({ review: { reviewed: h, at: Date.parse('2099-01-01'), body: real(h, notice) } })).ok, false);
});
test("#268: the notice must sit on the head's own commit marker, whatever the caller says the comment reviewed", () => {
  assert.equal(lo((r, h) => ({ review: { reviewed: h, at: Date.parse('2099-01-01'), body: real(h, LINE, 'e'.repeat(40)) } })).ok, false);
});
test('#268: with no full head commit to check, nothing is accepted, even when the read and the comment agree', () => {
  for (const head of [undefined, '', 'abc1234', 'E'.repeat(40)]) {
    const r = incomplete(fx('pr-87')), read = { ...r, review_session: { ...r.review_session, commit_sha: head } };
    assert.equal(acc({ read, head, review: { reviewed: head, at: Date.parse('2099-01-01'), body: real(head) }, ciOk: true }).ok, false, String(head));
  }
});
test('#268: CI counts only as a real true, and a pending CI is a wait', () => {
  for (const ciOk of ['true', 1, 'success', null, undefined]) assert.equal(lo(() => ({ ciOk })).ok, false, String(ciOk));
  assert.equal(lo(() => ({ ciOk: 'pending' })).wait, true);
});
