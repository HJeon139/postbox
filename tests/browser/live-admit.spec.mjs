// A message to an agent whose Claude Code process outlived its turn with a background job enters that process when a
// process started for it now would be the same one. Between turns the agent reads as free, and its reply comes while
// the job runs, before the job’s report (#1975; designs/508/1975-live-process.md, “Which message enters a live
// process”).

import { expect, test } from '@playwright/test';
import { ClaudeCodeAdapter } from '../../server/adapters/claude-code.mjs';
import * as arrange from '../arrange.mjs';
import { fixture, lineSpawn } from '../claude-stdin-fixture.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
let go = () => {};
/** @type {any} */
let played;
test.beforeAll(async () => {
  app = await startPostbox('live-admit', { demo: false });
  app.store.emit('project', { id: 'pr_live', name: 'Live', folder: app.root });
  const resume = new Promise((done) => {
    go = () => done(undefined);
  });
  // The replayed script holds after its first result, on line 12, until the test calls go().
  const stream = lineSpawn(fixture('delivery-routes/scenarioa-prime-framing1-plain-postresult'), { pauseAfter: 12, resume });
  played = stream.run;
  /** @type {any} */
  let child = null;
  const spawnImpl = (/** @type {string} */ bin, /** @type {string[]} */ args, /** @type {any} */ o) => {
    child = stream.spawnImpl(bin, args, o);
    child.pid = 424_300; // made up, and never signalled for real
    return child;
  };
  // Never a real signal: a signal to the group ends the stand-in, as it would the CLI.
  const kill = (/** @type {number} */ _pid, /** @type {string | number} */ sig) => {
    if (sig === 0) {
      if (!child || child.ended) throw Object.assign(new Error('no such process'), { code: 'ESRCH' });
      return true;
    }
    if (child && !child.ended) {
      child.ended = true;
      setImmediate(() => child.emit('close', null, sig));
    }
    return true;
  };
  const adapter = new ClaudeCodeAdapter({ bin: 'claude', workRoot: app.root, spawnImpl, kill, listProcesses: async () => [] });
  // Each turn asks for the models beside it (model-refresh.mjs): here that reaches no CLI, so the stand-in gets only messages.
  adapter.listModels = async () => [];
  app.rt.adapters.register(adapter);
});
test.afterAll(async () => {
  go();
  await app?.stop();
});
failOnPageErrors(test);

test('#1975 a message enters the running process: its reply arrives while the job runs, before the job’s report', async ({ page }) => {
  const { rt } = app;
  const p = rt.createPersona({ handle: 'runner', backend: 'claude-code' });
  const t = rt.createThread({ projectId: 'pr_live', title: 'Live admit', personaIds: [p.id] });
  const se = arrange.agentIn(rt, t.id);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  rt.sendMessage(t.id, { text: '@runner run the job in the background' });
  await expect.poll(() => rt.running.executionOf(se.id)?.outlived === true && played.paused, { message: 'the first turn ended, its job running' }).toBe(true);
  const ring = page.locator(`.rail pb-ring[data-session="${se.id}"]`).first();
  // A message can enter the process, so nothing waits on it: the agent reads as free, with its job running.
  await expect.soft(ring, 'between turns, the agent reads as free').not.toHaveAttribute('state', 'background-wait');
  await expect.soft(page.locator('.rail .agent-row').filter({ hasText: 'runner' }), 'and its row names the job (shared/agent-state.mjs)').toContainText(/job/i);
  rt.sendMessage(t.id, { text: '@runner please acknowledge' });
  await expect.poll(() => played.stdin.split('\n').filter(Boolean).length, { message: 'written into the running process' }).toBe(2);
  go(); // the CLI takes it (script lines 13 to 19), then reports the job (script lines 23 to 25) and exits
  const replies = () => app.store.items(t.id).filter((/** @type {any} */ i) => i.kind === 'agent');
  await expect.poll(() => replies().some((i) => /STEER-OK:PINEAPPLE-7/.test(i.text ?? '')), { message: 'the written message’s turn has its reply' }).toBe(true);
  // In the transcript: the page’s live region for screen readers can hold the same words for a moment.
  await expect(page.locator('#main').getByText('STEER-OK:PINEAPPLE-7', { exact: false }), 'and the room shows it').toBeVisible();
  await expect.poll(() => rt.running.executionOf(se.id), { message: 'the process exited after the job’s report' }).toBe(undefined);
  await expect.soft(ring, 'the ring once the process has gone').not.toHaveAttribute('state', 'background-wait');
  const texts = replies().map((i) => i.text ?? '');
  expect(
    texts.findIndex((x) => x.includes('STEER-OK')),
    'the written message’s reply comes before the job’s report',
  ).toBeLessThan(texts.length - 1);
});
