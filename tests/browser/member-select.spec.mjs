// #2687: the sidebar’s Agents section only shows the agents. Selecting several and acting on them at once is in the
// room’s Members list, in the main menu’s form for the room (app/js/member-select.mjs, app/js/pick-many.mjs): Select
// turns on a box on each agent’s row, and the bar has Stop, Remove and More, whose menu has Nest under… and Make room
// agent, each by keyboard as by pointer. A scripted backend plays the agents.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { failOnPageErrors, focusIs, startPostbox, synced } from './postbox.mjs';
import { member, members, roomForm } from './room-form.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
/** @type {any} */
let room;
/** The turns the scripted agents hold open, by handle, until a Stop aborts them. @type {Set<string>} */
const atWork = new Set();

test.beforeAll(async () => {
  app = await startPostbox('member-select');
  const folder = tempDir('pb-member-select-'); // not a repository: worktrees are tests/process/agent-nesting.test.mjs’s
  arrange.withAdapter(app.rt, {
    name: 'mock',
    async folderFor() {
      return folder;
    },
    async deliver(_session, message, ctx) {
      const { child, handle } = ctx.persona;
      if (message.kind === 'notice') return ctx.text('Thanks.');
      if (handle === 'indexer') {
        await ctx.tools.start_agent({ task: 'Read the design.' });
        return ctx.text('On it.');
      }
      // A temporary agent, and anyone told to work, holds its turn until it’s stopped.
      if (!child && message.text !== 'Work') return ctx.text('Ok.');
      atWork.add(handle);
      await new Promise((_done, stop) => ctx.signal.addEventListener('abort', () => stop(ctx.signal.reason)));
    },
  });
  const { rt } = app;
  const projectId = Object.values(rt.store.state.projects)[0].id;
  const personaIds = ['indexer', 'librarian', 'researcher', 'critic'].map((handle) => arrange.persona(rt, handle).id);
  room = rt.createThread({ projectId, title: 'Shelving', personaIds });
});
test.afterAll(async () => {
  // The turns the scripted agents still hold end first, or the stop would wait on them.
  for (const se of arrange.sessionsIn(app.rt, room.id)) if (arrange.running(app.rt, se.id)) arrange.stopTurn(app.rt, se.id);
  await app?.stop();
});
failOnPageErrors(test);

const child = () => /** @type {any} */ (Object.values(app.store.state.personas).find((/** @type {any} */ p) => p.child));
const agent = (/** @type {string} */ handle) => arrange.agentIn(app.rt, room.id, handle);
const bar = (/** @type {import('@playwright/test').Page} */ page) => roomForm(page).getByRole('toolbar', { name: 'Members of Shelving: actions' });
const act = (/** @type {import('@playwright/test').Page} */ page, /** @type {string} */ name) =>
  bar(page).getByRole('button', { name: new RegExp(`^${name} `) });
const count = (/** @type {import('@playwright/test').Page} */ page) => bar(page).locator('.pick-count');
const kind = (/** @type {import('@playwright/test').Page} */ page, /** @type {string} */ handle) => member(page, handle).locator('.member-kind');

/** The sidebar’s section has nothing that selects or changes its agents but what it had before Select. @param {import('@playwright/test').Page} page */
async function paneOnlyShows(page) {
  const pane = page.locator('.rail section.agents-sec');
  await expect(pane.locator('li.agent-row')).toHaveCount(5); // the four agents, and @indexer’s temporary agent
  await expect.soft(pane.getByRole('button', { name: /^(Select|Done|Remove|More)\b/ })).toHaveCount(0);
  await expect.soft(pane.getByRole('checkbox')).toHaveCount(0);
  await expect.soft(pane.getByRole('toolbar')).toHaveCount(0);
  await expect.soft(pane.locator('[draggable="true"]'), 'no row drags').toHaveCount(0);
  await expect.soft(pane.getByRole('button', { name: 'Manage this conversation’s members' }), 'the way to the menu').toBeVisible();
  await expect.soft(pane.getByRole('button', { name: /^Stop / }), 'a temporary agent’s own Stop').toHaveCount(1);
}

/** Select, by keyboard: focus stays on the button, the list takes several, and nothing acts while none is checked. @param {import('@playwright/test').Page} page */
async function selectByKeyboard(page) {
  await expect(members(page)).not.toHaveAttribute('aria-multiselectable');
  await bar(page).getByRole('button', { name: 'Select members' }).focus();
  await page.keyboard.press('Enter');
  await focusIs(page, 'button: Done selecting members');
  await expect(members(page)).toHaveAttribute('aria-multiselectable', 'true');
  await expect(count(page)).toHaveText('0 selected');
  for (const name of ['Stop', 'Remove', 'More']) {
    await expect.soft(act(page, name)).toHaveAttribute('aria-disabled', 'true');
    await expect.soft(act(page, name)).toHaveAttribute('aria-description', 'Select an agent first.');
  }
  // A person is in every room: its row has no box, and a click checks nothing.
  const person = members(page).getByRole('option').filter({ hasText: 'person' });
  await expect(person).toHaveAttribute('aria-disabled', 'true');
  await person.click({ force: true }); // a real click: Playwright waits out a disabled option otherwise
  await expect(person).toHaveAttribute('aria-selected', 'false');
  await expect(count(page)).toHaveText('0 selected');
}

/** Checks a row with Space, from the keyboard’s place in the list. @param {import('@playwright/test').Page} page @param {string} handle */
async function checkBySpace(page, handle) {
  await member(page, handle).focus();
  await page.keyboard.press('Space');
  await expect(member(page, handle)).toHaveAttribute('aria-selected', 'true');
}

