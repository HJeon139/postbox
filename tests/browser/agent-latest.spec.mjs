// An agent’s ring in the Agents section goes to its latest message (#2640), the way a link to a message does: it opens
// the thread the message is in, loads the range around it when the page doesn’t hold it, scrolls to it and outlines it.
// While the agent needs you, the ring still goes to what it needs (#285). An agent with no messages yet does nothing.

import { expect, test } from '@playwright/test';
import { seedBigRoom } from '../../tools/uat/big-room.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';
import { axe } from './remote-hosts.mjs';

failOnPageErrors(test);

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
/** Items after ada’s message in the long room: more than the page loads at its end. */
const AFTER = 1500;
/** @type {Record<string, any>} */
const T = {};
/** @type {Record<string, string>} the items each case goes to */
const M = {};

const sessionOf = (handle, threadId) =>
  /** @type {any} */ (Object.values(app.store.state.sessions).find((se) => se.handle === handle && se.threadId === threadId));
const said = (threadId, handle, text) =>
  arrange.post(app.rt, threadId, { kind: 'agent', handle, sessionId: sessionOf(handle, T.room.id).id, text, status: 'done' });

async function written() {
  await app.store.flush();
  await expect.poll(() => app.store.held, { message: 'the store to settle' }).toBeFalsy();
}

test.beforeAll(async () => {
  app = await startPostbox('agent-latest');
  const { rt, store } = app;
  store.emit('project', { id: 'pr_latest', name: 'Latest', folder: app.root });
  const persona = (handle) => rt.createPersona({ handle, backend: 'mock', permissionMode: 'auto', tools: [] }).id;
  T.room = rt.createThread({ projectId: 'pr_latest', title: 'Latest', personaIds: ['ada', 'bo', 'cy', 'dee'].map(persona) });
  T.long = rt.createThread({ projectId: 'pr_latest', title: 'Long', personaIds: [persona('far')] });
  await written();
  arrange.post(rt, T.room.id, { kind: 'user', text: 'Where are we?' });
  said(T.room.id, 'ada', 'An older word from ada.');
  M.ada = said(T.room.id, 'ada', 'The tests pass on main.').id;
  // cy asks, then says more: its ring goes to the ask while the ask waits.
  const cy = sessionOf('cy', T.room.id);
  const ask = arrange.post(rt, T.room.id, {
    ...{ kind: 'block', sessionId: cy.id, handle: 'cy', valid: true },
    block: {
      id: 'ask-cy',
      type: 'choice',
      version: 1,
      title: 'cy: which first?',
      options: [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' },
      ],
    },
  });
  M.cyAsk = ask.id;
  M.cyLater = said(T.room.id, 'cy', 'While you decide, I read the notes.').id;
  arrange.setSession(rt, cy.id, { state: 'needs', needs: { kind: 'block', itemId: ask.id, text: '@cy asks which first' } });
  // dee last spoke in a topic thread off the first message.
  said(T.room.id, 'dee', 'I’ll take the docs.');
  const topic = rt.startTopic(T.room.id, store.items(T.room.id)[0].id);
  await written();
  M.dee = said(topic.threadId, 'dee', 'The docs are done.').id;
  T.topic = topic.threadId;
  // In the long room, far’s one message is far back, under items the page doesn’t load at its end.
  arrange.post(rt, T.long.id, { kind: 'user', text: 'Begin.' });
  M.far = arrange.post(rt, T.long.id, { kind: 'agent', handle: 'far', sessionId: sessionOf('far', T.long.id).id, text: 'Far back.', status: 'done' }).id;
  await written();
  seedBigRoom(store, T.long.id, { count: AFTER, seed: 1 });
  await written();
});
test.afterAll(async () => app?.stop());

/** Opens the room in a fresh load, so no outline from an earlier jump is left on an item. */
async function open(page, thread) {
  await page.goto('about:blank');
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  await expect(page.locator('#main > .item').last()).toBeVisible();
}
const ringOf = (page, handle) =>
  page
    .locator('.agent-row')
    .filter({ has: page.locator('.agent-btn b', { hasText: new RegExp(`^${handle}$`) }) })
    .locator('.ring-slot');
/** The item, on screen and outlined for a moment. */
async function lands(page, itemId, where = page) {
  const node = where.locator(`[data-key="${itemId}"]`);
  await expect(node).toBeInViewport();
  await expect(node).toHaveClass(/\barrived\b/);
}

test('an agent’s ring goes to its latest message, by mouse or by keyboard', async ({ page }) => {
  await open(page, T.room);
  // From far up, so the jump has somewhere to go.
  await page.evaluate(() => scrollTo(0, 0));
  const ring = ringOf(page, 'ada');
  // Its name holds the ring’s own label, which the button shows (app/AGENTS.md), then where it goes.
  await expect(ring).toHaveAccessibleName('ada: Idle, context unknown . Go to ada’s latest message');
  expect(await axe(page)).toEqual([]);
  await ring.click();
  await lands(page, M.ada);
  expect(new URL(page.url()).hash).toBe(`#/t/${T.room.id}?m=${M.ada}`);
  await open(page, T.room);
  await expect(page.locator('#main .arrived')).toHaveCount(0);
  await ring.focus();
  await page.keyboard.press('Enter');
  await lands(page, M.ada);
});

test('an agent that last spoke in a topic thread: its ring opens the thread at that message', async ({ page }) => {
  await open(page, T.room);
  await ringOf(page, 'dee').click();
  await lands(page, M.dee, page.locator('.sp-body'));
});

test('a latest message the page hasn’t loaded is loaded around and gone to', async ({ page }) => {
  await open(page, T.long);
  await expect(page.locator(`[data-key="${M.far}"]`), 'not loaded at the room’s end').toHaveCount(0);
  await ringOf(page, 'far').click();
  await lands(page, M.far);
  await expect(page.locator('.toast')).toHaveCount(0);
});

test('while an agent needs you, its ring still goes to what it needs', async ({ page }) => {
  await open(page, T.room);
  const ring = ringOf(page, 'cy');
  // The words it has where the ring is a button of its own (ring.mjs).
  await expect(ring).toHaveAccessibleName('cy: Needs you, context unknown . Go to what cy needs');
  expect(await axe(page)).toEqual([]);
  await ring.click();
  await lands(page, M.cyAsk);
  expect(new URL(page.url()).hash).toBe(`#/t/${T.room.id}?m=${M.cyAsk}`);
  await open(page, T.room);
  await expect(page.locator('#main .arrived')).toHaveCount(0);
  await ring.focus();
  await page.keyboard.press('Enter');
  await lands(page, M.cyAsk);
});

test('an agent with no messages yet: its ring does nothing, and says nothing', async ({ page }) => {
  await open(page, T.room);
  const before = page.url();
  await ringOf(page, 'bo').click();
  await ringOf(page, 'bo').press('Enter');
  await expect(page.locator('#main .arrived')).toHaveCount(0);
  await expect(page.locator('.toast')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(page.url()).toBe(before);
});
