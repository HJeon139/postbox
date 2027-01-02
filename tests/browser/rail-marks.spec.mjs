// What the sidebar marks with a glyph rather than words (#2964): an agent waiting for its own job.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, settled, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
/** @type {any} */
let room;
test.beforeAll(async () => {
  app = await startPostbox('rail-marks', { demo: false });
  app.store.emit('project', { id: 'pr_here', name: 'Here', folder: app.root });
  const team = ['planner', 'builder', 'reviewer', 'tester'].map((handle) => app.rt.createPersona({ handle, backend: 'mock' }));
  room = app.rt.createThread({ projectId: 'pr_here', title: 'Ship the importer', kind: 'room', personaIds: team.map((p) => p.id) });
});
test.afterAll(() => app?.stop());
failOnPageErrors(test);
test.use({ viewport: { width: 1280, height: 800 } });

const open = async (/** @type {any} */ page, threadId = room.id) => {
  await page.goto(`${app.origin}/#/t/${threadId}`);
  await synced(page, app);
};
const agent = (/** @type {string} */ handle) => arrange.agentIn(app.rt, room.id, handle);

// ── An agent waiting for its own background job ─────────────────────────────────────────

const JOB = [{ id: 'j1', state: 'running', label: 'npm test', startedAt: 1 }];

test('an agent waiting for its own job has a clock at the end of its row, which a screen reader hears once', async ({ page }) => {
  const tester = agent('tester');
  await open(page);
  const button = page.locator(`#agent-row-${tester.id}`);
  const line = page.locator('.agent-line').filter({ has: button });
  await settled(page);
  const before = await line.boundingBox();
  arrange.setSession(app.rt, tester.id, { jobs: JOB });
  const clock = line.locator('.i-clock');
  await expect(clock).toBeVisible();
  await expect(clock).toHaveAttribute('title', 'waiting on a job: npm test');
  await expect(button).toHaveAccessibleName(/^(?!.*waiting.*waiting).*waiting on a job: npm test/);
  await settled(page);
  expect(await line.boundingBox(), 'the row keeps its place and height').toEqual(before);
  const [row, at] = [await button.boundingBox(), await clock.boundingBox()];
  expect((row?.x ?? 0) + (row?.width ?? 0) - (at?.x ?? 0) - (at?.width ?? 0), 'at the end of the row').toBeLessThan(12);
  await expect(page.locator('.agents-sec .i-clock'), 'and no other agent has one').toHaveCount(1);
  arrange.setSession(app.rt, tester.id, { jobs: [] });
  await expect(clock).toHaveCount(0);
});

test('the clock moves no button of a temporary agent’s row, and is over neither its Stop nor its queue', async ({ page }) => {
  const child = app.rt.createPersona({ handle: 'a-helper-of-a-long-name', backend: 'mock' });
  const starter = /** @type {any} */ (arrange.persona(app.rt, 'builder'));
  const here = app.rt.createThread({ projectId: 'pr_here', title: 'With a helper', kind: 'room', personaIds: [starter.id, child.id] });
  const [by, id] = ['builder', child.handle].map((handle) => arrange.agentIn(app.rt, here.id, handle).id);
  app.store.emit('persona', { ...app.store.state.personas[child.id], backend: 'antigravity-cli', model: 'gemini-4-hydrogen-xhigh', child: { by, level: 1 } });
  const entry = { id: 'en-clock', sessionId: id, threadId: here.id, from: 'builder', source: 'mention', itemId: 'it-clock', state: 'waiting', at: 1 };
  app.store.emit('entry.add', { sessionId: id, entry });
  await open(page, here.id);
  const line = page.locator('.agent-line').filter({ has: page.locator(`#agent-row-${id}`) });
  const boxes = async () => {
    await settled(page);
    return Promise.all([line, line.locator('.child-stop'), line.locator('.agent-queue-button')].map((x) => x.boundingBox()));
  };
  await expect(line.locator('.agent-queue-button')).toBeVisible();
  const before = await boxes();
  arrange.setSession(app.rt, id, { jobs: JOB });
  await expect(line.locator('.i-clock')).toBeVisible();
  expect(await boxes()).toEqual(before);
  const at = await line.locator('.i-clock').boundingBox();
  expect((at?.x ?? 0) + (at?.width ?? 0)).toBeLessThanOrEqual(before[1]?.x ?? 0);
});
