// Going to a question that waits in a side thread, from its line in the conversation (#151): focus lands on what answers
// it, never on the Dismiss in its header, where Enter would close it (app/js/answer-control.mjs).

import { expect, test } from '@playwright/test';
import { failOnPageErrors, startPostbox } from './postbox.mjs';
import { heldBackend, openAt, sideLine, sideRoom } from './side-threads.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
/** @type {ReturnType<typeof heldBackend>} */
let held;
test.beforeAll(async () => {
  app = await startPostbox('side-asks');
  held = heldBackend(app);
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

/** A question that waits in a side thread, and the control that answers it. */
const ASKED = {
  choice: { block: { type: 'choice', title: 'Pick one', prompt: 'Which now?', options: [{ id: 'a', label: 'A' }] }, answer: '.chip' },
  form: { block: { type: 'form', title: 'A form', fields: [{ id: 'name', kind: 'text', label: 'Name' }] }, answer: '.block-body input' },
  confirm: { block: { type: 'confirm', title: 'Delete it', statement: 'Delete both.', confirmLabel: 'Delete it' }, answer: '.block-foot button' },
};
for (const [kind, { block, answer }] of Object.entries(ASKED))
  test(`Open on a side thread’s line lands on the answer of the ${kind} that waits there, not on its Dismiss`, async ({ page }) => {
    const { store } = app;
    const r = sideRoom(app, `Side ${kind}`);
    const side = r.oldSide();
    held.scripts.set(r.researcher.id, (ctx) => void ctx.tools.show_block({ block: { id: 'asked', version: 1, fallback: 'x', ...block } }));
    r.runIn(side, r.researcher.id, 'Ask there.');
    await expect.poll(() => store.state.sessions[r.researcher.id].needs?.threadId, { message: 'it waits there' }).toBe(side.id);
    await openAt(page, app, `#/t/${r.room.id}`);
    await sideLine(page).click();
    const asked = page.locator('.sidepanel [data-block-item]');
    await expect(asked.locator(answer).first()).toBeFocused();
    await expect(asked.locator('.dismiss')).toBeVisible();
    r.stop();
  });
