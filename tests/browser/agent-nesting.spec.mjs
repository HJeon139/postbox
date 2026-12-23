// Moving agents in a room’s Agents list (app/js/agent-nesting.mjs, server/agent-nesting.mjs; designs/architecture/
// child-sessions.md, “Nesting in the Agents list”): drag a row onto another to nest it, a refused drop says why, and
// Select’s bar, one row at the sidebar’s width, does the same by keyboard, a temporary agent made a room agent included.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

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

const rowOf = (/** @type {import('@playwright/test').Page} */ page, /** @type {string} */ name) =>
  page.locator('.agents-sec li.agent-row').filter({ has: page.locator('.agent-btn b', { hasText: new RegExp(`^${name}$`) }) });

/** Select on, by keyboard, and the temporary agent picked with Space: the bar is one row, with nothing in it cut. @param {import('@playwright/test').Page} page @param {string} name */
async function selectByKeyboard(page, name) {
  const sec = page.locator('.agents-sec');
  const select = sec.getByRole('button', { name: 'Select' });
  await select.focus();
  await page.keyboard.press('Enter');
  await expect(sec.getByRole('button', { name: 'Done' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('checkbox', { name: `Select ${name}` }).focus();
  await page.keyboard.press('Space');
  const bar = page.getByRole('toolbar', { name: 'Selected agents' });
  await expect(bar.locator('.nest-count')).toHaveText('1 selected'); // “1”, and “selected” for a screen reader
  // Nothing in it is cut: “1 selected” as text was cut to “1 select…” at this width.
  for (const part of await bar.locator('> *').all()) expect(await part.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  // One row: every part’s middle within a pixel or two of the others’, text and buttons alike.
  const middles = await bar.locator('> *').evaluateAll((els) => els.map((e) => (e.getBoundingClientRect().top + e.getBoundingClientRect().bottom) / 2));
  expect(Math.max(...middles) - Math.min(...middles), `one row: ${middles}`).toBeLessThan(3);
  expect(await bar.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
}

/** A drag over its own row, then cancelled there: no hint at either point. @param {import('@playwright/test').Page} page */
async function dragOverItself(page) {
  const own = rowOf(page, 'indexer');
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await own.boundingBox());
  const at = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  await own.dispatchEvent('dragstart', { dataTransfer, ...at });
  await own.dispatchEvent('dragover', { dataTransfer, ...at });
  await expect(page.locator('.nest-hint'), 'while it’s over itself').toBeHidden();
  await own.dispatchEvent('dragend', { dataTransfer, ...at }); // Escape, with the pointer still over its own row
  await expect(page.locator('.nest-hint'), 'once it’s cancelled').toBeHidden();
}

/** The indexer’s grip is whole in the rail’s gutter, before its row. @param {import('@playwright/test').Page} page */
async function gripInGutter(page) {
  // Whole in the rail’s gutter, at the top level too: at -11 px only one column of its dots showed at the rail’s edge.
  const grip = await rowOf(page, 'indexer')
    .locator('.nest-grip')
    .evaluate((g) => {
      const [b, rail] = [g.getBoundingClientRect(), /** @type {Element} */ (g.closest('.rail')).getBoundingClientRect()];
      return { inRail: b.left >= rail.left, beforeRow: b.right <= /** @type {Element} */ (g.parentElement).getBoundingClientRect().left };
    });
  expect(grip).toEqual({ inRail: true, beforeRow: true });
}

/** indexer dragged onto researcher, which is nested under it: refused, and nothing moves. @param {import('@playwright/test').Page} page */
async function refusedLoop(page) {
  await rowOf(page, 'indexer').locator('.agent-line').dragTo(rowOf(page, 'researcher').locator('.agent-line'));
  await expect(page.locator('.nest-hint')).toHaveText('Can’t nest indexer under researcher, which is nested under it.');
  await expect(rowOf(page, 'indexer')).toHaveCSS('--depth', '0');
}

test('a row dragged onto another nests there; a drop on a temporary agent is refused with why; Select’s bar does it by keyboard', async ({ page }) => {
  const indexer = arrange.agentIn(app.rt, room.id, 'indexer');
  await page.setViewportSize({ width: 1440, height: 900 }); // wide enough that the sidebar is open beside the room
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  const researcher = rowOf(page, 'researcher');
  await test.step('drag researcher onto indexer', async () => {
    await researcher.locator('.agent-line').dragTo(rowOf(page, 'indexer').locator('.agent-line'));
    await expect(researcher).toHaveClass(/\bchild\b/); // indented under it
    await expect(researcher).toHaveCSS('--depth', '1');
    await expect(rowOf(page, 'indexer').locator('.nest-grip'), 'a row says it drags').toBeVisible();
    await gripInGutter(page);
  });
  await test.step('a drag over its own row says nothing, during it and once it’s cancelled there', () => dragOverItself(page));
  await test.step('indexer dragged onto researcher, nested in it, is refused by the page: that would make a loop', () => refusedLoop(page));
  app.rt.turnService.run(indexer.id, { kind: 'user', text: 'Go' });
  const child = () => Object.values(app.store.state.personas).find((/** @type {any} */ p) => p.child);
  await expect.poll(() => Boolean(child())).toBe(true);
  const name = /** @type {any} */ (child()).handle;
  await test.step('a drop on the temporary agent is refused, and says why', async () => {
    await researcher.locator('.agent-line').dragTo(rowOf(page, name).locator('.agent-line'));
    await expect(page.locator('.nest-hint')).toBeVisible();
    await expect(page.locator('.nest-hint')).toHaveText(
      `Can’t nest researcher under ${name}: a temporary agent leaves the room, and researcher would go with it.`,
    );
    await expect(researcher).toHaveCSS('--depth', '1');
    await page.locator('.agents-sec h2').click();
    await expect(page.locator('.nest-hint'), 'gone at the next click').toBeHidden();
  });
  await test.step('Select, by keyboard: its bar is one row at the sidebar’s width, nothing in it cut', () => selectByKeyboard(page, name));
  await test.step('More › Make room agent: it keeps its row, at the top, and no longer leaves', async () => {
    await page.getByRole('toolbar', { name: 'Selected agents' }).getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: /Make room agent/ }).click();
    await expect.poll(() => Boolean(child())).toBe(false);
    await expect(rowOf(page, name)).toHaveCSS('--depth', '0');
    await expect(rowOf(page, name).locator('.agent-model'), 'its row repaints as a room agent’s').toHaveText(' · mock');
    finish();
    await expect(rowOf(page, name)).toBeVisible();
  });
  await test.step('More › Nest under… › The top of the list moves researcher back', async () => {
    const bar = page.getByRole('toolbar', { name: 'Selected agents' });
    await page.getByRole('checkbox', { name: `Select ${name}` }).click(); // off
    await page.getByRole('checkbox', { name: 'Select indexer' }).click();
    await page.getByRole('checkbox', { name: `Select ${name}` }).click({ modifiers: ['Shift'] });
    await expect(bar.locator('.nest-count'), 'Shift-click picks the run between').toHaveText('3 selected');
    await page.getByRole('checkbox', { name: 'Select indexer' }).click();
    await page.getByRole('checkbox', { name: `Select ${name}` }).click();
    await expect(bar.locator('.nest-count')).toHaveText('1 selected');
    await page.getByRole('toolbar', { name: 'Selected agents' }).getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: /Nest under/ }).click();
    await page.getByRole('menuitem', { name: 'The top of the list' }).click();
    await expect(researcher).toHaveCSS('--depth', '0');
  });
});
