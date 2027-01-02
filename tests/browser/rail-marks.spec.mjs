// What the sidebar marks with a glyph rather than words (#2964): an agent waiting for its own job, the other
// projects that need the person, and the direct messages folded away.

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
/** What an agent that needs the person has. */
const ASK = { kind: 'block', itemId: 'it_ask', text: 'Which one?' };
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

// ── Other projects that need the person ─────────────────────────────────────────────────

/** A project elsewhere with this many agents that need the person. */
function needy(/** @type {string} */ name, /** @type {number} */ n) {
  const projectId = `pr_${name.toLowerCase()}`;
  app.store.emit('project', { id: projectId, name, folder: app.root });
  const ids = Array.from({ length: n }, (_, i) => app.rt.createPersona({ handle: `${name.toLowerCase()}-${i}`, backend: 'mock' }).id);
  const thread = app.rt.createThread({ projectId, title: `${name} work`, kind: 'room', personaIds: ids });
  const sessions = arrange.sessionsIn(app.rt, thread.id).map((/** @type {any} */ se) => se.id);
  for (const id of sessions) arrange.setSession(app.rt, id, { state: 'needs', needs: ASK });
  return sessions;
}

test('one other project that needs you is named; two share one line, whose count opens the places menu', async ({ page }) => {
  const atlas = needy('Atlas', 1);
  await open(page);
  const rail = page.locator('nav.rail');
  await expect(rail.getByRole('link', { name: 'Atlas · 1 needs you' })).toHaveAttribute('href', '#/p/pr_atlas');
  const borea = needy('Borea', 2);
  const line = rail.getByRole('button', { name: 'Other projects' });
  await expect(line).toHaveAccessibleName('Other projects 3 agents need you');
  await expect(rail.getByText('Atlas')).toHaveCount(0);
  await expect(line.locator('.badge.urgent')).toHaveText('3');
  // The count follows the agents, and the line is kept, with the focus on it.
  await line.focus();
  arrange.setSession(app.rt, borea[0], { state: 'idle', needs: null });
  await expect(line).toHaveAccessibleName('Other projects 2 agents need you');
  await expect(line).toBeFocused();
  await line.click();
  const menu = page.getByRole('menu', { name: 'Go to' });
  await expect(menu.getByRole('menuitem', { name: /Atlas/ })).toContainText('1 need you');
  const [at, from] = [await menu.boundingBox(), await line.boundingBox()];
  expect(Math.abs((at?.y ?? 0) - (from?.y ?? 0) - (from?.height ?? 0)), 'the menu is under the line').toBeLessThan(12);
  await page.keyboard.press('Escape');
  await expect(line).toBeFocused();
  await line.click();
  await menu.getByRole('menuitem', { name: /Borea/ }).click();
  await expect(page).toHaveURL(/#\/t\//);
  await expect(page.locator('.crumbs')).toContainText('Borea');
  for (const id of [...atlas, ...borea]) arrange.setSession(app.rt, id, { state: 'idle', needs: null });
});

// ── Direct messages folds ───────────────────────────────────────────────────────────────

test('Direct messages folds by a click alone, keeps the open one’s row, and is as it was left after a reload', async ({ page }) => {
  const direct = ['Notes', 'Invoices', 'Budget'].map((title, i) =>
    app.rt.createThread({ projectId: 'pr_here', title, personaIds: [app.rt.createPersona({ handle: `dm-${i}`, backend: 'mock' }).id] }),
  );
  const session = (/** @type {number} */ i) => arrange.agentIn(app.rt, direct[i].id, `dm-${i}`).id;
  const rowOf = (/** @type {number} */ i) => page.locator(`.rail a.row[data-thread="${direct[i].id}"]`);
  await open(page, direct[0].id);
  const heading = page.locator('.rail').getByRole('button', { name: /^Direct messages/ });
  await expect(heading, 'open to start with').toHaveAttribute('aria-expanded', 'true');
  await expect(heading).toHaveAccessibleName('Direct messages');
  await settled(page);
  const before = await heading.boundingBox();

  // By keyboard, and the focus stays on it.
  await heading.focus();
  await page.keyboard.press('Enter');
  await expect(heading).toHaveAttribute('aria-expanded', 'false');
  await expect(heading).toBeFocused();
  await expect(heading).toHaveAccessibleName('Direct messages 3');
  await expect(rowOf(0), 'the open conversation’s row stays').toBeVisible();
  await expect(rowOf(1)).toHaveCount(0);

  // One out of sight is unread, then another needs the person: the heading says so, where it was, and nothing unfolds.
  arrange.setSession(app.rt, session(2), { unread: 2 });
  await expect(heading).toHaveAccessibleName('Direct messages 3 2 unread');
  await expect(heading.locator('.badge')).toHaveText('2');
  arrange.setSession(app.rt, session(1), { state: 'needs', needs: ASK });
  await expect(heading).toHaveAccessibleName('Direct messages 3 needs you');
  await expect(heading.getByRole('img', { name: 'needs you' })).toBeVisible();
  await expect(rowOf(1)).toHaveCount(0);
  await settled(page);
  const after = await heading.boundingBox();
  expect([after?.y, after?.height]).toEqual([before?.y, before?.height]);

  await page.reload();
  await synced(page, app);
  await expect(heading, 'still folded').toHaveAttribute('aria-expanded', 'false');
  await open(page);
  await expect(heading, 'and in another conversation').toHaveAttribute('aria-expanded', 'false');
  await expect(rowOf(0)).toHaveCount(0);
  await heading.click();
  await expect(heading).toHaveAttribute('aria-expanded', 'true');
  await expect(heading).toHaveAccessibleName('Direct messages');
  for (const i of [0, 1, 2]) await expect(rowOf(i)).toBeVisible();
  await page.reload();
  await synced(page, app);
  await expect(heading, 'open again, and kept').toHaveAttribute('aria-expanded', 'true');
});
