// #1975, slice 2, part 2a (designs/508/1975-live-process.md): an agent whose turn ended at its result, while its
// Claude Code process still runs its background work, is free of a turn, but a message to it waits until the process
// exits (Running.busy). So the person can see why, its ring says “Waiting on background work”, as #189’s ring does for a
// turn waiting on its work, and the message isn’t taken. When the process exits the ring lets go, and the message
// starts its turn. The live process is the server’s own record (Running.executions), set as live-process.mjs sets it.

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
  await expect.poll(() => (rt.store.state.inbox[se.id] ?? []).some((e) => e.state === 'waiting'), { message: 'the message waits' }).toBe(true);
  // The process exits: the ring lets go, and the waiting message starts its turn.
  processGone(rt, se.id, execution);
  await expect.soft(ring, 'the ring once the process has gone').not.toHaveAttribute('state', 'background-wait');
  await expect.poll(() => (rt.store.state.inbox[se.id] ?? []).some((e) => e.state === 'waiting'), { message: 'the message was taken' }).toBe(false);
});
