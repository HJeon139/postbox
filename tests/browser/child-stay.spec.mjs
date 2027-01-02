// A temporary agent that stays after its result (server/child-stay.mjs; designs/architecture/child-sessions.md, “A child
// that stays”), as the page shows it: still under the agent that started it, its row saying since when it’s idle, with
// End in place of Stop, but not under the pointer or focus as a turn ends, which End then removes, and its line that it
// finished and stays for questions. After a day with no turn it leaves, and its line says so, in place (#2734).

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { failOnPageErrors, newestShown, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
let room;
let started = false;
/** What a staying child’s later turn waits for, when a test holds it. @type {Promise<void> | null} */
let held = null;

test.beforeAll(async () => {
  app = await startPostbox('child-stay');
  const folder = tempDir('pb-child-stay-'); // not a repository: worktrees are tests/process/child-stay.test.mjs’s
  arrange.withAdapter(app.rt, {
    name: 'mock',
    async folderFor() {
      return folder;
    },
    async deliver(_session, _message, ctx) {
      if (ctx.persona.child) {
        await held;
        return ctx.text('The design holds.');
      }
      if (started) return ctx.text('Thanks.'); // its result wakes the indexer, which starts no other
      started = true;
      await ctx.tools.start_agent({ task: 'Review the design, then stay for questions.', stay: true });
      return ctx.text('On it.');
    },
  });
  room = Object.values(app.store.state.threads).find((/** @type {any} */ t) => t.title === 'Index planning');
});
test.afterAll(() => app?.stop());
failOnPageErrors(test);

/** The texts of the items each thread has that it didn’t have before. @param {string[]} where @param {string[][]} before */
const addedTo = (where, before) =>
  where.map((id, n) =>
    app.store
      .items(id)
      .filter((/** @type {any} */ i) => !before[n].includes(i.id))
      .map((/** @type {any} */ i) => i.text),
  );

test('a staying child stays under its starter after its result, idle, and its line says it stays', async ({ page }) => {
  const indexer = arrange.agentIn(app.rt, room.id, 'indexer');
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  app.rt.turnService.run(indexer.id, { kind: 'user', text: 'Go' });
  const child = () => Object.values(app.store.state.personas).find((/** @type {any} */ p) => p.child?.resulted);
  await expect.poll(() => Boolean(child())).toBe(true);
  const name = /** @type {any} */ (child()).handle;
  const row = page.locator('.agents-sec li.agent-row.child').filter({ has: page.locator('.agent-btn b', { hasText: new RegExp(`^${name}$`) }) });
  await expect(row).toContainText(/Idle since \d/);
  // Whole at the sidebar’s width: a longer “Stays · idle since 9:14 AM” was cut to “Stays · idle sinc…”.
  expect(await row.locator('.wait-line').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  // Narrower, as agents nested deeper make it, the time wraps rather than being cut to “Idle since 7:10…”.
  await page.locator('.agents-sec').evaluate((e) => {
    /** @type {HTMLElement} */ (e).style.width = '170px';
  });
  expect(await row.locator('.wait-line').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await page.locator('.agents-sec').evaluate((e) => {
    /** @type {HTMLElement} */ (e).style.width = '';
  });
  // Idle, it has no turn to stop: its button ends it, and says so.
  await expect(row.getByRole('button', { name: `End ${name}` })).toHaveText('End');
  await page.locator('a.replies').last().click();
  await expect(page.locator('aside.sidepanel .sys-line').filter({ hasText: name })).toHaveText(`indexer started ${name} · finished, and stays for questions`);
});

test('its row’s Stop stays Stop under the pointer as its turn ends, in its place, and that click ends nothing', async ({ page }) => {
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  const child = /** @type {any} */ (Object.values(app.store.state.personas).find((/** @type {any} */ p) => p.child?.resulted));
  const row = page.locator('.agents-sec li.agent-row.child').filter({ has: page.locator('.agent-btn b', { hasText: new RegExp(`^${child.handle}$`) }) });
  let release = () => {};
  held = new Promise((done) => {
    release = () => done();
  });
  app.rt.sendMessage(room.id, { text: `@${child.handle} one more` });
  const button = row.locator('.child-stop');
  await expect(button).toHaveAccessibleName(`Stop ${child.handle}`);
  // A square, as the composer’s Stop is (#2964), in a target as large as End’s.
  await expect(button).toHaveText('');
  await expect(button).toHaveAttribute('title', `Stop ${child.handle}`);
  const square = await button.evaluate((e) => {
    const { width, height, backgroundColor } = getComputedStyle(e, '::before');
    return { width, height, drawn: backgroundColor !== 'rgba(0, 0, 0, 0)' };
  });
  expect(square).toEqual({ width: '9px', height: '9px', drawn: true });
  const before = await button.boundingBox();
  expect(Math.min(before?.width ?? 0, before?.height ?? 0)).toBeGreaterThanOrEqual(24);
  await button.hover();
  release();
  await expect(row).toContainText(/Idle since \d/);
  await expect(button).toHaveAccessibleName(`Stop ${child.handle}`);
  await expect(button, 'still the square').toHaveClass(/\bstop\b/);
  expect(await button.boundingBox(), 'in its place, as wide').toEqual(before);
  await button.click();
  await page.mouse.move(0, 0);
  await expect(button).toHaveAccessibleName(`End ${child.handle}`);
  await expect(button, 'End is a word: it’s another action').toHaveText('End');
  expect(await button.boundingBox(), 'in the same place, as large').toEqual(before);
  expect(app.store.state.personas[child.id]?.child, 'it stays').toBeTruthy();
});

test('with focus its Stop stays Stop as its turn ends, and Enter ends nothing; then End removes its row, and focus goes to its starter’s', async ({ page }) => {
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  const child = /** @type {any} */ (Object.values(app.store.state.personas).find((/** @type {any} */ p) => p.child?.resulted));
  const row = page.locator('.agents-sec li.agent-row.child').filter({ has: page.locator('.agent-btn b', { hasText: new RegExp(`^${child.handle}$`) }) });
  let release = () => {};
  held = new Promise((done) => {
    release = () => done();
  });
  app.rt.sendMessage(room.id, { text: `@${child.handle} and one more` });
  const button = row.locator('.child-stop');
  await expect(button).toHaveAccessibleName(`Stop ${child.handle}`);
  await page.keyboard.press('Shift'); // the keyboard’s focus, as Tab gives it
  await button.focus();
  expect(await button.evaluate((e) => e.matches(':focus-visible'))).toBe(true);
  release();
  await expect(row).toContainText(/Idle since \d/);
  await expect(button).toHaveAccessibleName(`Stop ${child.handle}`);
  await expect(button, 'still the square').toHaveClass(/\bstop\b/);
  await page.keyboard.press('Enter');
  await expect(button).not.toHaveAttribute('aria-busy', 'true'); // answered
  await expect(button, 'a Stop by keyboard leaves the focus on it').toBeFocused();
  await button.evaluate((e) => /** @type {HTMLElement} */ (e).blur());
  await expect(button).toHaveAccessibleName(`End ${child.handle}`);
  expect(app.store.state.personas[child.id]?.child, 'Enter on the Stop it showed ended nothing').toBeTruthy();
  // End by keyboard: focus goes to its starter’s row, not to the page, as its own row leaves.
  await button.focus();
  // Its row can leave before End is answered, as it does here: its starter is read at the press.
  await page.route('**/api/sessions/*/stop', async (route) => {
    const response = await route.fetch();
    await expect(row).toHaveCount(0);
    await route.fulfill({ response });
  });
  await page.keyboard.press('Enter');
  await expect(row).toHaveCount(0);
  const starter = page.locator('.agents-sec li.agent-row').filter({ has: page.locator(`#agent-row-${child.child.by}`) });
  await expect(starter).toBeFocused();
  // Its row, not its name: a second Enter opens no persona sheet.
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => Boolean(app.store.state.personas[child.id])).toBe(false);
});

test('after a day with no turn its row leaves, its line says why in place, and the conversation gains nothing', async ({ page }) => {
  started = false; // the indexer starts another, as the one before has left
  held = null;
  const indexer = arrange.agentIn(app.rt, room.id, 'indexer');
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  // The indexer’s answers to results, wherever they post: its turn for this one is over before the day ends.
  const thanks = () =>
    Object.values(app.store.state.threads)
      .flatMap((/** @type {any} */ t) => app.store.items(t.id))
      .filter((/** @type {any} */ i) => i.text === 'Thanks.').length;
  const thanked = thanks();
  app.rt.turnService.run(indexer.id, { kind: 'user', text: 'Go' });
  const child = () => /** @type {any} */ (Object.values(app.store.state.personas).find((/** @type {any} */ p) => p.child?.resulted));
  await expect.poll(() => Boolean(child())).toBe(true);
  const { handle: name, id: personaId, child: record } = child();
  const where = [room.id, record.topicId].filter(Boolean);
  await expect.poll(() => thanks() > thanked && !arrange.running(app.rt, indexer.id)).toBe(true);
  const row = page.locator('.agents-sec li.agent-row.child').filter({ has: page.locator('.agent-btn b', { hasText: new RegExp(`^${name}$`) }) });
  await expect(row).toContainText(/Idle since \d/);
  const ids = () => where.map((id) => app.store.items(id).map((/** @type {any} */ i) => i.id));
  const before = ids();
  const se = /** @type {any} */ (Object.values(app.store.state.sessions).find((/** @type {any} */ s) => s.personaId === personaId));
  arrange.idleDayOver(app.rt, se.id);
  await expect(row).toHaveCount(0);
  await expect.poll(() => Boolean(app.store.state.personas[personaId])).toBe(false);
  const line = page.locator('aside.sidepanel .sys-line').filter({ hasText: name });
  await page.locator('a.replies').last().click();
  await expect(line).toHaveText(`indexer started ${name} · left after a day with no turn`);
  await expect(page.locator('.agents-sec')).not.toContainText('needs you');
  // Its starter is told at its next turn, not woken: the person’s message starts that turn. What the close sets off in
  // order, a wake or an item of a turn, lands before that turn’s answer, so the items are compared after it, not at once.
  const ask = '@indexer anything new?';
  await page.locator('#composer-input').fill(ask);
  await page.locator('#composer-input').press('Enter');
  await expect.poll(() => thanks()).toBe(thanked + 2);
  await newestShown(page, app, room.id);
  const inbox = app.rt.delivery.inbox(indexer.id);
  const told = inbox.find((/** @type {any} */ e) => e.from === name && e.source === 'notice');
  const asked = inbox.find((/** @type {any} */ e) => e.itemId && app.store.items(room.id).find((/** @type {any} */ i) => i.id === e.itemId)?.text === ask);
  expect(asked?.takenBy, 'the person’s message started a turn').toBeTruthy();
  expect(told?.takenBy, 'the notice that it left is taken by that turn: no wake took it before').toBe(asked?.takenBy);
  // A fresh page reads the line as the close stored it, not only as its live patch drew it.
  await page.reload();
  await synced(page, app);
  await page.locator('a.replies').last().click();
  await expect(line).toHaveText(`indexer started ${name} · left after a day with no turn`);
  // #2406: nothing else on the page moves, so the line changed where it was, and nothing was added beside it.
  expect(addedTo(where, before), 'only the person’s message and its answer added to the conversation or its thread').toEqual([[ask, 'Thanks.'], []]);
});
