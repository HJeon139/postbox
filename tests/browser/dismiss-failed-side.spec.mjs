// #883: a failed side-thread turn’s line offers Dismiss beside Retry, as the room’s callout does, and Dismiss
// releases its need without running the turn again. Its own file, beside side-threads.spec.mjs (at its size cap),
// with the same held backend and side room. #2646: once the agent has worked again, a failure that carried someone’s
// message still waits on the person, as needs you, and the line still offers its Retry, though not while it works there again.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';
import { heldBackend, sideRoom } from './side-threads.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
/** @type {ReturnType<typeof heldBackend>} */
let held;
test.beforeAll(async () => {
  app = await startPostbox('dismiss-failed-side');
  held = heldBackend(app);
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const rooms = [];
test.afterEach(() => {
  for (const r of rooms.splice(0)) r.stop();
});
function room(title) {
  const r = sideRoom(app, title);
  rooms.push(r);
  return r;
}
/** A side thread where @researcher answered @indexer’s wake. Returns the side thread. */
async function withSide(r) {
  const side = r.oldSide();
  held.scripts.set(r.researcher.id, (ctx) => ctx.text('The 1908 edition drops two chapters.'));
  r.runIn(side, r.researcher.id, 'Which editions differ?');
  await r.idle();
  return app.store.state.threads[side.id];
}
async function open(page, hash) {
  await page.goto(`${app.origin}/${hash}`);
  await synced(page, app);
  await expect(page.locator('header.topbar')).toBeVisible();
}

/**
 * A teammate’s message starts the owed agent’s turn in the side thread again: it keeps its failed need meanwhile, and
 * the line offers no Retry while it works, as on main. Returns once that turn has ended.
 */
async function worksAgain(page, r, side) {
  let release = () => {};
  const gate = new Promise((done) => {
    release = done;
  });
  held.scripts.set(r.researcher.id, async (ctx) => {
    await gate;
    ctx.text('Noted.');
  });
  r.runIn(side, r.researcher.id, 'One more thing.');
  const working = page.locator('#main [data-side-sig]').filter({ has: page.locator('.pill', { hasText: /researcher is / }) });
  await expect(working).toBeVisible();
  expect(app.store.state.sessions[r.researcher.id].needs).toMatchObject({ kind: 'failed' });
  await expect(working.getByRole('button')).toHaveCount(0);
  release();
  await r.idle();
}

for (const width of [375, 1280])
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test(`#883 a failed side-thread turn’s line offers Dismiss beside Retry, and Dismiss releases its need without rerunning it (${width} px)`, async ({
      page,
    }) => {
      const { store } = app;
      const r = room('Dismissed');
      const side = await withSide(r);
      held.scripts.set(r.researcher.id, async () => {
        throw new Error('API 500');
      });
      r.runIn(side, r.researcher.id, 'Review the plan.');
      await expect.poll(() => store.state.sessions[r.researcher.id].state, { message: 'the failed turn' }).toBe('failed');
      await open(page, `#/t/${r.room.id}`);
      const line = page.locator('#main [data-side-sig]').filter({ has: page.locator('.pill', { hasText: 'researcher failed' }) });
      await expect(line.getByRole('button')).toHaveText(['Retry', 'Dismiss']);
      const before = held.turns.length;
      // By keyboard: Enter on Dismiss, and focus lands on the line’s Open once its buttons go.
      await line.getByRole('button', { name: /Dismiss/ }).focus();
      await page.keyboard.press('Enter');
      await expect.poll(() => store.state.sessions[r.researcher.id].needs, { message: 'the need is released' }).toBe(null);
      const link = store.items(r.room.id).find((x) => x.kind === 'sidelink' && x.sideThreadId === side.id);
      await expect(page.locator(`#main [data-key="${link.id}"] a.pill`)).toBeFocused();
      expect(held.turns.length, 'nothing ran again').toBe(before);
    });

    test(`#2646 the line still offers Retry once the agent worked again, while the failure is the person’s (${width} px)`, async ({ page }) => {
      const { rt, store } = app;
      const r = room('Owed');
      const side = await withSide(r);
      held.scripts.set(r.researcher.id, async () => {
        throw new Error('API 500');
      });
      r.runIn(side, r.researcher.id, 'Review the plan.');
      await expect.poll(() => store.state.sessions[r.researcher.id].state, { message: 'the failed turn' }).toBe('failed');
      // Its own scheduled wake goes well: @indexer’s message is still owed, so the agent waits on the person for it.
      held.scripts.set(r.researcher.id, (ctx) => ctx.text('Checked: the run is fine.'));
      // A good end in the failed reply’s own millisecond reads as before it (worked-past.mjs).
      const failedAt = store.items(side.id).find((x) => x.kind === 'agent' && x.status === 'failed').at;
      await expect.poll(() => Date.now(), { message: 'past the failed reply’s millisecond' }).toBeGreaterThan(failedAt);
      const sc = rt.schedule(r.researcher.id, { inMs: 60_000, note: 'Check the run.' });
      arrange.fireWake(rt, sc.id);
      await expect.poll(() => store.state.sessions[r.researcher.id].state, { message: 'the wake went well' }).toBe('needs');
      expect(store.state.sessions[r.researcher.id].needs).toMatchObject({ kind: 'failed', workedSince: true, threadId: side.id });
      await open(page, `#/t/${r.room.id}`);
      const line = page.locator('#main [data-side-sig]').filter({ has: page.locator('.pill', { hasText: 'researcher needs you' }) });
      await expect(line.getByRole('button')).toHaveText(['Retry', 'Dismiss']);
      await worksAgain(page, r, side);
      await expect(line.getByRole('button')).toHaveText(['Retry', 'Dismiss']);
      held.scripts.set(r.researcher.id, (ctx) => ctx.text('The plan reads well.'));
      await line.getByRole('button', { name: /Retry/ }).click();
      await expect.poll(() => store.state.sessions[r.researcher.id].needs, { message: 'its good end ends the need' }).toBe(null);
      await expect(line.getByRole('button')).toHaveCount(0);
    });
  });
