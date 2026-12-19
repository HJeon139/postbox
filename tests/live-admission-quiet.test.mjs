// #2519: a no-reply lint turn’s Claude Code process starts with every Postbox tool in CLAUDE_CODE_TERMINAL_MCP_TOOLS
// (claude-code-args.mjs, quietTools), and any other turn’s with react alone. The list is in the process’s environment,
// fixed at its spawn, so which message may enter a process that outlived its turn (claude-live.mjs, admit) reads it too:
// a turn that may end quietly only after react never enters a process that lets it end after define_term, where it
// would end with no reply and fail (server/empty-reply.mjs). The other way enters, as on main: a lint turn in a process a
// user turn started may be re-prompted for a line, but it doesn’t wait for the process’s background work.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { POSTBOX_REACT_TOOL } from '../server/adapters/setup.mjs';
import { lintMessage } from '../server/checks.mjs';
import { enters } from '../server/live-admit.mjs';
import { TERMINAL_TOOLS_VAR } from '../shared/terminal-tools.mjs';
import { idleProcess, lines, RECORDING } from './live-admission-room.mjs';
import { room, sleep, until } from './live-process-room.mjs';

const termsLint = lintMessage([{ code: 'undefined-term', message: 'Step 2', scope: { kind: 'term', term: 'Step 2' } }]);
const listOf = (/** @type {any} */ child) => child.spawnOpts.env[TERMINAL_TOOLS_VAR].split(',');
const DEFINE = 'mcp__postbox__define_term';
/** Its list has react and not define_term: other names come from this process’s own environment. @param {any} child */
const reactAlone = (child) => listOf(child).includes(POSTBOX_REACT_TOOL) && !listOf(child).includes(DEFINE);

/** A room whose first turn is `first`, ended at its result with its job running, held there until `go`. @param {any} first */
async function idleAfter(first) {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const r = room([RECORDING, 'block'], { pauseAfter: 12, resume });
  r.rt.turnService.run(r.se.id, first);
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the first turn ended with its process running on');
  return { ...r, go };
}

test('#2519 a user turn doesn’t enter a process a no-reply lint turn started: it waits, and starts its own with react alone', { timeout: 15_000 }, async () => {
  const r = await idleAfter(termsLint);
  assert.ok(listOf(r.children[0]).includes(DEFINE), 'the lint turn’s process may end after define_term');
  const se = r.rt.s.sessions[r.se.id];
  assert.equal(enters(r.rt, se, r.rt.running.executionOf(r.se.id), { kind: 'user', text: 'And then this.' }, { summarizeTo: null }), false);
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'And then this.' });
  await sleep(30);
  assert.equal(lines(r.spawned[0]).length, 1, 'nothing more was written into the lint turn’s process');
  r.go();
  await until(() => r.spawned.length === 2, 'it started a process of its own at the exit');
  assert.ok(reactAlone(r.children[1]), listOf(r.children[1]).join(','));
});

test('#2519 a no-reply lint turn enters a process a user turn started, without waiting, with that process’s react alone', { timeout: 15_000 }, async () => {
  const r = await idleProcess();
  assert.ok(reactAlone(r.children[0]), listOf(r.children[0]).join(','));
  assert.equal(enters(r.rt, r.rt.s.sessions[r.se.id], r.rt.running.executionOf(r.se.id), termsLint, { summarizeTo: null }), true);
  r.go();
});
