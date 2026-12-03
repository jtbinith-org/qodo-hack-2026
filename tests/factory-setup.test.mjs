// The factory sets up from any checkout folder and any Node install (fresh-setup gaps 1, 4 and 5,
// evidence/fresh-setup/log.md). The committed unit files keep this machine's paths; the installer
// writes copies with the real ones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as lib from '../scripts/runner-lib.mjs';   // a namespace: a missing helper fails on an assertion, not the import

const unit = (name) => readFileSync(new URL(`../scripts/systemd/${name}`, import.meta.url), 'utf8');
const where = { checkout: '/srv/work/heap', nodeBin: '/opt/node-24/bin' };

test('an installed service uses the real checkout and Node, never the paths of the machine it was written on', () => {
  for (const name of ['qodo-agent.service', 'qodo-intake.service']) {
    const out = lib.unitFor?.(unit(name), where) ?? '';
    assert.doesNotMatch(out, /%h\/qodo-hack-2026|\.nvm\/versions\/node\/v25\.2\.1/, name);
    assert.match(out, /^WorkingDirectory=\/srv\/work\/heap$/m, name);
    assert.match(out, /git -C \/srv\/work\/heap fetch -q origin main/, name);
    assert.match(out, /^ExecStart=\/opt\/node-24\/bin\/node /m, name);
    assert.match(out, /^Environment=PATH=\/opt\/node-24\/bin:/m, name);
    assert.match(out, /^Environment=QODO_MAIN=\/srv\/work\/heap$/m, 'the scripts learn the checkout too');
  }
});
test('an installed timer is copied as it is', () => {
  assert.equal(lib.unitFor?.(unit('qodo-agent.timer'), where), unit('qodo-agent.timer'));
});
test('the runner and intake take the checkout from QODO_MAIN, falling back to ~/qodo-hack-2026', () => {
  for (const f of ['agent-watch.mjs', 'intake.mjs']) {
    const src = readFileSync(new URL(`../scripts/${f}`, import.meta.url), 'utf8');
    assert.match(src, /const MAIN = process\.env\.QODO_MAIN \|\| join\(homedir\(\), 'qodo-hack-2026'\)/, f);
  }
});
test('the installer writes all four units to the folder it is given', () => {
  const to = mkdtempSync(join(tmpdir(), 'units-'));
  try {
    const r = spawnSync(process.execPath, [new URL('../scripts/systemd/install.mjs', import.meta.url).pathname, '--to', to], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(readdirSync(to).sort(), ['qodo-agent.service', 'qodo-agent.timer', 'qodo-intake.service', 'qodo-intake.timer']);
    assert.match(readFileSync(join(to, 'qodo-agent.service'), 'utf8'), /^Environment=QODO_MAIN=\//m);
  } finally { rmSync(to, { recursive: true, force: true }); }
});
test('an intake dry run without QODO_STATE is refused before it touches anything', () => {
  const home = mkdtempSync(join(tmpdir(), 'home-'));   // a throwaway home, so even a broken guard can't reach the live state
  try {
    const env = { ...process.env, HOME: home, QODO_DRY_RUN: '1' }; delete env.QODO_STATE;
    const r = spawnSync(process.execPath, [new URL('../scripts/intake.mjs', import.meta.url).pathname], { encoding: 'utf8', env, timeout: 20000 });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /A dry run needs QODO_STATE/);
    assert.deepEqual(readdirSync(home), [], 'nothing was created');
  } finally { rmSync(home, { recursive: true, force: true }); }
});
test('a dry run works in its own folder under QODO_STATE, never in the live ~/qodo-agent', () => {
  for (const f of ['agent-watch.mjs', 'intake.mjs']) {
    const src = readFileSync(new URL(`../scripts/${f}`, import.meta.url), 'utf8');
    assert.match(src, /WORK = DRY \? join\(HOME, 'work'\) : join\(homedir\(\), 'qodo-agent'\)/, f);
  }
});
test('Qodo on #263: a dry run refuses a saved ticket whose folder is outside its own state, so a copied live state is never touched', () => {
  const src = readFileSync(new URL('../scripts/agent-watch.mjs', import.meta.url), 'utf8');
  assert.match(src, /if \(DRY && s\?\.dir && !insideWork\(s\.dir\)\)/);
  assert.match(src, /const insideWork = \(p\) => \{ const r = relative\(real\(WORK\), real\(p\)\); return r !== '' && !r\.startsWith\('\.\.'\) && !isAbsolute\(r\); \}/, 'resolved, so .. and symlinks can\'t slip past');
});
test('Qodo on #263: the installer refuses a checkout or Node path that systemd or sh would split', () => {
  for (const bad of [{ checkout: '/srv/my checkout', nodeBin: '/usr/bin' }, { checkout: '/srv/heap', nodeBin: '/opt/node 24/bin' }, { checkout: '/srv/100%', nodeBin: '/usr/bin' }, { checkout: "/srv/it's", nodeBin: '/usr/bin' }, { checkout: '/srv/a&b', nodeBin: '/usr/bin' }, { checkout: '/srv/a;b', nodeBin: '/usr/bin' }, { checkout: '/srv/(x)', nodeBin: '/usr/bin' }]) {
    assert.throws(() => lib.unitFor(unit('qodo-agent.service'), bad), /can't go in a unit file/, JSON.stringify(bad));
  }
});
test('Qodo local review on #263: services run the exact node the installer ran with, whatever its file is called', () => {
  const out = lib.unitFor(unit('qodo-agent.service'), { checkout: '/srv/heap', nodeBin: '/opt/node/bin', nodeExe: '/opt/node/bin/nodejs' });
  assert.match(out, /^ExecStart=\/opt\/node\/bin\/nodejs /m);
});
test('Qodo local review on #263: a dry run refuses a state whose work folder is, or leads into, the live one', () => {
  const src = readFileSync(new URL('../scripts/agent-watch.mjs', import.meta.url), 'utf8');
  assert.match(src, /if \(DRY && \(insideOrSame\(real\(join\(homedir\(\), 'qodo-agent'\)\), real\(WORK\)\) \|\| insideOrSame\(real\(WORK\), real\(join\(homedir\(\), 'qodo-agent'\)\)\)\)\)/);
  assert.match(src, /const real = \(p\) => \{ let head = resolve\(p\), tail = ''; while \(!existsSync\(head\)/, 'a missing path resolves through its nearest existing parent, so a symlinked parent is followed');
});
test('the agent settings copy is private to its owner', () => {
  const src = readFileSync(new URL('../scripts/agent-watch.mjs', import.meta.url), 'utf8');
  assert.match(src, /writeFileSync\(AGENT_SETTINGS, [^\n]*\{ mode: 0o600 \}\); chmodSync\(AGENT_SETTINGS, 0o600\)/);
});
test('Qodo on #263: a refused path leaves every existing unit as it was', () => {
  const src = readFileSync(new URL('../scripts/systemd/install.mjs', import.meta.url), 'utf8');
  const prep = src.indexOf('const outs = '), firstWrite = src.indexOf('unlinkSync(');
  assert.ok(prep > 0 && prep < firstWrite, 'every unit is generated (and every path checked) before anything is removed or written');
});
