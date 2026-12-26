// The picker paces each harness’s quota to be about used up as it resets (#2815, server/child-pick.mjs and
// server/child-quota.mjs, paceOf): a steady line to 99% at the reset, the one furthest behind it favored, one ahead of
// it left out while another is behind. The picker’s other rules are in tests/child-pick.test.mjs.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickFor } from '../server/child-pick.mjs';

const now = Date.UTC(2030, 0, 1);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** A window `share` used that resets in `left`. @param {string} name @param {number} share @param {number} left */
const win = (name, share, left) => ({ name, used: share, resetsAt: now + left });
/** A harness’s quota, read now. @param {string} backend @param {any[]} windows */
const quota = (backend, ...windows) => ({ id: backend, backend, status: 'ok', seenAt: now, windows });

/** A runtime with Codex and Claude Code here, whose pick prompts are recorded; the picker takes the first it’s offered. @param {any} quotas */
function rtWith(quotas) {
  /** @type {string[]} */
  const prompts = [];
  const rt = {
    s: { quota: quotas, settings: {} },
    adapters: {
      names: () => ['codex', 'claude-code'],
      runsHere: (/** @type {string} */ b) => b === 'codex' || b === 'claude-code',
      get: () => ({ tryModel: async () => {} }),
      models: {
        list: async () => ({ models: ['gpt-6-luna'] }),
        tries: {
          ask: async (/** @type {any} */ _b, /** @type {any} */ _h, /** @type {any} */ _m, /** @type {any} */ a) => {
            prompts.push(a.prompt);
            const harness = /one of ([\w-]+)/.exec(a.prompt)?.[1];
            return { text: `{"harness":"${harness}","size":"strong","effort":"high","why":"x"}` };
          },
        },
      },
    },
  };
  return { rt, prompts };
}
const turn = { abort: new AbortController() };
const codexAgent = { backend: 'codex', remote: null, tools: ['shell'] };
const claudeAgent = { backend: 'claude-code', remote: null, tools: ['shell'] };

/** @param {any} rt @param {any} parent @param {string} [harness] */
const pick = (rt, parent, harness) => /** @type {Promise<any>} */ (pickFor(rt, { parent, at: parent, harness, task: 'Fix the bug', turn }, now));

test('#2815 82% used with hours left is behind its pace, and favored', async () => {
  const { rt, prompts } = rtWith({
    codex: quota('codex', win('7 d', 0.82, 4 * HOUR)),
    'claude-code': quota('claude-code', win('7 d', 0.3, 4 * DAY)),
  });
  const picked = await pick(rt, claudeAgent);
  assert.match(prompts[0], /one of claude-code, codex\./, 'both are behind, so both are offered');
  assert.match(prompts[0], /- Codex: 82% of its 7 days used, 97% due by now: 15 points behind/);
  assert.match(prompts[0], /Of those that fit the task, favor the one furthest behind its pace: codex\./);
  assert.doesNotMatch(prompts[0], /is the agent’s own: keep it/, 'pace, not the agent’s own, decides');
  assert.match(picked.said, /Claude Code was 12 points behind its pace to use 99% of its 7 days by its reset\./);
});

test('#2815 60% used a day into a week is ahead of its pace, and left out while another is behind', async () => {
  const { rt, prompts } = rtWith({
    'claude-code': quota('claude-code', win('7 d', 0.6, 6 * DAY)),
    codex: quota('codex', win('7 d', 0.3, 3 * DAY)),
  });
  const picked = await pick(rt, claudeAgent);
  assert.match(prompts[0], /one of codex\./, 'its own harness included');
  assert.equal(picked.harness, 'codex');
});

test('#2815 a little use just after a reset isn’t ahead of its pace', async () => {
  const { rt, prompts } = rtWith({
    codex: quota('codex', win('7 d', 0.04, 7 * DAY - HOUR)),
    'claude-code': quota('claude-code', win('7 d', 0.3, 3 * DAY)),
  });
  await pick(rt, codexAgent);
  assert.match(prompts[0], /one of claude-code, codex\./);
});

test('#2815 the longest window sets the pace, and a shorter one nearly used up rules its harness out until it resets', async () => {
  const { rt, prompts } = rtWith({
    'claude-code': quota('claude-code', win('5 h', 1, 2 * HOUR), win('7 d', 0.2, 4 * DAY)),
    codex: quota('codex', win('5 h', 0.1, 4 * HOUR), win('7 d', 0.3, 3 * DAY)),
  });
  await pick(rt, claudeAgent);
  assert.match(prompts[0], /one of codex\./, 'Claude Code’s 5 hours are full, its own harness though it is');
  assert.match(prompts[0], /- Codex: 30% of its 7 days used, 57% due by now: 27 points behind/);
});

test('#2815 when every harness is ahead of its pace, the picker takes the one least ahead, and says so', async () => {
  const { rt, prompts } = rtWith({
    codex: quota('codex', win('7 d', 0.7, 5 * DAY)),
    'claude-code': quota('claude-code', win('7 d', 0.5, 5 * DAY)),
  });
  const picked = await pick(rt, codexAgent);
  assert.match(prompts[0], /one of claude-code\./);
  assert.match(picked.said, /Every harness was ahead of its pace, and Claude Code least\./);
});

test('#2815 with no figures, or none to trust, the picker does what it did before', async () => {
  for (const quotas of [{}, { codex: { ...quota('codex', win('7 d', 0.95, 5 * DAY)), seenAt: now - 2 * HOUR } }]) {
    const { rt, prompts } = rtWith(quotas);
    const picked = await pick(rt, codexAgent);
    assert.match(prompts[0], /one of claude-code, codex\. codex is the agent’s own: keep it/);
    assert.doesNotMatch(prompts[0], /pace/);
    assert.doesNotMatch(picked.said, /pace/);
  }
});

test('#2815 a harness the agent names still runs there, ahead of its pace', async () => {
  const { rt, prompts } = rtWith({
    codex: quota('codex', win('7 d', 0.7, 5 * DAY)),
    'claude-code': quota('claude-code', win('7 d', 0.1, 5 * DAY)),
  });
  const picked = await pick(rt, codexAgent, 'codex');
  assert.match(prompts[0], /one of codex\./);
  assert.equal(picked.harness, 'codex');
});
