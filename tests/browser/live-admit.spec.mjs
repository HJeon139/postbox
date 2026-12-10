// #1975, slice 2, part 2b-i (designs/508/1975-live-process.md, “Which message enters a live process”): a message to an
// agent whose Claude Code process runs on past its turn, with its background job, enters that process when a process
// started for it now would be the same one. Between turns the agent reads as free, with its job running, since a message
// can enter; its reply arrives in the room while the job still runs, and the job’s own report comes after it. The CLI is a stand-in that plays delivery-routes’ scenarioa-prime-framing1-plain-postresult
// (2.1.296), held after the first result (line 12) until the test lets it go on: the written message’s turn (13 to
// 19, its reply “STEER-OK:PINEAPPLE-7 acknowledged.”), then the job’s report (23 to 25). Its kill is a fake.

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
  app.rt.adapters.register(new ClaudeCodeAdapter({ bin: 'claude', workRoot: app.root, spawnImpl, kill, listProcesses: async () => [] }));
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
  go(); // the CLI takes it (13 to 19), then reports the job (23 to 25) and exits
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
