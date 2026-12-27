// Stop on an agent whose process runs on past its turn with a job asks about that process (#1975). If a new turn starts
// in the process while the question still shows, its answer stops nothing: the page sends back the turn the question
// was about, and the server finds a turn has run since (#2846).

import { expect, test } from '@playwright/test';
import { liveHooks, waitingOnProcess } from '../../server/live-process.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('stop-idle-ask', { demo: false });
  app.store.emit('project', { id: 'pr_idle', name: 'Idle', folder: app.root });
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

test('#2846 the idle Stop’s question, answered once a new turn runs in its process, stops nothing', async ({ page }) => {
  const { rt, store } = app;
  const p = rt.createPersona({ handle: 'idler' });
  const t = rt.createThread({ projectId: 'pr_idle', title: 'Idle ask', personaIds: [p.id] });
  const se = arrange.agentIn(rt, t.id);
  // Its turn ended at its result, and its process runs on with a job (live-process.mjs). What reaches it is recorded.
  const execution = rt.running.openExecution(se.id);
  execution.outlived = true;
  execution.asker = { id: 'turn_live', sessionId: se.id, threadId: t.id };
  const stops = /** @type {any[]} */ ([]);
  execution.control.stop = (/** @type {any[]} */ keep) => void stops.push(keep);
  arrange.setSession(rt, se.id, { jobs: [{ id: 'bgjob', label: 'Run the UAT', command: 'node uat.mjs', state: 'running' }] });
  waitingOnProcess(rt, se.id, execution);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const ask = page.locator('.stop-ask');
  await page.locator('.composer').getByRole('button', { name: 'Stop idler’s reply', exact: true }).click();
  await expect(ask).toHaveText(/@idler has 1 background job running\. Stop it too\?/);
  expect.soft(store.state.sessions[se.id].stopAsk?.idleAfter, 'it asks about the process after its last turn').toBe('turn_live');
  // The CLI opens a turn of its own in the same process, as for a job’s report, while the question still shows.
  const opened = liveHooks(rt, { sessionId: se.id, threadId: t.id }, execution, { adapter: null, persona: rt.persona(p.id) }).open();
  expect(arrange.running(rt, se.id), 'a new turn runs').toBe(true);
  await synced(page, app);
  await expect(ask, 'the question still shows while the agent is busy').toBeVisible();
  const sent = page.waitForRequest((r) => r.url().endsWith(`/api/sessions/${se.id}/stop`));
  await ask.getByRole('button', { name: 'Stop it too', exact: true }).click();
  expect.soft((await sent).postDataJSON(), 'the answer names what it asked about').toEqual({ jobs: 'stop', idleAfter: 'turn_live' });
  await expect(page.locator('#live'), 'the page says so').toHaveText('idler’s reply had already ended.');
  await expect(ask).toHaveCount(0);
  expect.soft(arrange.running(rt, se.id), 'the new turn runs on').toBe(true);
  expect.soft(stops, 'nothing reached the process').toEqual([]);
  expect.soft(execution.retiring, 'and it isn’t retiring').toBe(false);
  opened?.settle(undefined);
});
