#!/usr/bin/env node
// A launcher in front of Claude Code, like the one #126 was found under: it starts the real CLI as its own child and
// doesn’t pass SIGINT on, so a P0 run can put Stop in #126’s conditions (tests/uat/e2e/README.md, “Running it”). It runs
// POSTBOX_UAT_REAL_CLAUDE, or `claude` on the PATH, with the same arguments, input and output.

import { spawn } from 'node:child_process';

const child = spawn(process.env.POSTBOX_UAT_REAL_CLAUDE || 'claude', process.argv.slice(2), { stdio: 'inherit' });
// SIGINT to this process alone does nothing, as with the shim; a signal to the group reaches the child directly.
process.on('SIGINT', () => {});
child.on('error', (e) => {
  console.error(`The launcher couldn’t start Claude Code: ${e.message}`);
  process.exit(127);
});
child.on('exit', (code) => process.exit(code ?? 1));