/** Picks an entry of More’s menu, by keyboard. @param {import('@playwright/test').Page} page @param {(string | RegExp)[]} path */
async function more(page, ...path) {
  await act(page, 'More').focus();
  await page.keyboard.press('Enter');
  for (const name of path) {
    await page.getByRole('menuitem', { name }).focus();
    await page.keyboard.press('Enter');
  }
}

/** More › Make room agent, on the temporary agent checked with Space. @param {import('@playwright/test').Page} page @param {string} name */
async function makeRoomAgent(page, name) {
  await checkBySpace(page, name);
  await expect(count(page)).toHaveText('1 selected');
  await more(page, /Make room agent/);
  await expect.poll(() => Boolean(child())).toBe(false);
  await expect(kind(page, name), 'its row says what it is now').toHaveText('agent');
  await focusIs(page, /^button: More for/); // the list painted again, and focus is where it was
  await member(page, name).click(); // off
}

/** More › Nest under… puts two agents under @indexer, and The top of the list moves them back. @param {import('@playwright/test').Page} page */
async function nestAndBack(page) {
  await member(page, 'librarian').click();
  await member(page, 'researcher').click();
  await expect(count(page)).toHaveText('2 selected');
  await more(page, /Nest under/, 'indexer');
  await expect(kind(page, 'librarian')).toHaveText('agent, under @indexer');
  await expect(kind(page, 'researcher')).toHaveText('agent, under @indexer');
  expect(agent('researcher').under).toBe(agent('indexer').id);
  await expect(count(page), 'they stay checked through the repaint').toHaveText('2 selected');
  await more(page, /Nest under/, 'The top of the list');
  await expect(kind(page, 'librarian')).toHaveText('agent');
  await expect(kind(page, 'researcher')).toHaveText('agent');
  await member(page, 'librarian').click(); // off
  await member(page, 'researcher').click(); // off
}

/** Stop ends the turn of each agent checked, and of no other. @param {import('@playwright/test').Page} page @param {string} other  one at work, not checked */
async function stopChecked(page, other) {
  await member(page, 'critic').click();
  await expect(count(page)).toHaveText('1 selected');
  await act(page, 'Stop').click();
  await expect.poll(() => arrange.running(app.rt, agent('critic').id)).toBe(false);
  expect(arrange.running(app.rt, agent(other).id), 'one not checked works on').toBe(true);
  await member(page, 'critic').click(); // off
}

/** Shift-click checks the run between, and Remove is off while it would leave the room no agent. @param {import('@playwright/test').Page} page */
async function runAndLastAgent(page) {
  await member(page, 'indexer').click(); // the first row
  await members(page)
    .getByRole('option')
    .nth(4)
    .click({ modifiers: ['Shift'] }); // the last agent’s, before the person’s
  await expect(count(page)).toHaveText('5 selected');
  await expect(act(page, 'Remove')).toHaveAttribute('aria-description', 'A room keeps at least one agent. Leave one unselected, or delete the room.');
  await act(page, 'Remove').focus(); // off, and still in the tab order
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
}

/** Remove asks for each, in turn: a Cancel on the second keeps it and the rest. @param {import('@playwright/test').Page} page */
async function removeSome(page) {
  await member(page, 'indexer').click(); // off: four are checked
  await member(page, 'librarian').click(); // off: three are
  await expect(count(page)).toHaveText('3 selected');
  await act(page, 'Remove').click();
  const confirm = page.getByRole('alertdialog');
  const first = await confirm.getByRole('button', { name: /^Remove / }).textContent();
  await confirm.getByRole('button', { name: /^Remove / }).click();
  await expect(confirm.getByRole('button', { name: /^Remove / })).not.toHaveText(String(first)); // the next one’s
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(members(page).getByRole('option')).toHaveCount(5); // four agents and the person
  await expect(count(page), 'the one removed is unchecked with its row').toHaveText('2 selected');
  expect(arrange.sessionsIn(app.rt, room.id)).toHaveLength(4);
}

/** Done ends selecting, with focus on Select, and nothing is checked the next time. @param {import('@playwright/test').Page} page */
async function done(page) {
  await bar(page).getByRole('button', { name: 'Done selecting members' }).click();
  await focusIs(page, 'button: Select members');
  await expect(members(page)).not.toHaveAttribute('aria-multiselectable');
  await expect(members(page).locator('.pick-box')).toHaveCount(0);
  await bar(page).getByRole('button', { name: 'Select members' }).click();
  await expect(count(page)).toHaveText('0 selected');
}

test('the Agents section has no Select; the room’s Members list selects several agents, and stops, nests, promotes and removes them', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 }); // wide enough that the sidebar is open beside the room
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  app.rt.turnService.run(agent('indexer').id, { kind: 'user', text: 'Go' });
  app.rt.turnService.run(agent('critic').id, { kind: 'user', text: 'Work' });
  await expect.poll(() => atWork.size).toBe(2);
  const name = child().handle;
  await test.step('the sidebar’s Agents section shows the agents, with no Select, boxes or bar', () => paneOnlyShows(page));
  await page.locator('header.topbar #conversation-actions').click();
  await expect(kind(page, name)).toHaveText('temporary agent');
  await test.step('Select, by keyboard', () => selectByKeyboard(page));
  await test.step('More › Make room agent, on the temporary agent checked with Space', () => makeRoomAgent(page, name));
  await test.step('More › Nest under… and The top of the list, on two agents', () => nestAndBack(page));
  await test.step('Stop ends the turn of each agent checked, and of no other', () => stopChecked(page, name));
  await test.step('Shift-click checks a run, and Remove is off while it would leave the room no agent', () => runAndLastAgent(page));
  await test.step('Remove asks for each, in turn', () => removeSome(page));
  await test.step('Done ends selecting', () => done(page));
});
