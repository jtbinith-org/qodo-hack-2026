import { createHash } from 'node:crypto';
// Pure helpers for scripts/agent-watch.mjs: no GitHub, git or files, so they can be unit tested
// (tests/runner-lib.test.mjs).

// The names of the tests a diff adds: test('…') in unit files, and the message of check(…, '…') in
// the two-browser test. A check() call can wrap across lines and its condition can hold strings,
// regular expressions and comments, so the message is its last argument, found by reading the call
// to its closing bracket. Each hunk is read on its own, so a call can't be closed by an unrelated
// edit. Template literals count up to their first ${…}.
export function testNames(diff) {
  const names = new Set();
  for (const text of hunks(diff)) {
    for (const m of text.matchAll(/\btest\(\s*(['"`])((?:(?!\1)[^\n])+?)\1/g)) names.add(m[2]);
    for (const m of text.matchAll(/(?<![\w.$])check\(/g)) {
      const last = lastArgument(text, m.index + m[0].length);
      const q = last && /^(['"`])/.exec(last);
      if (q) names.add(last.slice(1).split(q[1])[0]);
    }
  }
  return [...names].map((x) => x.split('${')[0].split('\\')[0].trim()).filter((x) => x.length >= 8);
}
// the added lines of each hunk, joined (a hunk starts at "@@" or a new file)
function hunks(diff) {
  const out = []; let cur = [];
  for (const l of diff.split('\n')) {
    if (l.startsWith('@@') || l.startsWith('diff --git')) { if (cur.length) out.push(cur.join('\n')); cur = []; }
    else if (l.startsWith('+') && !l.startsWith('+++')) cur.push(l.slice(1));
  }
  if (cur.length) out.push(cur.join('\n'));
  return out;
}
// the text of the last top-level argument of a call whose arguments start at `from`. Skips strings,
// comments and regular-expression literals, so a bracket or comma inside them doesn't count.
function lastArgument(text, from) {
  let depth = 1, start = from, prev = '(';
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === "'" || c === '"' || c === '`') { i = skipString(text, i); prev = c; continue; }
    if (c === '/' && text[i + 1] === '/') { i = text.indexOf('\n', i); if (i < 0) return null; continue; }
    if (c === '/' && text[i + 1] === '*') { i = text.indexOf('*/', i + 2) + 1; if (i <= 0) return null; continue; }
    if (c === '/' && /[(,=:[!&|?{};]/.test(prev)) { i = skipRegex(text, i); prev = '/'; continue; }
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) { if (--depth === 0) return stripComments(text.slice(start, i)).trim(); }
    else if (c === ',' && depth === 1) start = i + 1;
    if (!/\s/.test(c)) prev = c;
  }
  return null;
}
function skipString(text, i) {
  const q = text[i];
  for (i++; i < text.length; i++) { if (text[i] === '\\') i++; else if (text[i] === q) return i; }
  return text.length;
}
function skipRegex(text, i) {
  let inClass = false;
  for (i++; i < text.length && text[i] !== '\n'; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '[') inClass = true;
    else if (text[i] === ']') inClass = false;
    else if (text[i] === '/' && !inClass) return i;
  }
  return i;
}
const stripComments = (t) => t.replace(/^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)\s*/g, '');

// Failures of the named tests that are assertions, not crashes: a unit test's ✖ block must hold an
// AssertionError. A two-browser FAIL line comes from check(), which is an assertion by construction.
export function assertionFailures(out, names) {
  const lines = out.split('\n'), hits = [];
  lines.forEach((l, i) => {
    if (!names.some((nm) => l.includes(nm))) return;
    if (/^FAIL /.test(l)) return hits.push(l);
    if (!/^\s*✖ /.test(l)) return;
    const end = lines.findIndex((x, j) => j > i && /^\s*(✖|✔|ℹ) /.test(x));
    if (lines.slice(i + 1, end < 0 ? i + 20 : end).some((x) => /AssertionError/.test(x))) hits.push(l.trim());
  });
  return [...new Set(hits)];
}

// Qodo's titles come HTML-escaped (isn&#x27;t)
// A number that isn't a code point becomes U+FFFD instead of throwing (Qodo on #213)
const codePoint = (n) => (Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '\ufffd');
export const decodeEntities = (t) => t.replace(/&#x([0-9a-f]+);/gi, (_, h) => codePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => codePoint(Number(d))).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// An owner's /agent comment: `/agent retry` re-runs the runner's checks with no agent run.
// Anything else is an instruction for the agent.
export const parseAsk = (body) => (/^\/agent\s+retry\s*$/i.test(body.trim()) ? { retry: true } : { retry: false, text: body.trim().replace(/^\/agent\s+/i, '') });

// /agent retry: re-check and push when the branch has commits Qodo hasn't seen, otherwise wait for its review again
export const retryPlan = (head, pushed) => (head !== pushed ? 'push' : 'wait');

// After an owner-comment round: check and push what the agent committed. If it committed nothing,
// that's its verdict on the request ("already done", "not safe"), so the run stops and asks the
// owner, even if a retry came with it: waiting here could mark the run done with the request undone.
export const afterOwnerRound = ({ committed }) => (committed ? 'check' : 'stop');

// Files in .agent/ that describe the last run and must go before the next one: a stop file left by
// an earlier agent run would otherwise stop the next round at once. test-output.txt is written just
// before a fix-tests run, so it's only cleared when the owner reopens a run.
export const staleFiles = (when) => (when === 'reopen' ? ['stop.md', 'test-output.txt'] : ['stop.md']);

// What to publish, read from the PR itself rather than from a count, so a run saved by an older
// runner or a post interrupted halfway is never repeated. Every proof goes in the description; each
// one after the first (which the PR opened with) is also posted as a comment. A proof is found by
// its first line, which names its commit range.
// `show` is how the runner shows text on GitHub (publicText), so a proof is looked for as it was posted.
export function publishPlan(proofs, prBody, commentBodies, show = (t) => t) {
  const head = (p) => show(p).split('\n')[0];
  return {
    updateBody: proofs.some((p) => !(prBody || '').includes(head(p))),
    comment: proofs.slice(1).filter((p) => !commentBodies.some((b) => b.startsWith(head(p)))),
  };
}

// Reads a paged GitHub list to the end (pages of 100), so nothing past the first page is missed.
export function allPages(fetchPage) {
  const all = [];
  for (let page = 1; ; page++) { const p = fetchPage(page); all.push(...p); if (p.length < 100) return all; }
}

// /agent retry only re-runs the runner's checks (no agent), so it has its own limit and doesn't
// use up the rounds for instructions.
export const roundKind = (ask) => (ask.retry ? 'retry' : 'instruction');

// How a batch of /agent comments is spent. The batch is always marked read (consume), even when a
// limit is reached, or the same comment would reopen and stop the run on every tick. Limits count
// rounds of work: one batch is one round, so retries queued together cost one retry.
export function askPlan({ asked, commentRounds, retryRounds, limits }) {
  const kind = asked.some((a) => roundKind(a) === 'instruction') ? 'instruction' : 'retry';
  const r = { consume: true, kind, commentRounds, retryRounds };
  if (kind === 'instruction' && commentRounds >= limits.commentRounds) return { ...r, stop: `The /agent instruction limit (${limits.commentRounds}) is used up.` };
  if (kind === 'retry' && retryRounds >= limits.retryRounds) return { ...r, stop: `The /agent retry limit (${limits.retryRounds}) is used up.` };
  return kind === 'instruction' ? { ...r, commentRounds: commentRounds + 1 } : { ...r, retryRounds: retryRounds + 1 };
}

// Does an /agent instruction round count against the limit? Not when its agent run didn't finish and
// changed nothing, for example a sign-in that had expired (#96 on Day 10): the owner gets it back.
export const roundCounts = ({ finished, committed }) => finished || committed;

// Rule 7: the GitHub list reads in the runner's source that stop at one page. A REST list (comments,
// events, blocked_by, /issues, /pulls) must be the callback of allPages((page) => …), not just have a
// page number in its URL. gh's own list commands stop at 30, so they need an explicit --limit.
// Returns "line N: code" for each.
export function unpagedReads(src) {
  const bad = [];
  src.split('\n').forEach((line, i) => {
    const at = `line ${i + 1}: ${line.trim().slice(0, 100)}`;
    if (/\bgh(Json)?\('(issue|pr|label|project)',\s*'(list|item-list)'/.test(line) && !/'--limit'/.test(line)) bad.push(at);
    for (const m of line.matchAll(/ghJson\('api',\s*`repos\/\$\{REPO\}\/([^`]*)`/g)) {
      const path = m[1].split('?')[0];
      const isList = /\/(comments|events|blocked_by)$/.test(path) || /^(issues|pulls)$/.test(path);
      const paged = /allPages\(\(page\)\s*=>\s*$/.test(line.slice(0, m.index)) && /page=\$\{page\}/.test(m[1]);
      if (isList && !paged) bad.push(at);
    }
  });
  return [...new Set(bad)];
}

// The quality gate (work-ticket skill, "Quality gate"), decided from Qodo's stored review
// (`qodo read pr-review-session findings`), read fresh each time rather than from a saved note.
// Qodo's action levels are its severity labels, as its PR comments show them (#87, #89).
export const SEVERITY = { action_required: 'High', remediation_recommended: 'Medium', informational: 'Low' };
const OPEN = new Set(['pending', 'partial_implementation', 'not_implemented', 'focus_areas_edited']);
const CLOSED = new Set(['implemented', 'full_implementation', 'dismissed', 'detected_after_merge', 'outdated']);
export const severityOf = (f) => SEVERITY[f.action_level] || 'unknown';
// state: 'wait' (no finished review of this head yet), 'incomplete' (Qodo's review of the head was
// skipped, partial or read only in part: never counts as done), 'fix' (an open High, Medium or
// unreadable finding), or 'done' (only Lows open, and they are listed for the owner).
// A finding with a label or status the gate can't read blocks: it is never treated as Low.
export function gateVerdict(read, head, { prHead } = {}) {
  if (prHead && prHead !== head) return { state: 'moved', why: `the PR's head is ${prHead.slice(0, 7)}, not ${head.slice(0, 7)}, the commit the runner pushed and Qodo reviewed` };
  if (read?.readError) return { state: 'wait', why: `Qodo's review couldn't be read (${read.readError})` };
  const r = read?.review_session;
  if (!r || r.commit_sha !== head || r.status === 'started') return { state: 'wait', why: `Qodo hasn't finished a review of ${head.slice(0, 7)} yet` };
  // an incomplete review still names the High or Medium findings already open, so a red gives its real reason (#202)
  if (r.status !== 'completed') return { state: 'incomplete', why: `Qodo's review of ${head.slice(0, 7)} was ${r.status}`, also: `Qodo's review of ${head.slice(0, 7)} was also ${r.status}`, ...openOf(read) };
  if (r.review_complete !== true) return { state: 'incomplete', why: `Qodo's review of ${head.slice(0, 7)} is not complete`, also: `Qodo's review of ${head.slice(0, 7)} is also not complete`, ...openOf(read) };
  if (read.qar_operation_result_truncated) return { state: 'incomplete', why: "Qodo's findings were only read in part" };
  if (!Array.isArray(read.findings) || (Number.isInteger(read.finding_count) && read.finding_count !== read.findings.length))
    return { state: 'incomplete', why: `Qodo's read claims ${read.finding_count ?? '?'} findings but returned ${Array.isArray(read.findings) ? read.findings.length : 'none'}` };
  const { blocking, lows } = openOf(read);
  return blocking.length ? { state: 'fix', blocking, lows } : { state: 'done', blocking, lows };
}
// The open findings in a read: High, Medium or unreadable ones block, Lows are flagged.
// A read with no findings list has none to name. An entry that isn't an object is unreadable, so it
// blocks: it is never dropped (Qodo on #213).
const UNREADABLE = '(unreadable finding)';
function openOf(read) {
  const all = Array.isArray(read?.findings) ? read.findings.map((f) => (f && typeof f === 'object' ? f : { title: UNREADABLE })) : [];
  const open = all.filter((f) => !CLOSED.has(f.attribution_status));
  const unreadable = (f) => !OPEN.has(f.attribution_status) || severityOf(f) === 'unknown';
  const blocking = open.filter((f) => unreadable(f) || severityOf(f) !== 'Low'), lows = open.filter((f) => !blocking.includes(f));
  return { blocking, lows };
}

// The gate's verdict as a commit status on the PR head (context `qodo-gate`). The "protect main" ruleset
// requires it, so only a met gate lets a PR merge. No finished review yet is pending: it blocks the
// merge without being a verdict. GitHub cuts a status description at 140 characters.
// It's public, so it goes through publicText like every comment (Qodo on #104: a failed read's error
// can hold the home path).
// what blocks: real High or Medium findings, and any the gate couldn't read, named apart (Qodo on #104)
// a blind review's finding has its own severity, not Qodo's labels: it's a real High or Medium (blind review on #107)
const oddLabel = (f) => !f.severity && (!OPEN.has(f.attribution_status) || severityOf(f) === 'unknown');
const blockingWhy = (bs) => {
  const odd = bs.filter(oddLabel).length, real = bs.length - odd;
  return [real || !odd ? `${real} High or Medium open` : '', odd ? `${odd} with a label the gate can't read` : ''].filter(Boolean).join(', ');
};
export function gateStatus(g, who) {
  const n = (k) => `${k} Low${k === 1 ? '' : 's'} flagged`;
  // a finding the factory disputed is still open in Qodo: red until the owner confirms or dismisses it
  const [state, description] = g.disputed?.length ? ['failure', `NOT DONE: ${g.disputed.length} High or Medium open, disputed by the factory: confirm or dismiss in Qodo`]
    : g.state === 'done' ? ['success', `Quality gate met${g.via ? ` by ${g.via}` : ''}: no open High or Medium, ${n(g.lows.length)}`]
    : g.state === 'fix' ? ['failure', `NOT DONE: ${blockingWhy(g.blocking)}, ${n(g.lows.length)}`]
    : g.state === 'wait' ? ['pending', `Waiting: ${g.why}`]
    : g.state === 'incomplete' && g.blocking?.length && g.also ? ['failure', `NOT DONE: ${blockingWhy(g.blocking)}; ${g.also}`]
    : ['failure', `NOT DONE: ${g.why}`];
  const shown = who ? publicText(description, who) : description;
  return { state, description: shown.length > 140 ? shown.slice(0, 139) + '…' : shown };
}
// What `node scripts/qodo-gate.mjs <PR>` prints: the verdict, then the titles of the open High or
// Medium findings, which don't fit in the 140-character status (#202), and apart from them any the
// gate can't read (Qodo on #213). A title is printed without control or direction characters, so it
// can't add lines or terminal codes to the verdict (Qodo on #213).
const printable = (t) => decodeEntities(typeof t === 'string' && t ? t : '(no title)')
  .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/ {2,}/g, ' ').trim();
export function gateLine({ pr, head, status, g, accepted }) {
  const bs = !accepted && Array.isArray(g?.blocking) ? g.blocking : [];
  const list = (label, fs) => (fs.length ? `\n${label}: ${fs.map((f) => printable(f.title)).join('; ')}` : '');
  const named = list('Open High or Medium', bs.filter((f) => !oddLabel(f))) + list("Open with a label the gate can't read", bs.filter(oddLabel));
  return `PR #${pr} at ${head.slice(0, 7)}: ${status.state}. ${status.description}${accepted ? ' (Qodo marked the review incomplete only because of the local findings; accepted)' : ''}${named}`;
}
// The key of the last status the runner posted: post again only when it changes, a wait included, so
// a re-review of the same commit turns an old green back to pending (Qodo on #104), without a post every poll.
export function statusChange(last, sha, { state, description }) {
  const key = `${sha}|${state}|${description}`;
  return key === last ? null : key;
}

// Codebase Wisdom's check of a ticket, before any code is written (.agent/wisdom.json from a read-only
// investigator run). Its word isn't enough: a claim counts as held or wrong only if its quote is really
// in the cited file within 3 lines of the cited line (`lines(file)` returns the file's lines, or null).
// A claim proven wrong stops the run. One it couldn't prove goes on to the agent as an assumption.
// moved: the statement holds, only its line number is out of date (the quote proves it at the new line)
const VERDICTS = new Set(['holds', 'moved', 'wrong']);
const inRepo = (f) => typeof f === 'string' && f !== '' && !f.startsWith('/') && !f.split(/[\\/]/).includes('..');
export function wisdomVerdict(result, lines) {
  const claims = result && typeof result === 'object' && Array.isArray(result.claims) ? result.claims.filter((c) => c && typeof c === 'object') : [];
  if (!claims.length) return { state: 'invalid', why: 'the Wisdom check returned no claims, so it checked nothing', held: [], wrong: [], unverified: [] };
  const out = { held: [], moved: [], wrong: [], minor: [], unverified: [] };
  for (const c of claims) {
    const quote = typeof c.quote === 'string' ? c.quote.trim() : '', line = Number(c.line);
    const text = inRepo(c.file) && Number.isInteger(line) && line > 0 && quote.length >= 8 ? lines(c.file) : null;
    const proven = !!text && text.slice(Math.max(0, line - 4), line + 3).some((l) => l.includes(quote));
    // a wrong statement stops only if it matters: the checker says material: false when being wrong
    // changes nothing about what gets built ("six callers", there are 5: #169, 1 Dec); unsaid counts as material
    if (proven && VERDICTS.has(c.verdict)) { if (c.verdict === 'wrong') (c.material === false ? out.minor : out.wrong).push(c); else { out.held.push(c); if (c.verdict === 'moved') out.moved.push(c); } }
    else out.unverified.push({ ...c, why: !VERDICTS.has(c.verdict) ? 'not checked' : 'its quote isn\'t at the cited line' });
  }
  return { state: out.wrong.length ? 'stop' : 'proceed', ...out };
}

// Qodo's local review of the unpushed commits (`qodo review --base <pushed> --json`), in the shape of a
// PR read, so the one gate decides both. Complete only when Qodo says both its finding state and its
// coverage are complete; a run that failed keeps its error (gateVerdict never takes that as clean).
// A run that exited non-zero is a failed read, whatever it printed (Qodo on #107). Qodo's own finding
// count and truncation flag go through, so a partial list is never taken as the whole (Qodo on #107).
export function localRead(out, head, { status } = {}) {
  if (status !== 0) return { readError: `qodo review exit ${status ?? 'unknown'}` };
  if (!out || typeof out !== 'object') return { readError: 'no output from qodo review' };
  if (out.readError) return out;
  const complete = out.finding_state?.complete === true && out.meta?.coverage?.complete === true;
  return { review_session: { commit_sha: head, status: 'completed', review_complete: complete }, findings: out.findings,
    finding_count: Number.isInteger(out.finding_count) ? out.finding_count : Array.isArray(out.findings) ? out.findings.length : undefined,
    qar_operation_result_truncated: out.qar_operation_result_truncated };
}

// The blind review, after Qodo's gate is met: a reviewer that sees the ticket and the code, not Qodo's
// review or the agent's report, writes .agent/blind/findings.json. A High or Medium (or a severity it
// didn't give) blocks only when its repro, a .test.mjs file in .agent/blind/, fails on an assertion
// when the runner runs it. Everything else goes to the owner, like a Low.
const BLIND_REPRO = /^\.agent\/blind\/[\w.-]+\.test\.mjs$/;
const blindFindings = (j) => (j && typeof j === 'object' && Array.isArray(j.findings) ? j.findings.filter((f) => f && typeof f === 'object') : null);
const safeRepro = (f) => typeof f.repro === 'string' && BLIND_REPRO.test(f.repro) && !f.repro.includes('..');
export const blindRepros = (j) => [...new Set((blindFindings(j) || []).filter(safeRepro).map((f) => f.repro))];
export function blindVerdict(j, runs) {
  const fs = blindFindings(j);
  if (!fs) return { state: 'invalid', why: 'the blind review wrote no findings file', blocking: [], flagged: [] };
  const red = (r) => !!r && !r.ok && /AssertionError|ERR_ASSERTION/.test(r.out || '') && !/SyntaxError|ERR_MODULE_NOT_FOUND|Cannot find module/.test(r.out || '');
  const out = { blocking: [], flagged: [] };
  for (const f of fs) {
    // a failing repro is the evidence, whatever the label: real bugs were rated Low twice (Day 9, #95)
    if (safeRepro(f) && red(runs[f.repro])) out.blocking.push(f);
    else out.flagged.push({ ...f, why: f.why, unproven: f.severity !== 'Low' });
  }
  return { state: out.blocking.length ? 'fix' : 'done', ...out };
}

// May `qodo-gate` be posted green on a head? Not while the runner's blind review of that head is
// pending or failed (its own `blind-review` status, newest first as GitHub lists them): a manual
// --post can't skip it (Qodo on #107). A head with no blind review (a PR made by hand) is up to Qodo.
export function mayPostSuccess(statuses) {
  const blind = (statuses || []).find((x) => x && x.context === 'blind-review');
  return !blind || blind.state === 'success';
}

// A failed `npm test` is run once more on the same commit before the agent is told the branch broke
// it. If the second run passes, the first was flaky: the run goes on and the PR says so, with the
// lines that failed (Day 10: the first-transfer timeout, #100, stopped a run and failed CI 3 times).
// A run with no failing line (killed by the timeout, say) is shown by its last lines (Qodo on #113).
const failLines = (r) => (r.fails.length ? r.fails.slice(0, 5) : (r.out || '').trim().split('\n').slice(-5));
export function testRetry(first, second) {
  if (first.ok) return { ok: true, flaky: false };
  if (second?.ok) return { ok: true, flaky: true, note: `\`npm test\` failed once, then passed on an identical re-run of the same commit (flaky, see #100):\n${failLines(first).join('\n')}` };
  const last = second ?? first;
  return { ok: false, flaky: false, fails: last.fails.length ? last.fails : first.fails, out: last.out || first.out };
}
// An incomplete Qodo review of the head: ask Qodo to review again once per head, wait for a new
// review run, and stop only if that one is incomplete too (Day 10: 9 of 31 runs were incomplete).
export function reaskPlan({ head, runId, asked }) {
  if (!asked || asked.head !== head) return 'reask';
  return runId === asked.run ? 'wait' : 'stop';
}
// An owner's `/agent retry` on the ticket after a stop before the first push (no PR yet): the
// runner checks the stopped branch again from where it stopped, under the same retry limit (#111).
// Only a retry written after this run stopped counts: an old one from an earlier run of the same
// ticket never resumes a new run (blind review on #113). It waits while another PR is open, as new
// tickets do (Qodo on #113).
export function resumePlan(s, asks, limits, { openPr = null } = {}) {
  // a stop for the owner's design answer is answered in the ticket and relabelled, not resumed (Qodo on #123)
  if (!s || s.pr || s.phase !== 'help' || !s.branch || !s.dir || !s.stoppedAt || s.designStop) return null;
  if (!asks.some((a) => a.retry && a.at > s.stoppedAt)) return null;
  if (openPr) return 'wait';
  return (s.retryRounds || 0) >= limits.retryRounds ? 'limit' : 'resume';
}
// A resumed run with no commits since its base stopped before any code (in its Wisdom check, say): it
// starts again from the beginning, as a pickup does, rather than checking a branch with nothing on it (1 Dec)
export const retryRestarts = (s, headSha) => !!s?.base && !s.head && headSha === s.base;

// An incomplete Qodo review of the head is accepted as complete only when Qodo's own stated reason,
// in its review comment for this head, is exactly that it couldn't verify the local findings (every
// factory PR with Gate 3's local findings got this on Day 10, 8 of 8 runs), the review run finished,
// nothing High or Medium is open on the head, and CI's required check passed. Anything else stays
// incomplete. Returns the verdict to use instead ({ ok, g }).
export const LOCAL_ONLY_REASON = 'Qodo could not verify all local findings on this PR.';
const TIP_END = 'qodo-daily-tip:end -->';
export function acceptLocalOnly({ read, head, review, ciOk }) {
  // only a full commit can be matched: with no head, an empty read and comment would agree (#268)
  if (typeof head !== 'string' || !/^[0-9a-f]{40}$/.test(head)) return { ok: false, why: 'no head commit to check' };
  const r = read?.review_session;
  if (!r || r.commit_sha !== head || r.status !== 'completed' || r.review_complete !== false) return { ok: false, why: 'not an incomplete finished review of the head' };
  if (!review || review.reviewed !== head) return { ok: false, why: "Qodo's review comment isn't for this head" };
  // the comment must be newer than this review run, so an older run's text can't stand in (Qodo on #117);
  // a run with no start time can't be dated, so it's never accepted (blind review on #117)
  if (!r.started_at || !(review.at >= Date.parse(r.started_at))) return { ok: false, why: "Qodo's review comment isn't newer than this review run" };
  // Qodo's notice section (after its daily tip, up to the head's own commit marker) must hold exactly
  // the local-findings line and nothing else: any other notice, however phrased, anything behind an
  // HTML comment, or a different layout keeps the review incomplete (blind review on #117, #268)
  const body = String(review.body || ''), tip = body.lastIndexOf(TIP_END);
  const after = tip < 0 ? '' : body.slice(tip + TIP_END.length), open = after.indexOf('<!--');
  const marker = /^<!--\s*https:\/\/github\.com\/\S+?\/commit\/([0-9a-f]{40})\s*-->/.exec(open < 0 ? '' : after.slice(open))?.[1];
  const notice = tip < 0 || marker !== head ? null : decodeEntities(after.slice(0, open).replace(/<[^>]+>/g, '\n'))
    .split('\n').map((l) => l.trim()).filter(Boolean);
  if (tip >= 0 && marker !== head) return { ok: false, why: "Qodo's notice section doesn't end at this head's commit marker" };
  if (!notice || notice.length !== 1 || notice[0] !== LOCAL_ONLY_REASON) return { ok: false, why: notice?.length ? `Qodo's notice says: ${notice.join(' ')}` : "Qodo didn't say the local findings were the reason" };
  if (ciOk === 'pending') return { ok: false, wait: true, why: "CI's npm test is still running on the head" };   // wait for it (Qodo on #117)
  if (ciOk !== true) return { ok: false, why: "CI's npm test hasn't passed on the head" };
  const g = gateVerdict({ ...read, review_session: { ...r, review_complete: true } }, head);
  if (g.state !== 'done') return { ok: false, why: g.why || `${g.blocking?.length ?? 0} High or Medium open` };
  return { ok: true, g };
}

// Which valid findings a fix round takes on (Day 10, #21: fixing every valid finding didn't converge).
// The scope run writes a repro per finding to .agent/scope/ and says whether it is one of the ticket's
// acceptance cases. The runner runs each repro on the branch and on main:
//   fails here, passes on main (or can't load there) -> this branch introduced it: fix
//   fails here and on main, an acceptance case       -> the ticket asks for it: fix
//   fails here and on main, not an acceptance case   -> pre-existing: defer to its owner ticket
//   doesn't fail here                                -> not reproduced: open for the owner
// A finding with no scope entry or an unsafe repro is fixed, as before.
const SCOPE_REPRO = /^\.agent\/(scope|blind)\/[\w.-]+\.test\.mjs$/;   // blind findings keep their own repro (blind review on #122)
const assertionRed = (r) => !!r && !r.ok && /AssertionError|ERR_ASSERTION/.test(r.out || '') && !/SyntaxError|ERR_MODULE_NOT_FOUND|Cannot find module/.test(r.out || '');
export const scopeRepros = (j) => [...new Set(((j && Array.isArray(j.entries)) ? j.entries : []).map((e) => e?.repro).filter((r) => typeof r === 'string' && SCOPE_REPRO.test(r) && !r.includes('..')))];
export function scopePlan(ids, j, onBranch, onMain) {
  const entries = new Map(((j && Array.isArray(j.entries)) ? j.entries : []).filter((e) => e && typeof e.id === 'string').map((e) => [e.id, e]));
  const out = { fix: [], defer: [], unproven: [] };
  for (const id of ids) {
    const e = entries.get(id);
    if (!e || typeof e.repro !== 'string' || !SCOPE_REPRO.test(e.repro) || e.repro.includes('..')) { out.fix.push(id); continue; }
    if (!assertionRed(onBranch[e.repro])) { out.unproven.push(id); continue; }
    const introduced = !assertionRed(onMain[e.repro]);
    if (introduced || e.acceptance === true) { out.fix.push(id); continue; }
    out.defer.push({ id, owner: typeof e.owner === 'string' && /^#\d+$/.test(e.owner) ? e.owner : null, why: String(e.why || '').slice(0, 400), repro: e.repro });
  }
  return out;
}

// After a PR scope check that left nothing to fix (each finding deferred and dismissed in Qodo, or
// disputed), Qodo can take a while to show a dismissal. While the open High or Medium findings are the
// ones that check already handled on this head, the runner waits and reads again rather than checking
// and dismissing them again, and stops after `limit` reads (#268). `left`: { head, ids, tries }, noted
// when the scope check left nothing to fix. A new head or a new finding gets a scope check as before.
export function scopeWaitPlan({ left, head, open, limit, waitSec }) {
  const fs = Array.isArray(open) ? open : [];
  if (!left || left.head !== head || !Array.isArray(left.ids) || !fs.length || !fs.every((f) => left.ids.includes(f?.id))) return { action: 'scope' };
  const tries = (Number(left.tries) || 0) + 1;
  if (tries < limit) return { action: 'wait', tries };
  return { action: 'stop', tries, why: `Qodo still shows ${fs.length} High or Medium finding${fs.length === 1 ? '' : 's'} open on ${String(head).slice(0, 7)} that the factory's scope check deferred (dismissed in Qodo) or disputed, after ${tries} reads, ${waitSec} s apart: ${fs.map((f) => decodeEntities(String(f.title || f.id))).join('; ')}. Check each in Qodo (dismiss it, or confirm it so it's fixed), then \`/agent retry\`.` };
}

// A High or Medium whose repro passed on this branch is disputed, not a stop: the run carries on and the
// PR lists it, while Qodo keeps it open, so qodo-gate stays red until the owner confirms or dismisses it.
// Items: { id, kind: 'local'|'pr', head, severity, title }.
export function disputedLines(list, head) {
  const seen = new Set();
  return (list || []).filter((d) => (!head || d.head === head) && !seen.has(d.title) && seen.add(d.title))
    .map((d) => d.kind === 'local'
      ? `- Disputed by the factory in the local review (its repro passed on this branch): ${d.severity ? `${d.severity} · ` : ''}${d.title}. Qodo's PR review checks it again.`
      : `- Disputed by the factory (its repro passed on this branch): ${d.severity ? `${d.severity} · ` : ''}${d.title} — please confirm or dismiss in Qodo`);
}
// A PR review whose only open High or Medium findings were all disputed on this head goes on to the blind
// review as if met, with them still named, so the gate posts them red (gateStatus)
export function carryDisputed(g, disputed, head) {
  if (g?.state !== 'fix' || !g.blocking?.length) return g;
  const ids = new Set((disputed || []).filter((d) => d.kind === 'pr' && d.head === head).map((d) => d.id));
  return g.blocking.every((f) => ids.has(f.id)) ? { ...g, state: 'done', blocking: [], disputed: g.blocking } : g;
}
// how a finished run's summary starts: met, or red only for the disputed findings
// the end of a done message: disputed findings need my call in Qodo before the PR can merge
export const readyLine = (pr, g) => (g?.disputed?.length
  ? `PR #${pr} needs your call on ${g.disputed.length} disputed finding${g.disputed.length === 1 ? '' : 's'}: confirm or dismiss each in Qodo, then post the gate again with \`node scripts/qodo-gate.mjs ${pr} --post\`.`
  : `PR #${pr} is ready for you to review and merge.`);
export const qodoMet = (sha, g) => (g?.disputed?.length
  ? `Qodo's gate stays red on ${sha}: its only open High or Medium findings are the ${g.disputed.length} the factory disputed (listed below)`
  : `Quality gate met on ${sha}: no open High or Medium findings from Qodo`);

// Gate 6 converges (Day 10: 1 of 6 PRs reached green, each new blind round found one more edge case in
// code an earlier round had already reviewed). After the first round, a reproduced finding whose repro
// also fails on the head the last blind round reviewed goes to a ticket; only one the fix commits
// introduced blocks. `onPrev` maps each repro to its run on that head; null means no earlier round. A
// repro that didn't run there (or failed on anything but an assertion) can't prove it's old: it blocks.
export function convergePlan(blocking, onPrev) {
  const out = { block: [], defer: [] };
  for (const f of blocking || []) (onPrev && assertionRed(onPrev[f.repro]) ? out.defer : out.block).push(f);
  return out;
}

// The findings the scope run judged NOT an acceptance case, reading the last entry for each id as
// scopePlan does (Qodo on #131).
export function notAcceptanceIds(j) {
  const last = new Map(((j && Array.isArray(j.entries)) ? j.entries : []).filter((e) => e && typeof e.id === 'string').map((e) => [e.id, e]));
  return [...last.values()].filter((e) => e.acceptance === false).map((e) => e.id);
}

// After the scope check: a finding in already-reviewed code goes to a ticket only if the scope run
// judged it NOT one of the ticket's acceptance cases. An acceptance case, or one with no judgment (no
// scope entry), still blocks (Qodo on #131). Items carry `id`.
export function convergeAfterScope(items, olderIds, notAcceptanceIds) {
  const older = new Set(olderIds || []), notAcc = new Set(notAcceptanceIds || []);
  return { defer: (items || []).filter((f) => older.has(f.id) && notAcc.has(f.id)) };
}

// The head a later blind round reviews from: the head the last round reviewed, unless that is still the
// head (a retry with no new commit), when the whole diff is reviewed again (Qodo on #131).
export function blindSince(blindHead, head) { return blindHead && blindHead !== head ? blindHead : null; }

// A deferred blind finding's repro for its ticket: the test and every helper it imports from
// .agent/blind/, whole, so the ticket's acceptance can be run as given (Qodo on #131). `files` maps
// names in .agent/blind/ to their text.
export function reproBundle(files, repro, limit = 40000) {
  const start = String(repro).split('/').pop(), seen = [], queue = [start];
  while (queue.length) {
    const f = queue.shift(); if (seen.includes(f) || !(f in (files || {}))) continue; seen.push(f);
    for (const m of String(files[f]).matchAll(/(?:from\s+|import\s*\(\s*)['"]\.\/([^'"]+)['"]/g)) queue.push(m[1]);
  }
  let out = seen.map((f) => `\`.agent/blind/${f}\`\n\n\`\`\`js\n${files[f]}\n\`\`\``).join('\n\n');
  if (out.length > limit) out = `${out.slice(0, limit)}\n\n(cut at ${limit} characters: the whole files are in the run's .agent/blind/)`;
  return out;
}

// Did Qodo dismiss this finding? Only a per-finding "dismissed" (or already dismissed) that was
// reconciled counts: a conflict, not_found or an unreadable reply means it's still open (Qodo on #120).
export function dismissedOk(out, id) {
  try { const r = JSON.parse(String(out).split('\n  trace')[0]).results?.[id]; return !!r && /^(already_)?dismissed$/.test(r.status) && r.reconciled !== false; } catch { return false; }
}

// Wisdom's open questions: the ones it marks as deciding the design (an answer that changes what has
// to be built, such as what happens on a race or a failure the acceptance doesn't settle) stop the run
// before any code, for the owner to answer in the ticket (Day 10, #21: late presence). Plain strings
// (the older format) and questions without text never stop it.
export function designQuestions(result) {
  const qs = result && Array.isArray(result.questions) ? result.questions : [];
  const blocking = qs.filter((q) => q && typeof q === 'object' && q.decides_design === true && typeof q.question === 'string' && q.question.trim());
  return { blocking, other: qs.filter((q) => !blocking.includes(q)) };
}

// A GitHub error worth one more try: a 5xx from GitHub or a dropped connection (Day 10: an HTTP 504
// and an "error connecting to api.github.com" each stopped a run). A 4xx is a real answer.
// A command that hit its own timeout isn't retried: it would hold the runner for minutes (Qodo on #123).
export const transientGh = (msg) => /HTTP 5\d\d|error connecting to|ECONNRESET|EAI_AGAIN|TLS handshake timeout|connection reset/i.test(String(msg || '')) && !/ETIMEDOUT/.test(String(msg || ''));
// Only reads are retried: a write whose reply was lost may have happened, so it's never repeated
// (Qodo on #123). `gh api` is a read unless it sets a method or sends fields (which makes it a POST).
export function ghIsRead(args) {
  const [cmd, sub] = args;
  // joined forms count too (--method=POST, -XPOST, -fk=v, --field=k=v): blind review on #123
  if (cmd === 'api') {
    const method = args.flatMap((a, i) => (a === '-X' || a === '--method') ? [args[i + 1] || ''] : /^(-X|--method=)(.+)$/.test(a) ? [a.replace(/^(-X|--method=)/, '')] : []);
    return method.every((m) => m.toUpperCase() === 'GET') && !args.some((a) => /^(-f|-F|--field|--raw-field|--input)(=|$)|^-[fF].+/.test(a));
  }
  return ['issue', 'pr', 'project', 'label', 'run'].includes(cmd) && ['list', 'view', 'checks', 'field-list', 'item-list', 'status'].includes(sub);
}

// Qodo's type for each finding (Bug, Rule violation, Requirement gap...), by title. The stored review
// doesn't carry it; Qodo's PR comment shows it after each numbered title.
export function findingTypes(commentBody) {
  const text = decodeEntities((commentBody || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
  const out = {};
  for (const m of text.matchAll(/\d+\.\s+(.+?)\s+(?:🐞|📘|📎|📜|🔗) (Bug|Rule violation|Requirement gap|Skill insight|Cross-repo conflict)\b/gu)) out[m[1].trim()] = m[2];
  return out;
}
const where = (f) => (f.location?.file_path ? ` (${f.location.file_path}${f.location.start_line ? `:${f.location.start_line}` : ''})` : '');
const firstSentence = (t) => ((t || '').replace(/\s+/g, ' ').trim().split(/(?<=\.)\s/)[0] || '').slice(0, 240);
const named = (f, types) => { const t = decodeEntities(f.title); return `${severityOf(f)} · ${types[t] ? `${types[t]} · ` : ''}${t}${where(f)}`; };
// The Lows the gate flags for the owner: each with its type, place and what Qodo says it is (its
// first sentence), so the owner can decide without opening Qodo. Empty when there are none.
export function lowsReport(g, types = {}) {
  if (!g.lows.length) return '';
  return '\n\n**Low findings for you** (not fixed, by the quality gate):\n' +
    g.lows.map((f) => `- ${named(f, types)}: ${decodeEntities(firstSentence(f.description))}`).join('\n');
}
// The gate's part of the agent's review file: each finding to fix in full (place and Qodo's whole
// description), even when Qodo's rendered comment hasn't caught up yet, and the Lows to flag.
export function gateSection(g, types = {}) {
  const full = (f) => `### ${named(f, types)}\n${decodeEntities(f.description || '(no description in Qodo\'s review)')}`;
  return `## Quality gate\nFix these if valid (High or Medium, or a label the gate couldn't read):\n\n${g.blocking.map(full).join('\n\n') || 'none'}\n\n` +
    `Don't fix these Lows. List each in your report for jtbinith:\n${g.lows.map((f) => `- ${named(f, types)}: ${decodeEntities(firstSentence(f.description))}`).join('\n') || 'none'}\n\n`;
}
// The first line of the runner's comment on the ticket. A stopped run says NOT DONE first.
export const stopTitle = (label) => (label === 'agent-done' ? '**Factory run finished.**' : '**NOT DONE.** The factory run stopped and needs you.');

// Text the runner posts on GitHub (comments, PR title and body) with this machine's home path
// shown as ~, and any other part of it (the username, a domain folder) hidden. A crash message or
// a log path put the full path into two public comments (#41, #61). Case matters, and only whole
// words are hidden, so ordinary words are left alone.
export function publicText(text, { home, user }) {
  if (!text || !home) return text;
  let out = text.split(home).join('~');
  const parts = [...new Set([...home.split('/').filter((p) => p && p !== 'home'), user].filter((p) => p && p.length >= 3))];
  for (const p of parts) out = out.replace(new RegExp(`(?<![\\w.-])${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'g'), '<redacted>');
  return out;
}

// The agent's Claude settings: only env and model from the user's settings, plus whatever sign-in
// keys the machine's local config names, and a read ban on private folders (the local config can
// add more). No permissions, plugins, hooks or MCP from the user's settings.
const DENY_DIRS = ['.ssh', '.config', '.aws', '.claude', '.kiro', '.local', '.gnupg', 'Documents', 'Pictures'];
// Keys the local config can never bring in: they control what the agent may do, not how it signs in
const CONTROL = new Set(['permissions', 'hooks', 'enabledPlugins', 'mcpServers', 'enableAllProjectMcpServers', 'enabledMcpjsonServers', 'disableAllHooks', 'statusLine', 'apiKeyHelper', 'additionalDirectories']);
const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x) : []);   // a malformed list counts as empty
export function agentSettings(user, local) {
  const l = local && typeof local === 'object' ? local : {};
  const keys = ['env', 'model', ...strings(l.settingsKeys).filter((k) => !CONTROL.has(k))];
  const keep = Object.fromEntries(keys.filter((k) => user && k in user).map((k) => [k, user[k]]));
  keep.permissions = { deny: [...DENY_DIRS, ...strings(l.denyDirs)].map((d) => `Read(~/${d}/**)`) };
  return keep;
}
// The agent's environment: the runner's own (PATH with the sandbox wrappers first, HOME, ...), plus
// the extra names the local config lists. A listed name can never replace one the runner sets.
export function agentEnv(base, local, processEnv) {
  const extra = strings(local && typeof local === 'object' ? local.passEnv : null).filter((k) => !(k in base));
  return { ...base, ...Object.fromEntries(extra.map((k) => [k, (processEnv || {})[k] || ''])) };
}
// Is this machine set up to run the agent? Checked before any agent work, so a missing setup stops
// the run at once rather than after the agent starts. The reason names no paths (it goes on GitHub).
export function machineReady({ localConfig, claude, image = true }) {
  const missing = [!localConfig && 'missing local config', !claude && 'claude not on PATH', !image && 'no browser image'].filter(Boolean);
  return missing.length ? { ok: false, why: `This machine isn't set up: ${missing.join(', ')}.` } : { ok: true };
}

// Each unticked box shows once in a PR description (#151). Every pushed head's device-check proof
// keeps its own "Not checked" boxes, so an earlier head's boxes become plain text (its table stays
// as history), and a box that's also further down (the latest proof) becomes text where it repeats.
// A box belongs to a device check when the last bold line above it is that check's header.
export function oneBoxEach(body) {
  const DEVICE = '**Device check (group-device-check)';
  const BOX = /^(\s*[-*]\s*)\[ \]\s*(.*)$/;
  const lines = body.split('\n');
  const owner = []; let current = -1;
  lines.forEach((l, i) => { if (l.startsWith('**')) current = l.startsWith(DEVICE) ? i : -1; owner[i] = current; });
  const latest = lines.reduce((last, l, i) => (l.startsWith(DEVICE) ? i : last), -1);
  const key = (t) => t.replace(/^Not checked:\s*/i, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const seen = new Set();
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = lines[i].match(BOX);
    if (!m) continue;
    const k = key(m[2]);
    if ((owner[i] !== -1 && owner[i] !== latest) || seen.has(k)) lines[i] = `${m[1]}${m[2]}`;
    else seen.add(k);
  }
  return lines.join('\n');
}

// The commit a scope check's proof names (#206). A local review checks the unpushed branch head, so
// that's the one to name, and before the first push s.head doesn't exist yet. A PR or blind review
// checks the pushed head. Never throws: a missing commit reads "unknown".
export function scopeProofCommit(kind, s, localHead) {
  const sha = kind === 'local' ? localHead : s?.head;
  return typeof sha === 'string' && sha ? sha.slice(0, 7) : 'unknown';
}

// Only agent work counts (factory v3, #217): branches under agent/ and PRs opened from them. My own
// branches and PRs neither block a new ticket nor change the footprint, so I can work alongside a run.
const AGENT_BRANCH = /^agent\//;
export const agentPrs = (prs) => (prs || []).filter((p) => AGENT_BRANCH.test(p.headRefName || ''));
// `git ls-remote --heads` output -> the sorted names of agent branches only
export const agentBranchNames = (out) => String(out || '').split('\n').map((l) => (l.split('\t')[1] || '').replace(/^refs\/heads\//, ''))
  .filter((b) => AGENT_BRANCH.test(b)).sort().join();
// the newest agent PR's number (0 if none): a PR of mine can push old ones out of a list, but it
// can't change the newest agent PR, while an agent opening one does
export const newestAgentPr = (prs) => Math.max(0, ...agentPrs(prs).map((p) => p.number));

// Is a red `npm test` this branch's, or was main already red the same way (factory v3, #217)?
// #61, #96 and #71 stopped on steps already failing on main. Each failure is matched with its suite
// (unit, or the direct or relay browser run, from the runner's `#suite` markers) and, for a unit test,
// its assertion. Durations, line numbers and wait lengths are dropped. Only failures that main has too
// excuse the branch: a different failure on main never does (Qodo on #221).
export const failSignature = (l) => String(l).replace(/\s*\(\d+(\.\d+)?ms\)/g, '').replace(/\.(m?js):\d+(:\d+)?/g, '.$1').replace(/after \d+ s/g, 'after N s').trim();
export function failSignatures(out) {
  const lines = String(out || '').split('\n'), sigs = new Set();
  let suite = 'unit';
  lines.forEach((l, i) => {
    const m = /^#suite (\w+)/.exec(l);
    if (m) suite = m[1];
    else if (/^FAIL /.test(l)) sigs.add(`${suite}: ${failSignature(l)}`);
    else if (/^✖ /.test(l) && !/^✖ failing tests/.test(l)) {
      const why = lines.slice(i + 1, i + 4).find((x) => /Error/.test(x)) || '';
      sigs.add(`${suite}: ${failSignature(l)} | ${failSignature(why)}`);
    }
  });
  if (!sigs.size) {   // a crash or a timeout with no failing line: its last line stands for it
    const last = lines.map((l) => l.trim()).filter((l) => l && !/^#suite /.test(l)).at(-1);
    if (last) sigs.add(`${suite}: crash: ${failSignature(last)}`);
  }
  return [...sigs];
}
export function redOnMain(branchOut, mainRuns) {
  const branch = failSignatures(branchOut);
  const onMain = new Set((mainRuns || []).filter((r) => !r.ok).flatMap((r) => failSignatures(r.out)));
  return branch.length && branch.every((x) => onMain.has(x)) ? 'pre-existing' : 'new';
}

// How to red-check one `test:` commit (factory v3, #217). The red check was the factory's biggest
// machine cost (3.9 h over 65 runs, 13–30 Nov): unit + direct + relay for every test: commit. A commit
// that changes only unit test files runs just those files. Anything else (the browser test, a helper,
// a fixture) gets the full check, because it can't be told which suite it affects.
export function redCommand(files) {
  const unit = (files || []).filter((f) => /^tests\/[^/]+\.test\.mjs$/.test(f));
  return unit.length && unit.length === files.length ? { both: false, args: ['node', '--test', '--test-timeout=60000', ...unit] } : { both: true };
}

// Qodo's PR review incomplete twice (4 stops, 13–30 Nov): a full Qodo review on this laptop of the
// PR's whole change stands in (#217). It counts only when it's complete and clean and CI passed. The
// High or Medium findings the incomplete PR review still has open keep blocking, with the local
// review's own (Qodo on #222). CI still running is a wait. Returns the verdict to use.
export function fallbackGate({ local, ciOk, pr }) {
  if (!local || local.state === 'incomplete' || local.state === 'wait') return { state: 'incomplete', why: `the full local review didn't complete either${local?.why ? ` (${local.why})` : ''}` };
  const seen = new Set(), blocking = [...(pr?.blocking || []), ...(local.blocking || [])].filter((f) => !seen.has(f.id) && seen.add(f.id));
  if (blocking.length) return { state: 'fix', blocking, lows: local.lows || [] };
  if (ciOk === 'pending') return { state: 'wait', why: 'CI is still running on the head' };
  if (ciOk !== true) return { state: 'incomplete', why: "CI hasn't passed on the head" };
  return { ...local, via: 'a full local review' };
}
// --post keeps it only while the PR review is still incomplete and names nothing open: a completed
// review, or one that names a High or Medium, posts its own verdict (Qodo on #222)
export const keepFallback = ({ g, statuses }) => g?.state === 'incomplete' && !(g.blocking || []).length && keepsFallback(statuses);
// qodo-gate.mjs --post can't re-run the runner's full local review, so it keeps a gate met that way
// rather than undoing it from the incomplete PR review (Qodo on #222)
export const keepsFallback = (statuses) => {
  const g = (statuses || []).find((x) => x && x.context === 'qodo-gate');   // newest first, as GitHub lists them
  return !!g && g.state === 'success' && /^Quality gate met by a full local review/.test(g.description || '');
};

// ---- the intake lane (factory v3, #217) ----
// A ticket is checked before any code: Codebase Wisdom against main, two independent rubric scorers
// (scales from SWE-bench Verified, rubric in docs/TESTING.md), the PRD, and the decisions I've already
// made. The worse scorer counts. Ready only when every line passes and nothing is open.
const SIZES = ['<15m', '15m-1h', '1-4h', '>4h'];
// a score that isn't a number 0–3 counts as the worst (Qodo on #225)
const score = (x) => (Number.isFinite(Number(x)) && x !== null && x !== '' ? Math.min(3, Math.max(0, Number(x))) : 3);
const worse = (a, b, k) => Math.max(score(a?.[k]), score(b?.[k]));
export function intakeVerdict({ a, b, wrong = [], open = [], prdConflicts = [] }) {
  const why = [];
  const clarity = worse(a, b, 'clarity'), acceptance = worse(a, b, 'acceptance');
  const size = SIZES[Math.max(SIZES.indexOf(a?.size), SIZES.indexOf(b?.size))] || '>4h';
  if (clarity > 1) why.push(`unclear (clarity ${clarity} of 3)`);
  if (acceptance > 1) why.push(`acceptance would reject reasonable solutions or can't be tested (${acceptance} of 3)`);
  if (!(a?.independent && b?.independent)) why.push('not independent: a blocker, a guarded file or another ticket first');
  if (wrong.length) why.push(`${wrong.length} statement${wrong.length > 1 ? 's' : ''} about the code ${wrong.length > 1 ? 'are' : 'is'} wrong`);
  if (why.length) return { state: 'not-ready', why, size };
  if (size === '>4h') return { state: 'split', why: ['too big for one PR (over 4 h)'], size };
  if (open.length || prdConflicts.length) return { state: 'needs-decision', why: [open.length && `${open.length} open question${open.length > 1 ? 's' : ''}`, prdConflicts.length && `${prdConflicts.length} PRD conflict${prdConflicts.length > 1 ? 's' : ''}`].filter(Boolean), size };
  return { state: 'ready', why: [], size };
}
// ICE: impact 1–3 x confidence 1–3 (ready 3, a decision away 2, else 1) x ease 1–3 (from the size)
export function iceScore({ impact, verdict, size }) {
  const confidence = verdict === 'ready' ? 3 : verdict === 'needs-decision' ? 2 : 1;
  const ease = { '<15m': 3, '15m-1h': 3, '1-4h': 2 }[size] || 1;
  return Math.max(1, Math.min(3, Number(impact) || 1)) * confidence * ease;
}
// What only I decide (1 Dec). Anything else the intake lane decides with its recommended answer, logs
// in the Decisions issue as the factory's, and I can change with /decide.
export const MUST_ASK = ['what users see', 'accessibility', 'security or privacy', "heap's security rules", 'data loss', 'hard to undo', 'money or quota', 'message format', 'prd conflict', 'scope or past decisions'];
export function splitQuestions(qs) {
  const ask = [], decide = [];
  for (const q of qs || []) (MUST_ASK.includes(String(q?.must_ask || '').toLowerCase()) ? ask : decide).push(q);
  return { ask, decide };
}
// The Decisions issue: open questions as tick boxes (tick = accept the recommended answer), then the log.
const tix = (t) => `(${t.map((x) => `#${x}`).join(', ')})`;
const oneLine = (s) => String(s ?? '').replace(/\s*\n\s*/g, ' ').trim();   // a multiline answer reads back (Qodo on #225)
export function renderDecisions({ open = [], answered = [] }) {
  return ['Questions the intake lane found, with a recommended answer each. **Tick a box** to accept it, or comment `/decide D-<n>: <your answer>`. An answer here is never asked for again: the intake lane reuses it, citing its number.', '',
    '## Open', ...(open.length ? open.map((d) => `- [ ] **D-${d.id}** ${tix(d.tickets)} ${oneLine(d.question)} → Recommended: ${oneLine(d.recommended)}`) : ['None.']), '',
    '## Decided', ...(answered.length ? answered.map((d) => `- **D-${d.id}** ${tix(d.tickets)} ${oneLine(d.question)} → **${oneLine(d.answer)}**${d.how === 'decided' ? ' (my answer)' : d.how === 'factory' ? ' (decided by the factory: /decide to change it)' : ''}`) : ['None yet.'])].join('\n');
}
export function readDecisions(body, comments = [], owner) {
  const open = [], answered = [];
  for (const l of String(body || '').split('\n')) {
    let m = /^- \[( |x|X)\] \*\*D-(\d+)\*\* \(([^)]*)\) (.*?) → Recommended: (.*)$/.exec(l);
    if (m) { const d = { id: +m[2], tickets: (m[3].match(/\d+/g) || []).map(Number), question: m[4] }; (m[1] === ' ' ? open.push({ ...d, recommended: m[5] }) : answered.push({ ...d, answer: m[5], how: 'accepted' })); continue; }
    m = /^- \*\*D-(\d+)\*\* \(([^)]*)\) (.*?) → \*\*(.*)\*\*( \(my answer\)| \(decided by the factory: \/decide to change it\))?$/.exec(l);
    if (m) answered.push({ id: +m[1], tickets: (m[2].match(/\d+/g) || []).map(Number), question: m[3], answer: m[4], how: m[5] === ' (my answer)' ? 'decided' : m[5] ? 'factory' : 'accepted' });
  }
  // my `/decide D-n: …` comments, oldest first, so the latest wins; nobody else's count
  for (const c of comments) {
    if (c.user !== owner) continue;
    const m = /^\/decide D-(\d+):\s*([\s\S]+)$/.exec(String(c.body || '').trim()); if (!m) continue;
    const id = +m[1], i = open.findIndex((d) => d.id === id), known = i >= 0 ? open.splice(i, 1)[0] : answered.find((d) => d.id === id);
    if (!known) continue;
    const rest = answered.filter((d) => d.id !== id);
    answered.length = 0; answered.push(...rest, { ...known, answer: oneLine(m[2]), how: 'decided' });
  }
  answered.sort((x, y) => x.id - y.id);
  return { open, answered };
}
const LABEL = { ready: 'ready for the agent', 'needs-decision': 'needs your decision', 'not-ready': 'needs a ticket fix', split: 'needs splitting' };
export function intakeComment({ n, body, main, verdict, a, b, ice, wrong = [], unverified = [], moved = [], open = [], decided = [], reused = [], prdConflicts = [], held = 0 }) {
  const row = (k, f = (x) => x) => `| ${k} | ${f(a?.[k])} | ${f(b?.[k])} |`;
  return [`<!-- intake:${n}${body !== undefined ? ` body:${bodyHash(body)}` : ''}${main ? ` main:${main}` : ''} -->`, `**Intake: ${LABEL[verdict.state]}** · priority ${ice} (ICE)${verdict.why.length ? ` · ${verdict.why.join('; ')}` : ''}`, '',
    '| Rubric | Scorer A | Scorer B |', '|---|---|---|', row('clarity', (x) => `${x} of 3`), row('acceptance', (x) => `${x} of 3`), row('size'), row('independent', (x) => (x ? 'yes' : 'no')), '',
    `**Codebase Wisdom on main:** ${held} statement${held === 1 ? '' : 's'} held${wrong.length ? `, ${wrong.length} wrong:` : '.'}`, ...wrong.map((w) => `- ${w.claim}${w.correction ? ` → ${w.correction}` : ''}`),
    ...(unverified.length ? ['', "**Couldn't verify** (assumptions for the agent to test and report):", ...unverified.map((c) => `- ${c.claim}${c.file ? ` (\`${c.file}${c.line ? `:${c.line}` : ''}\`)` : ''}${c.why ? `: ${c.why}` : ''}`)] : []),
    ...(moved.length ? ['', `**Small corrections** (line numbers out of date, or details that don't change what gets built; not a problem):`, ...moved.map((m) => `- ${m}`)] : []),
    ...(open.length ? ['', '**Questions for you** (answer in the Decisions issue):', ...open.map((d) => `- **D-${d.id}** ${d.question} → Recommended: ${d.recommended}`)] : []),
    ...(prdConflicts.length ? ['', '**PRD conflicts** (always yours to decide):', ...prdConflicts.map((p) => `- ${p.prd}: ${p.why}`)] : []),
    ...(decided.length ? ['', '**Decided by the factory** (not on the must-ask list; `/decide D-<n>: …` in the Decisions issue to change one):', ...decided.map((d) => `- **D-${d.id}** ${d.question} → ${d.answer}`)] : []),
    ...(reused.length ? ['', '**Already decided, reused:**', ...reused.map((d) => `- **D-${d.id}** ${d.question} → ${d.answer}`)] : [])].join('\n');
}

// Did this ticket's latest intake say ready (#217)? Then the build lane never stops it for a design
// question: the agent decides and lists it under Assumptions (#169, 1 Dec). Only my intake comments count
// (the intake lane posts as me); the latest one wins, since a re-check can change the verdict.
// The ticket as I wrote it, without the factory's Decisions section, hashed: an intake verdict counts
// only for the body it checked (Qodo on #225)
export const ownText = (body) => String(body || '').replace(/\n*### Decisions \(from the Decisions issue #\d+\)[\s\S]*?(?=\n### |$)/, '').trim();
// a ticket whose intake check couldn't finish (no result, nothing verified) is tried again on the next
// pass, at most INTAKE_RETRIES times per version of the ticket: its title and its own text (1 Dec)
export const INTAKE_RETRIES = 2;
export const ticketVersion = (t) => bodyHash(`${t.title || ''}\n\n${t.body || ''}`);
export function intakeRetry(counts, n, version) { const k = `${n}:${version}`; counts[k] = (counts[k] || 0) + 1; return counts[k] <= INTAKE_RETRIES; }
export const bodyHash = (body) => createHash('sha256').update(ownText(body)).digest('hex').slice(0, 12);
export function passedIntake(comments, n, owner, body) {
  const mine = (comments || []).filter((c) => c?.user?.login === owner && String(c.body || '').startsWith(`<!-- intake:${n}`));
  const last = String(mine.at(-1)?.body || '');
  const checked = /^<!-- intake:\d+ body:([0-9a-f]{12})[ >]/.exec(last)?.[1];
  return /\*\*Intake: ready for the agent\*\*/.test(last) && !!checked && checked === bodyHash(body);
}

// ---- the intake lane's decision, as one pure function (replayed in tests/intake-replay.test.mjs) ----
// A: Codebase Wisdom's result (claims, questions, prd, rubric). B: the blind scorer's rubric. log: the
// Decisions issue. Stops only for: must-ask questions (at most 3: more means the ticket needs more
// detail), a PRD conflict not yet accepted, a material wrong statement, or a rubric line that fails.
export const MAX_ASK = 3;
export function intakeDecide({ A, B, lines, log }) {
  const w = wisdomVerdict(A, lines);
  const reused = [], fresh = [];
  // a Wisdom check that verified nothing can't vouch for the ticket: intake tries it again (Qodo on #225)
  if (w.state === 'invalid') return { w, open: [], decide: [], reused: [], prdConflicts: [], corrections: [], verdict: { state: 'retry', why: [w.why], size: '>4h' } };
  const same = (a, b) => String(a || '').trim().toLowerCase().replace(/[?.!\s]+$/, '') === String(b || '').trim().toLowerCase().replace(/[?.!\s]+$/, '');
  // by its D-number, or the same question asked again without one (Qodo on #225)
  const reuse = (r, text) => log.answered.find((x) => x.id === Number(/D-(\d+)/.exec(r || '')?.[1])) || (text ? log.answered.find((x) => same(x.question, text)) : undefined);
  for (const q of designQuestions(A).blocking) { const d = reuse(q.reuse, q.question); if (d) { if (!reused.includes(d)) reused.push(d); } else fresh.push(q); }
  // a question reaches me only if it names a must-ask reason and the acceptance line it changes
  const named = fresh.map((q) => (String(q.affects || '').trim() ? q : { ...q, must_ask: null }));
  const { ask: open, decide } = splitQuestions(named);
  const prdConflicts = [];
  // only an answer that accepts the conflict settles it: "No …" means the ticket has to change (Qodo on #225)
  // A "No" stays tied to its decision: the ticket goes back to be changed, with no new question; a
  // later Yes on that same decision clears it (Qodo on #225)
  const rejected = [];
  for (const c of Array.isArray(A?.prd?.conflicts) ? A.prd.conflicts.filter((c) => c && c.prd) : []) { const d = reuse(c.reuse); if (!d) prdConflicts.push(c); else if (/^\s*no\b/i.test(d.answer)) rejected.push(d); else if (!reused.includes(d)) reused.push(d); }
  let verdict = intakeVerdict({ a: A?.rubric, b: B, wrong: w.wrong || [], open, prdConflicts });
  if (rejected.length) verdict = { ...verdict, state: 'not-ready', why: [...(verdict.state === 'not-ready' ? verdict.why : []), ...rejected.map((d) => `D-${d.id}: change the ticket to match the PRD`)] };
  if (verdict.state === 'needs-decision' && open.length > MAX_ASK) verdict = { ...verdict, state: 'not-ready', why: [`${open.length} questions only I can answer: the ticket needs more detail first`] };
  const corrections = [...(w.moved || []), ...(w.minor || [])];
  return { w, open, decide, reused, prdConflicts, corrections, verdict };
}
// Tickets with a label: GitHub's list can lag just behind a label I set, so those set in this pass are
// added by number (#169, 1 Dec)
export const withLabel = (issues, label, justSet = []) => (issues || []).filter((t) => (t.labels || []).some((l) => (l.name || l) === label) || justSet.includes(t.number));

// a ticket's own events: a mention from a commit or another issue anywhere isn't the agent (#169, 1 Dec)
const MENTIONS = new Set(['referenced', 'cross-referenced', 'mentioned', 'subscribed', 'unsubscribed']);
export const ownEvents = (events) => (events || []).filter((e) => !MENTIONS.has(e?.event));


// ---- found-by: factory tickets ----
// What a run finds that isn't its ticket's goes to a ticket of its own, so nothing is lost: a finding
// the scope check defers, a red `npm test` that's red on main too, and the agent's proposed rule or
// skill changes and "not in this ticket" notes. Each carries a hidden fingerprint of its file and title,
// so the same thing found again is a comment, not a second ticket.
const normal = (t) => String(t || '').toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.:;,!?]+$/, '');
export const foundPrint = (file, title) => createHash('sha256').update(`${normal(file)}\n${normal(title)}`).digest('hex').slice(0, 12);
export const foundMarker = (print, from) => `<!-- found:${print} from:#${from} -->`;
export const rollupMarker = (from) => `<!-- found-rollup from:#${from} -->`;
export const FOUND_CAP = 5;   // new tickets per run; anything more goes into one roll-up
const LEAD = {
  new: (n) => `Found by the factory while working #${n}, and not fixed there. Labelled \`triage\`, so it goes through intake like any ticket.`,
  owner: (n) => `Found by the factory while working #${n}. Its scope check says it belongs to this ticket.`,
  again: (n) => `Seen again by the factory while working #${n}.`,
  rollup: () => null,
};
const fenced = (t) => { const f = t.includes('```') ? '~~~~' : '```'; return `${f}\n${t}\n${f}`; };
// c: { title, file, what, evidence, why, ticket, pr, commit, qodoId }; how: new, owner, again or rollup
export function foundBody(c, how = 'new') {
  const where = [`ticket #${c.ticket}`, c.pr && `PR #${c.pr}`, c.commit && `commit ${String(c.commit).slice(0, 7)}`, c.qodoId && `Qodo finding \`${c.qodoId}\``, c.file && `\`${c.file}\``].filter(Boolean).join(', ');
  return [foundMarker(c.print || foundPrint(c.file, c.title), c.ticket), (LEAD[how] || LEAD.new)(c.ticket), '', `**What:** ${String(c.what || c.title).slice(0, 2000)}`,
    ...(c.evidence ? ['', '**Evidence:**', fenced(String(c.evidence).slice(0, 3000))] : []), '', `**Where:** ${where}`, '', `**Why it isn't fixed in #${c.ticket}:** ${c.why || "it isn't part of that ticket."}`,
    ...(how === 'new' || how === 'rollup' ? ['', 'Label it `triage` if it should be built: the factory never builds its own tickets without me.'] : [])]
    .filter((l) => l !== null).join('\n');
}
export const foundRollup = (items, from) => [rollupMarker(from), `More than ${FOUND_CAP} things found while working #${from}, so the rest are here, one section each. Split out any that needs its own ticket.`,
  ...items.map((c) => `\n---\n### ${c.title}\n${foundBody({ ticket: from, ...c }, 'rollup')}`)].join('\n');
// What to do with each candidate. `open`: my open issues ({ number, body, created_at }), every page;
// `texts(number)`: an issue's body and comments, every page; `since`: when this run started.
//   the owner ticket the scope check named, if it's open -> a comment there
//   a fingerprint an open issue already has             -> a comment there
//   anything else                                       -> a new ticket, up to `cap` per run (this run's count)
//   more than that                                      -> one roll-up (this ticket's open one, if any)
// Nothing this ticket already noted somewhere is said again.
export function foundPlan({ candidates, open, from, since, cap = FOUND_CAP, texts = () => [] }) {
  const at = new Map(), numbers = new Set(), mine = new RegExp(`^<!-- found:[0-9a-f]{12} from:#${from} -->`);
  const thisRun = (i) => !since || Date.parse(i.created_at) >= Date.parse(since);
  let raised = 0, rollup = null;
  for (const i of open || []) {
    const b = String(i.body || ''); numbers.add(i.number);
    if (b.startsWith(rollupMarker(from))) rollup ??= i.number;
    else if (mine.test(b) && thisRun(i)) raised++;
    for (const m of b.matchAll(/<!-- found:([0-9a-f]{12})[ >]/g)) if (!at.has(m[1])) at.set(m[1], i.number);
  }
  const out = { open: [], comment: [], rollup: { number: rollup, items: [] } }, seen = new Set();
  const noted = (number, c) => texts(number).some((t) => String(t || '').includes(foundMarker(c.print, from)));
  for (const x of candidates || []) {
    const c = { ticket: from, ...x, print: x.print || foundPrint(x.file, x.title) };
    if (seen.has(c.print) || at.get(c.print) === from) continue;   // once each; and a found-by ticket's own subject is its own
    seen.add(c.print);
    const owner = Number(/^#(\d+)$/.exec(String(c.owner || ''))?.[1]);
    const to = owner && owner !== from && numbers.has(owner) ? { number: owner, how: 'owner' } : at.has(c.print) ? { number: at.get(c.print), how: 'again' } : null;
    if (to) { if (!noted(to.number, c)) out.comment.push({ ...to, c }); }
    else if (out.open.length < cap - raised) out.open.push(c);
    else if (!(rollup && noted(rollup, c))) out.rollup.items.push(c);
  }
  return out;
}
// "Raised as #N, #M; added to #K" for the PR, or ''
export const raisedLine = ({ raised = [], noted = [] } = {}) => [raised.length && `Raised as ${raised.map((x) => `#${x}`).join(', ')}`,
  noted.length && `added to ${[...new Set(noted)].map((x) => `#${x}`).join(', ')}`].filter(Boolean).join('; ');
// The agent report's notes for other tickets: the bullets under a heading (## or bold) that names proposed
// rule or skill changes, "not in this ticket" or "noticed". A heading or a plain paragraph ends the list;
// an indented line joins the bullet above it. "None" isn't a note.
const NOTES = /proposed rule|skill change|not in this ticket|noticed/i;
const plain = (t) => t.replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
export function reportNotes(report) {
  const out = []; let heading = null, raw = '', cur = null;
  for (const line of String(report || '').split('\n')) {
    const h = /^#{1,6}\s+(.+)$/.exec(line) || /^\*\*([^*]+)\*\*(.*)$/.exec(line);
    if (h) { raw = plain(h[1]).replace(/:$/, ''); heading = NOTES.test(h[1] + (h[2] || '')) ? raw : null; cur = null; continue; }
    if (!line.trim()) continue;
    const b = /^[-*]\s+(?:\[[ xX]\]\s*)?(.*)$/.exec(line);
    // a proposed rule or skill change counts under any heading, Assumptions included (Qodo on #228)
    if (!heading) { if (b && /^(\*\*)?proposed (rule|skill)/i.test(b[1].trim())) out.push(cur = { heading: raw || 'the report', kind: 'rule', text: b[1].trim() }); else cur = null; continue; }
    if (b) out.push(cur = { heading, kind: /proposed rule|skill change/i.test(heading) ? 'rule' : 'noticed', text: b[1].trim() });
    else if (/^\s+\S/.test(line) && cur) cur.text += ` ${line.trim()}`;
    else heading = cur = null;
  }
  return out.filter((x) => !/^(none|nothing|n\/a)\b[\s.!]*$/i.test(plain(x.text))).map((x) => {
    const first = plain(x.text).split(/(?<=[.!?])\s/)[0];
    const file = /(?:^|[\s(`'"])((?:web|scripts|tests|docs|\.claude|\.github)\/[\w./-]*\w|AGENTS\.md)/.exec(x.text)?.[1] || '';
    return { ...x, title: first.length > 80 ? `${first.slice(0, 79).replace(/\s+\S*$/, '')}…` : first, file };
  });
}

// A unit file with this machine's paths swapped for the real checkout and Node (fresh-setup gap 1).
// The committed files keep ~/qodo-hack-2026 and nvm's v25.2.1; scripts/systemd/install.mjs writes copies.
export function unitFor(text, { checkout, nodeBin, nodeExe = `${nodeBin}/node` }) {
  if (!/^\[Service\]/m.test(text)) return text;   // timers have no paths
  // systemd splits on spaces and expands %, and the units pass these paths through sh -c (Qodo on #263)
  for (const p of [checkout, nodeBin, nodeExe]) if (!/^\/[A-Za-z0-9._\/+@-]*$/.test(p)) throw new Error(`${p} can't go in a unit file: use an absolute path of letters, digits and . _ / + @ - only`);
  return text.replaceAll('%h/qodo-hack-2026', checkout).replaceAll('%h/.nvm/versions/node/v25.2.1/bin/node ', `${nodeExe} `).replaceAll('%h/.nvm/versions/node/v25.2.1/bin', nodeBin)
    .replace(/^(WorkingDirectory=.*)$/m, `$1\nEnvironment=QODO_MAIN=${checkout}`);
}
