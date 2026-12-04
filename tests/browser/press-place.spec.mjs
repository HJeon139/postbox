// A second press at the same point does nothing when what’s under the pointer changed since the first (#2102’s review).
// A press redraws the page: Send becomes Stop, Stop becomes the next agent’s Stop, the next queued message’s Send now
// slides up. Pressed twice quickly, the second press landed on a control the person hadn’t seen, and fired it: the reply
// just started was stopped, a second agent was stopped, a second message was sent ahead. No route is held here; the
// second press goes as soon as the control under the pointer has changed. And the composer’s own send holds no
// control, so a second message can go by the button while the first is unanswered.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { held } from './held-route.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';
import { posts, twiceAtOnePoint } from './press-place.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
/** Each held turn’s release. @type {(() => void)[]} */
const releases = [];
test.beforeAll(async () => {
  app = await startPostbox('press-place');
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

test('#2102 Send pressed twice doesn’t stop the reply it started, when the button has turned into Stop under the pointer', async ({ page }) => {
  const { thread } = await room(page);
  const stops = posts(page, /\/sessions\/[^/]+\/stop$/);
  await page.locator('#composer-input').fill('start working');
  const pressed = await twiceAtOnePoint(page, page.getByRole('button', { name: 'Send', exact: true }));
  expect(pressed.second, 'the second press was on Stop').toMatch(/^Stop /);
  await synced(page, app);
  expect(stops(), 'no stop was asked for').toBe(0);
  expect(running(thread), 'the reply still runs').toBe(1);
});

test('#2102 Stop pressed twice stops one agent, when the button has turned into the next agent’s Stop', async ({ page }) => {
  const { thread, handles } = await room(page, 2);
  app.rt.sendMessage(thread.id, { text: `@${handles[0]} @${handles[1]} start` });
  await expect.poll(() => running(thread), { message: 'both agents at work' }).toBe(2);
  await synced(page, app);
  const stops = posts(page, /\/sessions\/[^/]+\/stop$/);
  const pressed = await twiceAtOnePoint(page, page.locator('.composer button.stop'));
  expect(pressed.second, 'the second press was on the other agent’s Stop').toMatch(/^Stop /);
  await synced(page, app);
  expect(stops(), 'one stop').toBe(1);
  await expect.poll(() => running(thread), { message: 'the other agent still works' }).toBe(1);
});

test('#2102 Send now pressed twice sends one queued message, when the next one has slid under the pointer', async ({ page }) => {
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
  const pressed = await twiceAtOnePoint(page, dialog.getByRole('button', { name: /Send now/ }).first());
  expect(pressed.second, 'the second press was on the next message’s Send now').toMatch(/Send now/);
  await synced(page, app);
  expect(sends(), 'one message sent ahead').toBe(1);
  expect(arrange.personWaiting(app.rt, thread.id).length, 'the other still waits').toBe(1);
});

test('#2102 a press that wrote nothing guards nothing: what opens under the pointer takes the next press at once', async ({ page }) => {
  await room(page);
  // As a button that opens a menu or a dialog where it stands: pressed, another control is under the pointer, and
  // nothing was written. Two controls of the page’s own kind, put there for the test.
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.chosen = 0;
    const at = { position: 'fixed', top: '120px', left: '120px', zIndex: '99' };
    const item = Object.assign(document.createElement('button'), { type: 'button', textContent: 'The first item', onclick: () => w.chosen++ });
    const opener = Object.assign(document.createElement('button'), {
      type: 'button',
      id: 'opener',
      textContent: 'Open the menu',
      onclick: () => opener.replaceWith(item),
    });
    Object.assign(item.style, at);
    Object.assign(opener.style, at);
    document.body.append(opener);
  });
  const pressed = await twiceAtOnePoint(page, page.locator('#opener'));
  expect(pressed.second).toBe('The first item');
  expect(await page.evaluate(() => /** @type {any} */ (window).chosen), 'the item took the second press').toBe(1);
});
