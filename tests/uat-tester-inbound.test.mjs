// #2072: the UAT tester refuses other sessions’ messages, as agent turns and model listings do since #2056. It plays the
// person, and an agent under test runs as the same user, so it could otherwise write into the tester’s turn through
// Claude Code’s messaging socket and sway the verdict.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { askOnce, createTester } from '../tools/uat/tester.mjs';

/** The settings a launch passes in --settings: inline JSON, or a file’s. */
function settingsOf(/** @type {string[]} */ args) {
  const at = args.indexOf('--settings');
  assert.ok(at >= 0, `--settings is passed: ${args.join(' ')}`);
  const value = args[at + 1];
  return JSON.parse(value.trimStart().startsWith('{') ? value : readFileSync(value, 'utf8'));
}

/** A fake claude that answers with `answer`, and records each launch’s arguments. */
function fakeClaude(answer) {
  /** @type {string[][]} */
  const calls = [];
  const run = (/** @type {string} */ _bin, /** @type {string[]} */ args) => {
    calls.push(args);
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      stdin: Object.assign(new EventEmitter(), { end: () => {} }),
    });
    setImmediate(() => {
      child.stdout.emit('data', JSON.stringify(answer));
      child.emit('close', 0);
    });
    return child;
  };
  return { run, calls };
}

test('#2072 the UAT tester and its verifier refuse other sessions’ messages, with no sign-in in the person’s settings', async (t) => {
  // Its sign-in comes from no settings at all: the test never reads the person’s.
  const home = mkdtempSync(join(tmpdir(), 'uat-inbound-home-'));
  const before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = home;
  t.after(() => {
    if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = before;
    rmSync(home, { recursive: true, force: true });
  });
  const verifier = fakeClaude({ structured_output: { results: [] }, total_cost_usd: 0 });
  await askOnce({ cwd: home, model: 'm', prompt: 'p', schema: {}, run: verifier.run });
  assert.equal(settingsOf(verifier.calls[0]).crossSessionInbound, 'refuse', 'the verifier');
  const tester = fakeClaude({ structured_output: { assessment: 'a', findings: [] }, session_id: 's', total_cost_usd: 0 });
  await createTester({ cwd: home, model: 'm', budgetUsd: 1, log: () => {}, run: tester.run })
    .step('Step', 'System')
    .catch(() => {});
  assert.ok(tester.calls.length, 'the tester launched');
  assert.equal(settingsOf(tester.calls[0]).crossSessionInbound, 'refuse', 'the tester');
});
