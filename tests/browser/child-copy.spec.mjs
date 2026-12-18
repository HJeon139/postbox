// A temporary copy of a room agent (server/child-copy.mjs; designs/architecture/child-sessions.md, “Temporary copies of
// room agents”), as the page shows it: its line says whose copy it is, and it sits under the agent that started it.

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
  app = await startPostbox('child-copy');
  const folder = tempDir('pb-child-copy-'); // not a repository: worktrees are tests/process/children.test.mjs’s
  arrange.withAdapter(app.rt, {
    name: 'mock',
    async folderFor() {
      return folder;
    },
    async deliver(_session, _message, ctx) {
      const { child, handle } = ctx.persona;
      if (!child) {
        await ctx.tools.start_agent({ task: 'Check the sources the index cites.', agent: 'researcher' });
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

test('a copy of @researcher says whose copy it is on its line, and leaves when it’s done', async ({ page }) => {
  const indexer = arrange.agentIn(app.rt, room.id, 'indexer');
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  app.rt.turnService.run(indexer.id, { kind: 'user', text: 'Go' });
  await expect.poll(() => finish.size).toBe(1);
  const [name] = [...finish.keys()];
  await page.locator('a.replies').last().click();
  const line = page.locator('aside.sidepanel .sys-line');
  await expect(line).toHaveText([`indexer started ${name}, a copy of researcher · at work`]);
  finish.get(name)?.('Every source resolves.');
  await expect(line).toHaveText([`indexer started ${name}, a copy of researcher · finished`]);
});
