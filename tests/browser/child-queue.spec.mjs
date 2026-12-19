// The cap on temporary agents at work at once on one computer (server/child-queue.mjs; designs/architecture/
// child-sessions.md, “A cap on children at once”), as the page shows it: one past the cap is in the room, under the agent
// that started it, with “Waits for a place” on its row and its line, and starts once a place frees.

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
  app = await startPostbox('child-queue');
  const folder = tempDir('pb-child-queue-'); // not a repository: worktrees are tests/process/children.test.mjs’s
  arrange.withAdapter(app.rt, {
    name: 'mock',
    async folderFor() {
      return folder;
    },
    async deliver(_session, _message, ctx) {
      const { child, handle } = ctx.persona;
      if (!child) {
        for (let i = 1; i <= 5; i++) await ctx.tools.start_agent({ task: `Read part ${i} of the queue.` });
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

const rowOf = (/** @type {import('@playwright/test').Page} */ page, /** @type {string} */ name) =>
  page.locator('.agents-sec li.agent-row').filter({ has: page.locator('.agent-btn b', { hasText: new RegExp(`^${name}$`) }) });

test('a fifth agent started at once waits for a place, says so on its row and line, and starts when one frees', async ({ page }) => {
  const indexer = arrange.agentIn(app.rt, room.id, 'indexer');
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  app.rt.turnService.run(indexer.id, { kind: 'user', text: 'Go' });
  await expect.poll(() => finish.size).toBe(4);
  // Four may be at work before the indexer’s fifth start_agent call has run.
  const queued = () => Object.values(app.store.state.personas).find((/** @type {any} */ p) => p.child?.queued);
  await expect.poll(() => Boolean(queued())).toBe(true);
  const fifth = /** @type {any} */ (queued()).handle;
  await expect(rowOf(page, fifth)).toContainText('Waits for a place');
  await page.locator('a.replies').last().click();
  const line = page.locator('aside.sidepanel .sys-line').filter({ hasText: fifth });
  await expect(line).toHaveText(`indexer started ${fifth} · waits for a place`);
  finish.get([...finish.keys()][0])?.('Part 1 retries.');
  await expect(line).toHaveText(`indexer started ${fifth} · at work`);
  await expect(rowOf(page, fifth)).not.toContainText('Waits for a place');
  await expect.poll(() => finish.has(fifth)).toBe(true);
  for (const done of finish.values()) done('Read.');
});
