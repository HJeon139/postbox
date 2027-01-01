// Dragging agents in a room’s Members list (app/js/agent-nesting.mjs, server/agent-nesting.mjs; designs/architecture/
// child-sessions.md, “Nesting in the Agents list”): in the main menu’s form for the room, drag a row onto another to nest
// it, a refused drop says why, and the zone under the list moves one out, a temporary agent made a room agent included.
// The sidebar’s Agents section shows where each is and drags nothing (#2687). The same by keyboard is Select’s More
// (tests/browser/member-select.spec.mjs).

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';
import { member, roomForm } from './room-form.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
let room;
let started = false;
/** Lets the temporary agent’s turn end. */
let finish = () => {};

test.beforeAll(async () => {
  app = await startPostbox('agent-nesting');
  const folder = tempDir('pb-agent-nesting-'); // not a repository: worktrees are tests/process/agent-nesting.test.mjs’s
  arrange.withAdapter(app.rt, {
    name: 'mock',
    async folderFor() {
      return folder;
    },
    async deliver(_session, _message, ctx) {
      if (ctx.persona.child || ctx.persona.handle === 'scout') {
        await new Promise((done) => {
          finish = () => done(undefined);
        });
        return ctx.text('Read it.');
      }
      if (started || ctx.persona.handle !== 'indexer') return ctx.text('Ok.');
      started = true;
      await ctx.tools.start_agent({ task: 'Read the design.' });
      return ctx.text('On it.');
    },
  });
  room = Object.values(app.store.state.threads).find((/** @type {any} */ t) => t.title === 'Index planning');
});
test.afterAll(() => {
  finish();
  return app?.stop();
});
failOnPageErrors(test);

/** An agent’s row in the sidebar’s Agents section, which shows where it is. */
const shown = (/** @type {import('@playwright/test').Page} */ page, /** @type {string} */ name) =>
  page.locator('.agents-sec li.agent-row').filter({ has: page.locator('.agent-btn b', { hasText: new RegExp(`^${name}$`) }) });
const hint = (/** @type {import('@playwright/test').Page} */ page) => roomForm(page).locator('.nest-hint');
const kind = (/** @type {import('@playwright/test').Page} */ page, /** @type {string} */ name) => member(page, name).locator('.member-kind');

/** A drag over its own row, then cancelled there: no hint at either point. @param {import('@playwright/test').Page} page */
async function dragOverItself(page) {
  const own = member(page, 'indexer');
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await own.boundingBox());
  const at = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  await own.dispatchEvent('dragstart', { dataTransfer, ...at });
  await own.dispatchEvent('dragover', { dataTransfer, ...at });
  await expect(hint(page), 'while it’s over itself').toBeHidden();
  await own.dispatchEvent('dragend', { dataTransfer, ...at }); // Escape, with the pointer still over its own row
  await expect(hint(page), 'once it’s cancelled').toBeHidden();
}

/** No drag grip: the owner asked for none (#2594). The row drags as it is, and Select’s More is the keyboard way. @param {import('@playwright/test').Page} page */
async function noGrip(page) {
  await expect(member(page, 'indexer')).toHaveAttribute('draggable', 'true');
  expect(await member(page, 'indexer').textContent(), 'no ⠿ in the row').not.toContain('⠿');
  await expect(roomForm(page).getByRole('option').filter({ hasText: 'person' }), 'a person’s row doesn’t drag').not.toHaveAttribute('draggable');
}

/** The sidebar’s Agents section drags nothing, and has no zone or hint of its own. @param {import('@playwright/test').Page} page */
async function paneDragsNothing(page) {
  await expect(page.locator('.agents-sec li.agent-row').first()).toBeVisible();
  await expect.soft(page.locator('.agents-sec [draggable="true"]')).toHaveCount(0);
  await expect.soft(page.locator('.agents-sec').locator('.nest-zone, .nest-hint')).toHaveCount(0);
}

