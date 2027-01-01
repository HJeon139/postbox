// A topic thread’s line of who is in it (#2584, app/js/in-thread.mjs): a temporary agent is named while it works there and
// not once it’s done, and a room agent that spoke there drops off when it’s removed from the room, though both stay
// among the thread’s speakers. A scripted backend plays the agents; start_agent and all that follows is the runtime’s own.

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
  app = await startPostbox('thread-line');
  const folder = tempDir('pb-thread-line-');
  arrange.withAdapter(app.rt, {
    name: 'mock',
    async folderFor() {
      return folder;
    },
    async deliver(_session, message, ctx) {
      const { child, handle } = ctx.persona;
      if (!child && message.kind === 'notice') return ctx.text('Thanks.');
      if (!child) {
        await ctx.tools.start_agent({ task: 'Check the retry path in the queue, and say what it does.' });
        return ctx.text('On it.');
      }
      ctx.text(await new Promise((done) => finish.set(handle, done)));
    },
  });
  room = Object.values(app.store.state.threads).find((/** @type {any} */ t) => t.title === 'Index planning');
});
test.afterAll(() => app?.stop());
failOnPageErrors(test);

test('#2584 the line names a temporary agent while it works and not once it’s done, and drops a room agent removed from the room', async ({ page }) => {
  const children = () => Object.values(app.store.state.personas).filter((/** @type {any} */ p) => p.child);
  app.rt.turnService.run(arrange.agentIn(app.rt, room.id, 'indexer').id, { kind: 'user', text: 'Go' });
  await expect.poll(() => finish.size).toBe(1);
  const [name] = finish.keys();
  const child = arrange.agentIn(app.rt, room.id, name);
  const { topicId } = app.store.state.personas[child.personaId].child;
  const passer = app.rt.ensureSession(room.id, app.rt.createPersona({ handle: 'passer-by', backend: 'mock' }).id);
  for (const se of [passer, child])
    arrange.post(app.rt, topicId, { kind: 'agent', sessionId: se.id, personaId: se.personaId, handle: se.handle, text: 'Looking.', status: 'done' });
  await page.goto(`${app.origin}/#/t/${room.id}/side/${topicId}`);
  await synced(page, app);
  const line = page.locator('aside.sidepanel .sp-agents p');
  await expect(line).toHaveText(`indexer, passer-by and ${name} are in this thread.`);

  finish.get(name)?.('It retries three times.');
  await expect.poll(() => children().length, { message: 'it finished and left' }).toBe(0);
  await expect(line, 'finished, it isn’t named').toHaveText('indexer and passer-by are in this thread.');
  app.rt.deleteSession(passer.id);
  await expect(line, 'removed from the room, it isn’t named').toHaveText('indexer is in this thread.');
  // The Threads page’s row for it names the same agents.
  await page.goto(`${app.origin}/#/p/${room.projectId}/threads`);
  const card = page.locator(`a.thread-card[href$="${topicId}"] .small.dim`);
  await expect(card).toContainText(' · indexer · ');
  await expect(card).not.toContainText(/passer-by|, /);
});
