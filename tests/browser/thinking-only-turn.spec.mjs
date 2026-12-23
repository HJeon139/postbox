// #2531: a turn another agent’s @-mention woke that thinks and then says nothing drew a row with no words, a thought
// row, under the message that woke it (live tests of 22 December 2026, on Claude and Gemini). Such a turn posts
// nothing: while it thinks, its agent’s working row says so, and when it ends, nothing of it stays in the transcript.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

const THOUGHT = 'Nothing here is mine to do; the report is still running.';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
let thread;
let critic;
let endThought = () => {};

test.beforeAll(async () => {
  const thinking = new Promise((resolve) => {
    endThought = resolve;
  });
  app = await startPostbox('thinking-only-turn');
  /** @type {Record<string, number>} */
  const turns = {};
  arrange.withAdapter(app.rt, {
    name: 'mock',
    async deliver(session, _given, ctx) {
      const n = (turns[session.handle] = (turns[session.handle] ?? 0) + 1);
      if (session.handle === 'researcher') return ctx.text('@critic #12 still waits on your report.');
      if (n === 1) return ctx.text('Over to you. @researcher check the numbers.');
      // Woken by researcher’s status line: it thinks, and ends with nothing to say.
      ctx.status({ state: 'think', currentStep: 'Thinking', glimpse: THOUGHT });
      ctx.activity({ id: 'thought-1', kind: 'thought', label: THOUGHT, detail: THOUGHT, state: 'done' });
      await thinking;
    },
  });
  // The demo room’s own critic and researcher, when it has them.
  const a = arrange.persona(app.rt, 'critic') ?? app.rt.createPersona({ handle: 'critic' });
  const b = arrange.persona(app.rt, 'researcher') ?? app.rt.createPersona({ handle: 'researcher' });
  thread = app.rt.createThread({ projectId: Object.values(app.store.state.projects)[0].id, title: 'Figure update', personaIds: [a.id, b.id] });
  critic = arrange.sessionsIn(app.rt, thread.id).find((x) => x.handle === 'critic');
});

test.afterAll(async () => {
  endThought();
  await app?.stop();
});

failOnPageErrors(test);

test('#2531: a turn an agent’s @-mention woke that only thinks draws no row', async ({ page }) => {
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
  const replies = app.store.items(thread.id).filter((i) => i.kind === 'agent' && i.sessionId === critic.id);
  expect(
    replies.map((i) => i.text),
    'critic posted only its first reply',
  ).toEqual(['Over to you. @researcher check the numbers.']);
});
