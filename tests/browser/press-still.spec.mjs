// The layout stays still under a press, for as long as a double press takes (#2102’s review, app/js/press-still.mjs).
// A press redraws the page, and the composer’s Send became Stop where it stood: pressed twice quickly, the second
// press stopped the reply the first had started. Send now stays Send for a second after its press, or until the
// pointer moves away. Where the next press at a point is the same action on the next thing (the next agent’s Stop, the
// next queued message’s Send now), it goes through: that is what pressing again there means. And the composer’s own
// send holds no control, so a second message can go by the button while the first is unanswered.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { held } from './held-route.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';
import { holdRules } from './press-still-rules.mjs';
import { controlAt, posts, pressAndWatch } from './press-twice.mjs';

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
/** Two presses at one point, the second once `changed` says the first one’s change is on the page: what was under each. */
async function twice(page, control, changed) {
  const box = await control.boundingBox();
  const at = /** @type {[number, number]} */ ([box.x + box.width / 2, box.y + box.height / 2]);
  const first = await controlAt(page, at);
  await page.mouse.click(...at);
  await changed();
  const second = await controlAt(page, at);
  await page.mouse.click(...at);
  return { first, second };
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

for (const by of /** @type {const} */ (['click', 'tap']))
  test(`#2102 Send stays Send under a ${by} for 100 ms at most, then is Stop where it was pressed`, async ({ browser }) => {
    // The owner’s bound: Stop is out of reach for no longer than 100 ms after a press on Send (press-still.mjs, SEND_MS).
    const context = await browser.newContext({ hasTouch: by === 'tap' });
    const page = await context.newPage();
    const { thread } = await room(page);
    const stops = posts(page, /\/sessions\/[^/]+\/stop$/);
    await page.locator('#composer-input').fill('start working');
    const pressed = await pressAndWatch(page, page.getByRole('button', { name: 'Send', exact: true }), by);
    await expect.poll(() => running(thread), { message: 'the reply runs' }).toBe(1);
    expect(await pressed.seen(90), 'under the press for its first 90 ms').toEqual(['Send']);
    expect(stops(), 'no stop was asked for').toBe(0);
    expect(mine(thread.id), 'and one message was sent').toEqual(['start working']);
    // With the pointer where it pressed: Stop, and pressing it is meant.
    await expect.poll(() => controlAt(page, pressed.at), { message: 'Stop, once the hold is over' }).toMatch(/^Stop /);
    await page.mouse.click(...pressed.at);
    await expect.poll(() => running(thread), { message: 'the reply is stopped' }).toBe(0);
    expect(stops()).toBe(1);
    await context.close();
  });

test('#2102 what ends a hold, what keeps it, and what never starts one', async ({ page }) => {
  await room(page);
  expect(await holdRules(page)).toEqual({
    held: true,
    againKeepsIt: true,
    aKeyEndsIt: true,
    aFingerLiftingKeepsIt: true,
    slotBound: true,
    againDoesntRestartIt: true,
    sendBound: true,
    nothingToSendHoldsNothing: true,
    aSmallMoveKeepsIt: true,
    aMoveOfNoneKeepsIt: true,
    aMoveAwayEndsIt: true,
    aPressElsewhereEndsIt: true,
    aPressThereKeepsIt: true,
    leavingThePageEndsIt: true,
    losingTheWindowEndsIt: true,
    anotherPlaceLetsTheLastGo: true,
    theKeyboardHoldsNothing: true,
    slot: ['hidden', 'true', true],
    noSlotUnheld: true,
    slotGoesWithTheHold: true,
  });
});

test('#2102 a press on Send with nothing to send holds nothing, so the button is free to become Stop at once', async ({ page }) => {
  await room(page);
  const send = page.getByRole('button', { name: 'Send', exact: true });
  // Read in the click’s own task, after its handler: the hold lasts 100 ms, less than a round trip from the test.
  const heldAfterClick = async () => {
    await send.evaluate(async (b) => {
      const { still } = await import('/app/js/press-still.mjs');
      const w = /** @type {any} */ (window);
      document.addEventListener(
        'click',
        () => {
          w.heldAfter = still(b);
        },
        { once: true },
      );
    });
    await send.click();
    return page.evaluate(() => /** @type {any} */ (window).heldAfter);
  };
  expect(await heldAfterClick(), 'an empty Send holds its place').toBe(false);
  await page.locator('#composer-input').fill('something to send');
  expect(await heldAfterClick(), 'a Send that sent holds its place').toBe(true);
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
  const pressed = await twice(page, page.locator('.composer button.stop'), oneLeft);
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
  const pressed = await twice(page, dialog.getByRole('button', { name: /Send now/ }).first(), oneLeft);
  expect(pressed.second, 'the second press was on the next message’s Send now').toMatch(/Send now/);
  await expect.poll(() => arrange.personWaiting(app.rt, thread.id).length, { message: 'both sent ahead' }).toBe(0);
  expect(sends(), 'two sends for two presses').toBe(2);
});