/** A row dragged to the zone its drag shows under the list. @param {import('@playwright/test').Page} page @param {string} name */
async function dropInZone(page, name) {
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  await member(page, name).dispatchEvent('dragstart', { dataTransfer });
  const zone = roomForm(page).locator('.nest-zone');
  await expect(zone).toBeVisible();
  await zone.dispatchEvent('dragover', { dataTransfer });
  await zone.dispatchEvent('drop', { dataTransfer });
}

/** indexer dragged onto researcher, which is nested under it: refused, and nothing moves. @param {import('@playwright/test').Page} page */
async function refusedLoop(page) {
  await member(page, 'indexer').dragTo(member(page, 'researcher'));
  await expect(hint(page)).toHaveText('Can’t nest indexer under researcher, which is nested under it.');
  await expect(kind(page, 'indexer')).toHaveText('agent');
}

/** A drop on the temporary agent is refused, and says why until the next click. @param {import('@playwright/test').Page} page @param {string} name */
async function refusedOnTemporary(page, name) {
  await member(page, 'researcher').dragTo(member(page, name));
  await expect(hint(page)).toBeVisible();
  await expect(hint(page)).toHaveText(`Can’t nest researcher under ${name}: a temporary agent leaves the room, and researcher would go with it.`);
  await expect(kind(page, 'researcher')).toHaveText('agent, under @indexer');
  await roomForm(page).getByRole('heading', { name: 'Members' }).click();
  await expect(hint(page), 'gone at the next click').toBeHidden();
}

test('in the room’s Members list a row dragged onto another nests there, a refused drop says why, and the zone under the list moves one out', async ({
  page,
}) => {
  const indexer = arrange.agentIn(app.rt, room.id, 'indexer');
  await page.setViewportSize({ width: 1440, height: 900 }); // wide enough that the sidebar is open beside the room
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  app.rt.turnService.run(indexer.id, { kind: 'user', text: 'Go' });
  const child = () => Object.values(app.store.state.personas).find((/** @type {any} */ p) => p.child);
  await expect.poll(() => Boolean(child())).toBe(true);
  const name = /** @type {any} */ (child()).handle;
  await test.step('the sidebar’s Agents section drags nothing', () => paneDragsNothing(page));
  await page.locator('header.topbar #conversation-actions').click();
  await test.step('drag researcher onto indexer: it’s under it in the list, and in the sidebar', async () => {
    await member(page, 'researcher').dragTo(member(page, 'indexer'));
    await expect(kind(page, 'researcher')).toHaveText('agent, under @indexer');
    await expect(member(page, 'researcher')).toHaveClass(/\bunder-1\b/); // indented under it
    await expect(shown(page, 'researcher')).toHaveCSS('--depth', '1');
    await noGrip(page);
  });
  await test.step('a drag over its own row says nothing, during it and once it’s cancelled there', () => dragOverItself(page));
  await test.step('indexer dragged onto researcher, nested in it, is refused by the page: that would make a loop', () => refusedLoop(page));
  await test.step('a drop on the temporary agent is refused, and says why', () => refusedOnTemporary(page, name));
  await test.step('the temporary agent dropped in the zone under the list is a room agent, and no longer leaves', async () => {
    await dropInZone(page, name);
    await expect.poll(() => Boolean(child())).toBe(false);
    await expect(kind(page, name)).toHaveText('agent');
    await expect(shown(page, name).locator('.agent-model'), 'its row in the sidebar repaints as a room agent’s').toHaveText(' · mock');
    finish();
    await expect(member(page, name)).toBeVisible();
  });
  await test.step('researcher dropped in the zone moves back out to the top', async () => {
    await dropInZone(page, 'researcher');
    await expect(kind(page, 'researcher')).toHaveText('agent');
    await expect(shown(page, 'researcher')).toHaveCSS('--depth', '0');
  });
});
