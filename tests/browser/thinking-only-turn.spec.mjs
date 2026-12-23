// #2531: a turn another agent’s @-mention woke that thinks and then says nothing drew a row with no words, a thought
// row, under the message that woke it (live tests of 22 December 2026, on Claude and Gemini). Such a turn posts
// nothing: while it thinks, its agent’s working row says so, and when it ends, nothing of it stays in the transcript.
// Nor does a turn whose only words are blank.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

const THOUGHT = 'Nothing here is mine to do; the report is still running.';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
let endThought = () => {};
/** Each session’s turns so far. @type {Record<string, number>} */
const turns = {};

test.beforeAll(async () => {
  const thinking = new Promise((resolve) => {
    endThought = resolve;
  });
  app = await startPostbox('thinking-only-turn');
  arrange.withAdapter(app.rt, {
    name: 'mock',
    async deliver(session, _given, ctx) {
      const n = (turns[session.id] = (turns[session.id] ?? 0) + 1);
      if (session.handle === 'researcher') return ctx.text('@critic #12 still waits on your report.');
      if (n === 1) return ctx.text('Over to you. @researcher check the numbers.');
      // Woken by researcher’s status line, it has nothing to say: in “Blank words” it writes only white space, and
      // elsewhere it thinks.
      if (app.store.state.threads[session.threadId]?.title === 'Blank words') return ctx.text('\n\n');
      ctx.status({ state: 'think', currentStep: 'Thinking', glimpse: THOUGHT });
      ctx.activity({ id: 'thought-1', kind: 'thought', label: THOUGHT, detail: THOUGHT, state: 'done' });
      await thinking;
    },
  });
});

/** A conversation with critic and researcher, the demo room’s own when it has them, and its critic. @param {string} title */
function room(title) {
  const a = arrange.persona(app.rt, 'critic') ?? app.rt.createPersona({ handle: 'critic' });
  const b = arrange.persona(app.rt, 'researcher') ?? app.rt.createPersona({ handle: 'researcher' });
  const thread = app.rt.createThread({ projectId: Object.values(app.store.state.projects)[0].id, title, personaIds: [a.id, b.id] });
  return { thread, critic: arrange.sessionsIn(app.rt, thread.id).find((x) => x.handle === 'critic') };
}

/** critic’s replies in a conversation. */
const repliesOf = (thread, critic) =>
  app.store
    .items(thread.id)
    .filter((i) => i.kind === 'agent' && i.sessionId === critic.id)
    .map((i) => i.text);

test.afterAll(async () => {
  endThought();
  await app?.stop();
});

failOnPageErrors(test);

test('#2531: a turn an agent’s @-mention woke that only thinks draws no row', async ({ page }) => {
  const { thread, critic } = room('Figure update');
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  app.rt.sendMessage(thread.id, { text: '@critic review the figure update' });
  const main = page.locator('#main');
  await expect(main.getByText('#12 still waits on your report.'), 'researcher’s line woke critic').toBeVisible();
  await expect.poll(() => app.store.state.sessions[critic.id].state, { message: 'critic thinks' }).toBe('think');
  await synced(page, app);
  // While it thinks, its working row says so, and no reply of its own is drawn yet.
  await expect(main.locator('.working .work-row'), 'the working row shows critic thinking').toContainText('critic');
  await expect(main.locator('details.activity'), 'no reply holds the thought').toHaveCount(0);

  endThought();
  await expect.poll(() => app.store.state.sessions[critic.id].state, { message: 'critic’s turn ended' }).toBe('idle');
  await synced(page, app);
  await expect(main.locator('.working .work-row:visible'), 'no working row is left').toHaveCount(0);
  await expect(main.locator('details.activity'), 'no thought row').toHaveCount(0);
  await expect(main.getByText(THOUGHT), 'the thought is nowhere in the transcript').toHaveCount(0);
  expect(repliesOf(thread, critic), 'critic posted only its first reply').toEqual(['Over to you. @researcher check the numbers.']);
});

test('#2531: a turn an agent’s @-mention woke whose only words are blank draws no row', async ({ page }) => {
  const { thread, critic } = room('Blank words');
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  app.rt.sendMessage(thread.id, { text: '@critic review the figure update' });
  const main = page.locator('#main');
  await expect(main.getByText('#12 still waits on your report.'), 'researcher’s line woke critic').toBeVisible();
  await expect.poll(() => turns[critic.id] === 2 && app.store.state.sessions[critic.id].state === 'idle', { message: 'critic’s second turn ended' }).toBe(true);
  await synced(page, app);
  // Each of critic’s rows has its words: none is the blank one.
  const rows = main.locator(`[data-key]:has(pb-ring[data-session="${critic.id}"])`);
  await expect(rows, 'one row of critic’s').toHaveCount(1);
  await expect(rows).toContainText('Over to you.');
  expect(repliesOf(thread, critic), 'critic posted only its first reply').toEqual(['Over to you. @researcher check the numbers.']);
});
