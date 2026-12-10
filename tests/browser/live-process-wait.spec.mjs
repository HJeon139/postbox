// #1975, slice 2, part 2a (designs/508/1975-live-process.md): an agent whose turn ended at its result, while its
// Claude Code process still runs its background work, is free of a turn. A message to it enters the process only if a
// process started for it now would be the same one (2b, live-admit.mjs); this one can’t take it (it offers no admit), so
// the message waits behind it until it exits. So the person can see why, its ring says “Waiting on background work”, as
// #189’s ring does for a turn waiting on its work. When the process exits the ring lets go, and the message starts its
// turn. The live process is the server’s own record (Running.executions), set as live-process.mjs sets it.

import { expect, test } from '@playwright/test';
import { processGone, waitingOnProcess } from '../../server/live-process.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('live-process-wait', { demo: false });
  app.store.emit('project', { id: 'pr_live', name: 'Live', folder: app.root });
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

test('#1975 an agent whose process runs on past its turn shows it waits on background work, and a message to it waits', async ({ page }) => {
  const { rt } = app;
  const p = rt.createPersona({ handle: 'builder' });
  const t = rt.createThread({ projectId: 'pr_live', title: 'Live process', personaIds: [p.id] });
  const se = arrange.agentIn(rt, t.id);
  // Its turn has ended at its result, and its process runs on (live-process.mjs).
  const execution = rt.running.openExecution(se.id);
  execution.outlived = true;
  waitingOnProcess(rt, se.id, execution);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const ring = page.locator(`.rail pb-ring[data-session="${se.id}"]`).first();
  await expect.soft(ring, 'the ring’s state').toHaveAttribute('state', 'background-wait');
  await expect.soft(ring.locator('svg[role="img"]'), 'its label').toHaveAttribute('aria-label', /^builder: Waiting on background work, /);
  rt.sendMessage(t.id, { text: '@builder and then this' });
  await expect.poll(() => rt.turns.has(se.id), { message: 'no turn starts in the old process' }).toBe(false);
  await expect.poll(() => execution.held.length, { message: 'the message waits behind the process' }).toBe(1);
  // The process exits: the ring lets go, and the waiting message starts its turn.
  processGone(rt, se.id, execution);
  await expect.soft(ring, 'the ring once the process has gone').not.toHaveAttribute('state', 'background-wait');
  await expect
    .poll(() => rt.turns.has(se.id) || (rt.store.state.inbox[se.id] ?? []).some((e) => e.state === 'delivered'), {
      message: 'the waiting message started its turn',
    })
    .toBe(true);
});

test('#2182 Stop on an agent whose process runs on with no turn puts “Background work stopped by you” under its last reply', async ({ page }) => {
  const { rt } = app;
  const p = rt.createPersona({ handle: 'stopper' });
  const t = rt.createThread({ projectId: 'pr_live', title: 'Idle stop', personaIds: [p.id] });
  const se = arrange.agentIn(rt, t.id);
  // The turn the process outlived, and its reply, done.
  const reply = arrange.post(rt, t.id, {
    kind: 'agent',
    sessionId: se.id,
    personaId: se.personaId,
    handle: se.handle,
    turnId: 'turn_live',
    text: 'Started the job.',
    status: 'done',
  });
  const execution = rt.running.openExecution(se.id);
  execution.outlived = true;
  execution.lastTurn = { threadId: t.id, turnId: 'turn_live' };
  // What reaches the process: its stop ends it, as the CLI exits on Stop’s signal (live-stop.mjs).
  execution.control.stop = () => Promise.resolve().then(() => processGone(rt, se.id, execution, t.id));
  waitingOnProcess(rt, se.id, execution);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const item = page.locator(`#main .item[data-key="${reply.id}"]`);
  await expect(item).toContainText('Started the job.');
  await expect(item.locator('.stopped-tag')).toHaveCount(0);
  rt.stop(se.id, { by: 'you', jobs: 'stop' });
  await expect(item.locator('.stopped-tag'), 'once the process has exited').toHaveText(/^Background work stopped by you at /);
  await expect(item, 'the reply itself stays as it was').not.toContainText('Stopped by you at');
  // Anyone else’s stop isn’t credited to the person: a reason it knows is named, and one it doesn’t names no one.
  const at = Date.now();
  for (const [by, text] of [
    ['clock', /^Background work stopped at .+: its run clock reached its budget$/],
    ['hung', /^Background work stopped at \d{1,2}:\d{2}(?: [AP]M)?$/],
  ]) {
    rt.threads.patchItem(t.id, reply.id, { processStopped: { by, at } });
    await expect(item.locator('.stopped-tag'), by).toHaveText(text);
  }
});
