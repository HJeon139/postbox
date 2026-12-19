// The room line (#1746, designs/508/1746-waiting-states.md): twice a room went idle while its work still waited, and
// every agent read “idle”, as a finished room does. The top bar now says “Quiet”, “Stalled for N min: …” or
// “Waiting: …” beside the conversation’s title, the rail row says “waiting”, and an agent’s sidebar row says when it
// wakes itself.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('room-line');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);
test.use({ viewport: { width: 1280, height: 800 } });

const STEPS = [
  { id: 'a', label: 'Build', state: 'done' },
  { id: 'b', label: 'Test', state: 'stalled' },
  { id: 'c', label: 'Ship', state: 'pending' },
];

test('a room with open steps reads quiet, then stalled once nothing has run for 10 minutes, then waiting on a scheduled wake', async ({ page }) => {
  const { rt } = app;
  const planner = arrange.persona(rt, 'planner') ?? rt.createPersona({ handle: 'planner' });
  const t = rt.createThread({ projectId: Object.values(rt.store.state.projects)[0].id, title: 'Release', personaIds: [planner.id] });
  const [se] = arrange.sessionsIn(rt, t.id);
  const block = { id: 'plan', type: 'progress', version: 1, title: 'Release plan', fallback: 'Release plan', steps: STEPS };
  arrange.post(rt, t.id, { kind: 'block', sessionId: se.id, handle: se.handle, valid: true, block });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const line = page.locator(`.topbar [data-room-line="${t.id}"]`);
  const word = page.locator(`.rail a[href="#/t/${t.id}"] .state-word`);
  const actionsX = async () => (await page.locator('#conversation-actions').boundingBox())?.x;
  const titleW = () => page.locator('.crumbs > .title').evaluate((el) => el.getBoundingClientRect().width);
  let quietX;
  let quietTitleW;

  await test.step('just now, open steps read quiet', async () => {
    await expect(line).toHaveText('Quiet');
    await expect(word).toHaveText(' · idle');
    quietX = await actionsX();
    quietTitleW = await titleW();
  });

  await test.step('11 minutes on, with nothing run, the room reads stalled', async () => {
    await page.clock.setFixedTime(Date.now() + 11 * 60_000);
    // Any change to the room repaints it, as the minute’s tick would.
    arrange.setSession(rt, se.id, { finishedAt: Date.now() - 60_000 });
    await expect(line).toHaveText(/^Stalled for 1[01] min: nothing is running or scheduled, and 2 steps are open in ‘Release plan’$/);
    await expect(word).toHaveText(' · stalled');
    expect(await actionsX(), 'Manage room button stays put when the room line changes').toBe(quietX);
    expect(await titleW(), 'room line shortens before the title').toBeGreaterThanOrEqual((quietTitleW ?? 0) - 1);
  });

  await test.step('a scheduled wake reads waiting, in the top bar, the rail and the agent’s row', async () => {
    arrange.schedule(rt, se.id, { inMs: 3_600_000, note: 'check the release' });
    await expect(line).toHaveText(/^Waiting: planner wakes at /);
    await expect(word).toHaveText(' · waiting');
    await expect(page.locator(`#agent-row-${se.id} .wait-line`)).toHaveText(/^wakes itself at /);
    expect(await actionsX(), 'Manage room button stays put when waiting').toBe(quietX);
  });
});

test('nothing shows beside the title while the person is needed, since the top bar says so already', async ({ page }) => {
  const { rt } = app;
  const asker = arrange.persona(rt, 'asker') ?? rt.createPersona({ handle: 'asker' });
  const t = rt.createThread({ projectId: Object.values(rt.store.state.projects)[0].id, title: 'Asks', personaIds: [asker.id] });
  const [se] = arrange.sessionsIn(rt, t.id);
  arrange.setSession(rt, se.id, { state: 'needs' });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const line = page.locator(`.topbar [data-room-line="${t.id}"]`);
  await expect(line).toHaveAttribute('data-kind', 'needs');
  await expect(line).toBeHidden();
});

test('the rail row turns stalled as the 10 minutes pass, with no change to the room to repaint it', async ({ page }) => {
  const { rt } = app;
  const idler = arrange.persona(rt, 'idler') ?? rt.createPersona({ handle: 'idler' });
  const t = rt.createThread({ projectId: Object.values(rt.store.state.projects)[0].id, title: 'Untouched', personaIds: [idler.id] });
  const [se] = arrange.sessionsIn(rt, t.id);
  const block = { id: 'plan-2', type: 'progress', version: 1, title: 'Untouched plan', fallback: 'Untouched plan', steps: STEPS };
  arrange.post(rt, t.id, { kind: 'block', sessionId: se.id, handle: se.handle, valid: true, block });
  await page.clock.install({ time: Date.now() });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const line = page.locator(`.topbar [data-room-line="${t.id}"]`);
  const word = page.locator(`.rail a[href="#/t/${t.id}"] .state-word`);
  await expect(word).toHaveText(' · idle');
  // Only the page’s clock moves: the server sends nothing.
  await page.clock.fastForward('11:00');
  await expect(line).toHaveText(/^Stalled for 1[01] min: /);
  await expect(word).toHaveText(' · stalled');
});

test('open steps in a topic thread count as the room’s, in its line and its rail row', async ({ page }) => {
  const { rt } = app;
  const topical = arrange.persona(rt, 'topical') ?? rt.createPersona({ handle: 'topical' });
  const t = rt.createThread({ projectId: t0(rt), title: 'Topics', personaIds: [topical.id] });
  const [se] = arrange.sessionsIn(rt, t.id);
  const root = arrange.post(rt, t.id, { kind: 'agent', sessionId: se.id, handle: se.handle, text: 'Release' });
  const topic = arrange.putThread(rt, {
    id: `th_${t.id}_topic`,
    projectId: t.projectId,
    title: 'Release',
    kind: 'topic',
    parentId: t.id,
    rootItemId: root.id,
    members: [],
    queue: [],
    hops: 0,
    createdAt: Date.now(),
  });
  const block = { id: 'plan-3', type: 'progress', version: 1, title: 'Topic plan', fallback: 'Topic plan', steps: STEPS };
  arrange.post(rt, topic.id, { kind: 'block', sessionId: se.id, handle: se.handle, valid: true, block });
  await page.clock.install({ time: Date.now() + 11 * 60_000 });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await expect(page.locator(`.topbar [data-room-line="${t.id}"]`)).toHaveText(/^Stalled for 1[01] min: .* open in ‘Topic plan’$/);
  await expect(page.locator(`.rail a[href="#/t/${t.id}"] .state-word`)).toHaveText(' · stalled');
});

/** The first project’s id. @param {any} rt */
const t0 = (rt) => Object.values(rt.store.state.projects)[0].id;
