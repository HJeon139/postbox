// The Stop question’s row stays while the agent is busy, and isn’t rebuilt when the question changes. A row made for
// the idle Stop’s question must still answer the question asked last: after a new turn starts in the process and Stop
// asks about that turn, “Stop it too” stops it (#2846; found in #2857’s review, the stale row).

import { expect, test } from '@playwright/test';
import { liveHooks, waitingOnProcess } from '../../server/live-process.mjs';
import * as arrange from '../arrange.mjs';
import { holdEvent, holdStreamEvents, releaseEvent } from './hold-threads.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('stop-idle-ask-stale', { demo: false });
  app.store.emit('project', { id: 'pr_idle', name: 'Idle', folder: app.root });
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

/** An agent idle, its process running on past its last turn with a job (live-process.mjs). @param {string} handle */
function idleWithJob(handle) {
  const { rt } = app;
  const p = rt.createPersona({ handle });
  const t = rt.createThread({ projectId: 'pr_idle', title: `Idle ask ${handle}`, personaIds: [p.id] });
  const se = arrange.agentIn(rt, t.id);
  const execution = rt.running.openExecution(se.id);
  execution.outlived = true;
  execution.asker = { id: `turn_${handle}`, sessionId: se.id, threadId: t.id };
  execution.control.stop = () => {};
  arrange.setSession(rt, se.id, { jobs: [{ id: `job_${handle}`, label: 'Run the UAT', command: 'node uat.mjs', state: 'running' }] });
  waitingOnProcess(rt, se.id, execution);
  /** The CLI opens a turn of its own in the same process, as for a job’s report. */
  const newTurn = () => liveHooks(rt, { sessionId: se.id, threadId: t.id }, execution, { adapter: null, persona: rt.persona(p.id) }).open();
  return { t, se, newTurn };
}

/** @param {import('@playwright/test').Page} page @param {string} handle */
const stopButton = (page, handle) => page.locator('.composer').getByRole('button', { name: `Stop ${handle}’s reply`, exact: true });

/** The row’s “Stop it too”, and what it sent. @param {import('@playwright/test').Page} page @param {string} sessionId */
async function stopItToo(page, sessionId) {
  const sent = page.waitForRequest((r) => r.url().endsWith(`/api/sessions/${sessionId}/stop`));
  await page.locator('.stop-ask').getByRole('button', { name: 'Stop it too', exact: true }).click();
  return (await sent).postDataJSON();
}

/** @param {string} sessionId */
const turnRuns = (sessionId) => arrange.running(app.rt, sessionId) && !app.rt.turns.get(sessionId)?.closed;

test('#2846 the idle question’s row, after Stop asks about a new turn, stops that turn', async ({ page }) => {
  const { rt, store } = app;
  const { t, se, newTurn } = idleWithJob('idler');
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await stopButton(page, 'idler').click();
  await expect(page.locator('.stop-ask')).toHaveText(/@idler has 1 background job running\. Stop it too\?/);
  const opened = newTurn();
  const turnId = rt.turns.get(se.id).id;
  await synced(page, app);
  // The person presses Stop again, on the new turn: it asks about that turn, and the row from before stays.
  await stopButton(page, 'idler').click();
  await expect.poll(() => store.state.sessions[se.id].stopAsk?.turnId, { message: 'Stop asks about the new turn' }).toBe(turnId);
  await synced(page, app);
  expect(await stopItToo(page, se.id), 'the row answers the question asked last').toEqual({ jobs: 'stop', turnId });
  await expect.poll(() => turnRuns(se.id), { message: 'the person’s answer stops the new turn' }).toBe(false);
  opened?.settle(undefined);
});

test('#2846 on another page, the idle question’s row answers the question asked last', async ({ page }) => {
  const { rt, store } = app;
  const { t, se, newTurn } = idleWithJob('other');
  const other = await page.context().newPage();
  for (const p of [page, other]) {
    await p.goto(`${app.origin}/#/t/${t.id}`);
    await synced(p, app);
  }
  await stopButton(page, 'other').click();
  await expect(other.locator('.stop-ask'), 'the other page shows the idle question').toHaveText(/Stop it too\?/);
  const opened = newTurn();
  const turnId = rt.turns.get(se.id).id;
  await synced(page, app);
  await stopButton(page, 'other').click();
  await expect.poll(() => store.state.sessions[se.id].stopAsk?.turnId, { message: 'Stop asks about the new turn' }).toBe(turnId);
  await synced(other, app);
  expect(await stopItToo(other, se.id), 'the other page’s row answers the new question').toEqual({ jobs: 'stop', turnId });
  await expect.poll(() => turnRuns(se.id), { message: 'the answer stops the new turn' }).toBe(false);
  await other.close();
  opened?.settle(undefined);
});

test('#2846 the row clicked before the second Stop’s session event lands answers that Stop’s question', async ({ page }) => {
  const { rt } = app;
  await holdStreamEvents(page);
  const { t, se, newTurn } = idleWithJob('early');
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await stopButton(page, 'early').click();
  await expect(page.locator('.stop-ask')).toHaveText(/Stop it too\?/);
  await synced(page, app);
  const opened = newTurn();
  const turnId = rt.turns.get(se.id).id;
  await synced(page, app);
  // Stop again, on the new turn, with its session event late, as a busy computer can make it.
  await holdEvent(page, 'session.patch');
  const answered = page.waitForResponse((r) => r.url().endsWith(`/api/sessions/${se.id}/stop`));
  await stopButton(page, 'early').click();
  await answered;
  const held = await page.evaluate((id) => import('/app/js/client.mjs').then(({ S }) => S().sessions[id]?.stopAsk?.idleAfter), se.id);
  expect(held, 'the page’s copy of the session still holds the idle question').toBe('turn_early');
  expect(await stopItToo(page, se.id), 'the row answers the question this page’s Stop just got').toEqual({ jobs: 'stop', turnId });
  await releaseEvent(page, 'session.patch');
  await expect.poll(() => turnRuns(se.id), { message: 'the person’s answer stops the new turn' }).toBe(false);
  opened?.settle(undefined);
});
