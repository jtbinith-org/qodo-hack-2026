#!/usr/bin/env node
// Writes the factory's systemd units with this checkout's folder and this Node, so the factory runs
// from any clone. Usage: node scripts/systemd/install.mjs [--to <folder>]   (default ~/.config/systemd/user)
// Then: systemctl --user daemon-reload && systemctl --user enable --now qodo-agent.timer qodo-intake.timer
import { readFileSync, writeFileSync, mkdirSync, lstatSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { unitFor } from '../runner-lib.mjs';

const here = dirname(fileURLToPath(import.meta.url)), checkout = resolve(here, '../..'), nodeBin = dirname(process.execPath);
const i = process.argv.indexOf('--to'), to = i > 0 ? resolve(process.argv[i + 1]) : join(homedir(), '.config/systemd/user');
mkdirSync(to, { recursive: true });
// generate (and check the paths for) every unit first, so a refused path changes nothing (Qodo on #263)
const outs = ['qodo-agent.service', 'qodo-agent.timer', 'qodo-intake.service', 'qodo-intake.timer']
  .map((name) => [join(to, name), unitFor(readFileSync(join(here, name), 'utf8'), { checkout, nodeBin, nodeExe: process.execPath })]);
for (const [out, text] of outs) {
  try { if (lstatSync(out).isSymbolicLink()) unlinkSync(out); } catch {}   // a `systemctl link` points into a checkout: never write through it
  writeFileSync(out, text);
  console.log(`wrote ${out}`);
}
console.log(`checkout ${checkout}, node ${process.execPath}`);
