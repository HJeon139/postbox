// Agents one agent starts together (server/child-batch.mjs; designs/architecture/child-sessions.md, “Fan-out with one
// result”), as the page shows them: each has its line in the thread of the message they were started from, and each line
// says how many of them have ended, since their parent hears nothing until the last has.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
let room;
/** Lets each child’s turn end, by its name. @type {Map<string, (text: string) => void>} */
const finish = new Map();

test.beforeAll(async () => {
  app = await startPostbox('child-batch');
  const folder = tempDir('pb-child-batch-'); // not a repository: worktrees are tests/process/children.test.mjs’s
  arrange.withAdapter(app.rt, {
    name: 'mock',
    async folderFor() {
      return folder;
    },
    async deliver(_session, _message, ctx) {
      const { child, handle } = ctx.persona;
      if (!child) {
        await ctx.tools.start_agent({ tasks: ['Read the queue.', 'Read the worker.'] });
        return ctx.text('On it.');
      }
      ctx.text(
        await new Promise((done, stop) => {
          finish.set(handle, done);
          ctx.signal.addEventListener('abort', () => stop(ctx.signal.reason));
        }),
      );
    },
  });
  room = Object.values(app.store.state.threads).find((/** @type {any} */ t) => t.title === 'Index planning');
});
test.afterAll(() => app?.stop());
failOnPageErrors(test);

test('agents started together say on their lines how many of them have ended', async ({ page }) => {
  const indexer = arrange.agentIn(app.rt, room.id, 'indexer');
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  app.rt.turnService.run(indexer.id, { kind: 'user', text: 'Go' });
  await expect.poll(() => finish.size).toBe(2);
  const [first, second] = [...finish.keys()];
  await page.locator('a.replies').last().click();
  const lines = page.locator('aside.sidepanel .sys-line');
  const line = (/** @type {string} */ name, /** @type {string} */ how) => `indexer started ${name} · ${how}`;
  await expect(lines).toHaveText([line(first, 'at work · 0 of 2 ended'), line(second, 'at work · 0 of 2 ended')]);
  finish.get(first)?.('The queue retries.');
  await expect(lines).toHaveText([line(first, 'finished · 1 of 2 ended'), line(second, 'at work · 1 of 2 ended')]);
  finish.get(second)?.('The worker waits.');
  await expect(lines).toHaveText([line(first, 'finished · 2 of 2 ended'), line(second, 'finished · 2 of 2 ended')]);
});
