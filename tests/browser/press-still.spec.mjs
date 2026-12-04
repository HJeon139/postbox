// The layout stays still under a pointer that just pressed (#2102’s review, app/js/press-still.mjs). A press redraws
// the page, and the composer’s Send became Stop where it stood: pressed twice quickly, the second press stopped the
// reply the first had started. Send now stays Send while the pointer rests on it, and is Stop once the pointer has
// left. Where the next press at a point is the same action on the next thing (the next agent’s Stop, the next queued
// message’s Send now), it goes through: that is what pressing again there means. No route is held here. And the
// composer’s own send holds no control, so a second message can go by the button while the first is unanswered.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { held } from './held-route.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';
import { controlAt, posts, twiceAtOnePoint } from './press-twice.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
/** Each held turn’s release. @type {(() => void)[]} */
const releases = [];
test.beforeAll(async () => {
  app = await startPostbox('press-still');
  arrange.withAdapter(app.rt, {
    name: 'claude-code',
    folderFor: async () => app.root,
    // Every turn works until it’s let go or stopped, so the composer’s button is Stop while it runs.
    async deliver(_session, message, ctx) {
      if (message.kind === 'lint') return;
      ctx.text('Working.');
      await new Promise((go) => {
        releases.push(() => go(undefined));
        ctx.signal.addEventListener('abort', () => go(undefined), { once: true });
      });
    },
  });
});
test.afterEach(async () => {
  // Each turn let go may start the next, which holds too: let them go until none runs.
  const left = () => {
    for (const release of releases.splice(0)) release();
    return arrange.liveTurns(app.rt) + arrange.exitingTurns(app.rt);
  };
  await expect.poll(left, { message: 'the turns to end' }).toBe(0);
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

let count = 0;
/** A conversation with `n` agents, and the page on it. */
async function room(page, n = 1) {
  const k = ++count;
  const handles = Array.from({ length: n }, (_, i) => `place${k}${'abc'[i]}`);
  const ids = handles.map((handle) => app.rt.createPersona({ handle, backend: 'claude-code' }).id);
  const thread = app.rt.createThread({ projectId: Object.keys(app.store.state.projects)[0], title: `Place ${k}`, personaIds: ids });
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  return { thread, handles };
}
const running = (thread) => arrange.sessionsIn(app.rt, thread.id).filter((se) => arrange.running(app.rt, se.id)).length;
const mine = (threadId) =>
  app.store
    .items(threadId)
    .filter((it) => it.kind === 'user')
    .map((it) => it.text);

test('#2102 a second message goes by the Send button while the first is unanswered, and they post in the order sent', async ({ page }) => {
  const { thread } = await room(page);
  const post = await held(page, '**/api/threads/*/messages');
  const input = page.locator('#composer-input');
  const send = page.getByRole('button', { name: 'Send', exact: true });
  await input.fill('first by button');
  await send.click();
  await expect(input).toHaveValue('');
  await input.fill('second by button');
  // At once: a Send held for the first message would take this click only once its hold ran out.
  await send.click({ timeout: 2000 });
  await expect(input, 'the second left the composer too').toHaveValue('');
  await expect(page.locator('.composer .queued')).toHaveCount(2);
  post.letGo();
  await expect.poll(() => mine(thread.id), { message: 'both posted, the first first' }).toEqual(['first by button', 'second by button']);
  await page.unrouteAll({ behavior: 'wait' });
});

test('#2102 Send pressed twice doesn’t stop the reply it started: the button stays Send until the pointer leaves it', async ({ page }) => {
  const { thread } = await room(page);
  const stops = posts(page, /\/sessions\/[^/]+\/stop$/);
  await page.locator('#composer-input').fill('start working');
  const working = async () => {
    await expect.poll(() => running(thread), { message: 'the reply runs' }).toBe(1);
    await synced(page, app);
  };
  const pressed = await twiceAtOnePoint(page, page.getByRole('button', { name: 'Send', exact: true }), working);
  expect(pressed.second, 'the button under the resting pointer is still Send').toBe('Send');
  await synced(page, app);
  expect(stops(), 'no stop was asked for').toBe(0);
  expect(running(thread), 'the reply still runs').toBe(1);
  expect(mine(thread.id), 'and one message was sent').toEqual(['start working']);
  // The pointer leaves the button: it is Stop now, and pressing it is meant.
  await page.mouse.move(pressed.at[0], pressed.at[1] - 200);
  await expect.poll(() => controlAt(page, pressed.at), { message: 'Stop, once the pointer has left' }).toMatch(/^Stop /);
  await page.mouse.click(...pressed.at);
  await expect.poll(() => running(thread), { message: 'the reply is stopped' }).toBe(0);
  expect(stops()).toBe(1);
});

test('#2102 Stop pressed again where the next agent’s Stop came up stops that agent too', async ({ page }) => {
  const { thread, handles } = await room(page, 2);
  app.rt.sendMessage(thread.id, { text: `@${handles[0]} @${handles[1]} start` });
  await expect.poll(() => running(thread), { message: 'both agents at work' }).toBe(2);
  await synced(page, app);
  const stops = posts(page, /\/sessions\/[^/]+\/stop$/);
  const oneLeft = async () => {
    await expect.poll(() => running(thread), { message: 'one agent stopped' }).toBe(1);
    await synced(page, app);
    await expect(page.locator('.composer button.stop')).not.toHaveAttribute('aria-busy', 'true');
  };
  const pressed = await twiceAtOnePoint(page, page.locator('.composer button.stop'), oneLeft);
  expect(pressed.second, 'the second press was on the other agent’s Stop').toMatch(/^Stop /);
  expect(pressed.second).not.toBe(pressed.first);
  await expect.poll(() => running(thread), { message: 'both stopped' }).toBe(0);
  expect(stops(), 'two stops for two presses').toBe(2);
});

test('#2102 Send now pressed again where the next queued message came up sends that one too', async ({ page }) => {
  const { thread, handles } = await room(page);
  app.rt.sendMessage(thread.id, { text: `@${handles[0]} start` });
  await expect.poll(() => running(thread)).toBe(1);
  app.rt.sendMessage(thread.id, { text: `@${handles[0]} queued one` });
  app.rt.sendMessage(thread.id, { text: `@${handles[0]} queued two` });
  await synced(page, app);
  await page
    .getByRole('button', { name: new RegExp(`queued for ${handles[0]}`) })
    .first()
    .click();
  const sends = posts(page, /\/queue\/[^/]+\/send$/);
  const dialog = page.getByRole('dialog');
  const oneLeft = async () => {
    await expect.poll(() => arrange.personWaiting(app.rt, thread.id).length, { message: 'one message sent ahead' }).toBe(1);
    await synced(page, app);
    await expect(dialog.getByRole('button', { name: /Send now/ })).toHaveCount(1);
    await expect(dialog.getByRole('button', { name: /Send now/ })).not.toHaveAttribute('aria-busy', 'true');
  };
  const pressed = await twiceAtOnePoint(page, dialog.getByRole('button', { name: /Send now/ }).first(), oneLeft);
  expect(pressed.second, 'the second press was on the next message’s Send now').toMatch(/Send now/);
  await expect.poll(() => arrange.personWaiting(app.rt, thread.id).length, { message: 'both sent ahead' }).toBe(0);
  expect(sends(), 'two sends for two presses').toBe(2);
});
