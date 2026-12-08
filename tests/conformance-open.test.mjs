// #585: the conformance probe opens Codex threads through the adapter’s own openCodexThread and codexOpenConfig, so
// what it sends is what Postbox sends: a start with the guide, a resume and a fork with excludeTurns, as
// server/adapters/codex-thread.mjs sends them, and no skills root, as for a turn on a host. The steps share the
// agent’s state, as Postbox keeps it between turns, so a resume to the same guide sends nothing more, and a fork gets
// its guide through thread/inject_items, which Codex sends to the model (#2006).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GUIDE_CHANGED } from '../server/adapters/codex-guide.mjs';
import { codexOpenConfig } from '../server/adapters/codex-thread.mjs';
import { openThread } from '../tools/conformance/codex-open.mjs';

/** A request function that records each call and answers with a thread. */
const recorder = () => {
  /** @type {{ method: string, params: any }[]} */
  const calls = [];
  const request = async (/** @type {string} */ method, /** @type {any} */ params) => {
    calls.push({ method, params });
    return { thread: { id: 'thr-1' } };
  };
  return { calls, request };
};

test('a start, a resume and a fork each send the adapter’s params, with the guide where the adapter puts it', async () => {
  const guide = 'guide MARK-1';
  const { calls, request } = recorder();
  const state = {};
  await openThread(request, { cwd: '/work', guide, state });
  await openThread(request, { cwd: '/work', guide, sourceThreadId: 'thr-1', state });
  await openThread(request, { cwd: '/work', guide, sourceThreadId: 'thr-1', forkTurnId: 'turn-2', state });
  assert.deepEqual(calls, [
    { method: 'thread/start', params: { cwd: '/work', ...codexOpenConfig(guide) } },
    { method: 'thread/resume', params: { threadId: 'thr-1', cwd: '/work', excludeTurns: true, ...codexOpenConfig(guide) } },
    { method: 'thread/fork', params: { threadId: 'thr-1', lastTurnId: 'turn-2', excludeTurns: true, ...codexOpenConfig(guide) } },
    {
      method: 'thread/inject_items',
      params: { threadId: 'thr-1', items: [{ type: 'message', role: 'developer', content: [{ type: 'input_text', text: `${GUIDE_CHANGED}\n\n${guide}` }] }] },
    },
  ]);
});
