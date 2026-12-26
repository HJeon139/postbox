// The picker paces each harness’s quota to be about used up as it resets (#2815, server/child-pick.mjs and
// server/child-quota.mjs, paceOf): a steady line to 99% at the reset, the one furthest behind it favored, one ahead of
// it left out while another is behind. The picker’s other rules are in tests/child-pick.test.mjs.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickFor } from '../server/child-pick.mjs';
import { quotaFirst } from '../server/child-quota.mjs';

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

test('#2815 with no figures, the picker does what it did before', async () => {
  for (const quotas of [{}]) {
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

/** A quota read `age` ago. @param {any} q @param {number} age */
const readAgo = (q, age) => ({ ...q, seenAt: now - age });
/** What quotaFirst says before a start on `backend`, for a call of its own. @param {any} rt @param {string} backend @param {any} parent */
const held = (rt, backend, parent) => quotaFirst(rt, backend, parent, { sessionId: `s-${Math.random()}`, turnId: 't', task: 'Fix the bug' }, now);

test('#2815 a reading from before its harness’s reset counts as a new week, hardly used, and behind its pace', async () => {
  const { rt, prompts } = rtWith({
    codex: readAgo(quota('codex', win('7 d', 0.82, -DAY)), 2 * DAY),
    'claude-code': quota('claude-code', win('7 d', 0.3, 4 * DAY)),
  });
  await pick(rt, claudeAgent);
  assert.match(prompts[0], /one of claude-code, codex\./);
  assert.match(prompts[0], /- Codex: 0% of its 7 days used, 14% due by now: 14 points behind/);
  assert.match(prompts[0], /favor the one furthest behind its pace: codex\./);
});

test('#2815 an old reading from the current week still counts, at any age until its reset', async () => {
  const { rt, prompts } = rtWith({
    'claude-code': readAgo(quota('claude-code', win('7 d', 0.6, 6 * DAY)), 61 * 60_000),
    codex: quota('codex', win('7 d', 0.3, 3 * DAY)),
  });
  await pick(rt, claudeAgent);
  assert.match(prompts[0], /one of codex\./, '60% a day into its week is ahead, read 61 minutes ago or not');
});

test('#2815 92% used with four hours left in its week is offered, favored, and its start isn’t held', async () => {
  const { rt, prompts } = rtWith({
    codex: quota('codex', win('7 d', 0.92, 4 * HOUR)),
    'claude-code': quota('claude-code', win('7 d', 0.4, 4 * DAY)),
  });
  await pick(rt, claudeAgent);
  assert.match(prompts[0], /one of claude-code, codex\./);
  assert.match(prompts[0], /- Codex: 92% of its 7 days used, 97% due by now: 5 points behind/);
  assert.match(prompts[0], /favor the one furthest behind its pace: codex\./);
  assert.equal(held(rt, 'codex', claudeAgent), null);
});

test('#2815 92% used with three days left is left out, and its start held, as before', async () => {
  const { rt, prompts } = rtWith({
    codex: quota('codex', win('7 d', 0.92, 3 * DAY)),
    'claude-code': quota('claude-code', win('7 d', 0.3, 4 * DAY)),
  });
  await pick(rt, claudeAgent);
  assert.match(prompts[0], /one of claude-code\./);
  assert.match(String(held(rt, 'codex', claudeAgent)), /^No agent started\. Codex has used 92% of its 7 days/);
});

test('#2815 a harness with no reading at all is offered beside one behind its pace', async () => {
  const { rt, prompts } = rtWith({ codex: quota('codex', win('7 d', 0.3, 3 * DAY)) });
  await pick(rt, claudeAgent);
  assert.match(prompts[0], /one of claude-code, codex\./);
  assert.match(prompts[0], /favor the one furthest behind its pace: codex\./);
});
