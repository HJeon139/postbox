// What a helper runs with once the picker has answered (#2697, server/child-runs.mjs), from the Integrator’s first
// review of the picker. A pick the start can’t take falls back, Postbox’s own starts aren’t picked for, an empty model is none, and
// a Stop of the turn reaches the pick.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runsWith } from '../server/child-runs.mjs';

/**
 * A runtime with Claude Code, Codex and Antigravity here, whose pick answers `pick` and records each ask.
 * @param {object} pick
 */
function rtPicking(pick) {
  /** @type {{ backend: string, stop: AbortSignal }[]} */
  const asked = [];
  const models = { 'claude-code': ['claude-opus-5-5', 'claude-haiku-5-5'], codex: ['gpt-6-luna'], 'antigravity-cli': ['gemini-4-hydrogen-low'] };
  const rt = {
    s: { hosts: {}, quota: {} },
    adapters: {
      names: () => Object.keys(models),
      runsHere: () => true,
      get: () => ({ tryModel: async () => {} }),
      models: {
        list: async (/** @type {string} */ b) => ({ models: /** @type {any} */ (models)[b] ?? [] }),
        tries: {
          ask: async (/** @type {string} */ backend, /** @type {any} */ _h, /** @type {any} */ _m, /** @type {any} */ _a, /** @type {AbortSignal} */ stop) => {
            asked.push({ backend, stop });
            return { text: JSON.stringify(pick) };
          },
        },
      },
    },
  };
  return { rt, asked };
}

const se = { id: 'se_1', threadId: 'th_1' };
const parent = { id: 'p1', backend: 'claude-code', remote: null, tools: ['shell', 'web.fetch'] };
const turn = () => ({ abort: new AbortController() });
const small = { harness: 'antigravity-cli', size: 'small', effort: 'low', why: 'x' };

test('#2697 a pick the start can’t take, as Antigravity in a host’s copy, falls back to no pick, and says why', async () => {
  const { rt } = rtPicking(small);
  // A helper of a host’s agent, here in its copy of the host’s folder (server/adapters/hosts-copy.mjs).
  const fromHost = { ...parent, child: { back: { hostId: 'h1' } } };
  const runs = /** @type {any} */ (await runsWith(rt, se, fromHost, { task: 'List the files' }, turn()));
  assert.equal(runs.no, undefined, 'it starts, as with no pick');
  assert.equal(runs.backend, 'claude-code');
  assert.match(runs.picked, /Postbox picked Antigravity CLI, which can’t start it here: Antigravity loads a project’s own setup/);
  assert.match(runs.picked, /So it runs as it would with no pick\.\)$/);
});

test('#2697 Postbox’s own start for a busy agent isn’t picked for: its task is Postbox’s words', async () => {
  const { rt, asked } = rtPicking(small);
  await runsWith(rt, se, parent, { task: 'Answer the message below for it.' }, turn(), true);
  assert.equal(asked.length, 0);
});

test('#2697 an empty model is none: it’s picked for, and the pick’s size is kept', async () => {
  const { rt, asked } = rtPicking({ ...small, harness: 'claude-code' });
  const runs = /** @type {any} */ (await runsWith(rt, se, parent, { task: 'List the files', model: '' }, turn()));
  assert.equal(asked.length, 1);
  assert.equal(runs.model, 'small');
  assert.equal(runs.small, 'claude-haiku-5-5');
});

test('#2697 a Stop of the parent’s turn reaches the pick’s call', async () => {
  const { rt, asked } = rtPicking({ ...small, harness: 'claude-code' });
  const t = turn();
  await runsWith(rt, se, parent, { task: 'List the files' }, t);
  assert.equal(asked[0].stop.aborted, false);
  t.abort.abort();
  assert.equal(asked[0].stop.aborted, true);
});

test('#2697 a named harness that can’t run here is refused before any pick is paid for', async () => {
  const { rt, asked } = rtPicking(small);
  Object.assign(rt.adapters, { runsHere: (/** @type {string} */ b) => b !== 'codex' });
  const runs = /** @type {any} */ (await runsWith(rt, se, parent, { task: 'List the files', harness: 'codex' }, turn()));
  assert.match(runs.no, /^No agent started\. Codex isn’t on this computer/);
  assert.equal(asked.length, 0);
});
