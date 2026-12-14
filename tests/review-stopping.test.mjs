// Postbox stops while a review’s comment is being stored (#2217, designs/architecture/review-move.md, “When something
// fails”): the store closes only once it’s in, so it’s there after the restart, as its sender was told.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { start } from '../server/index.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { tempDir } from './temp-dirs.mjs';

process.env.POSTBOX_BACKENDS = 'mock';

test('#2217 Postbox stopping waits for a comment being stored, and has it after a restart', async (t) => {
  const dataDir = tempDir('pb-review-stop-');
  const app = await start({ port: 0, dataDir, quiet: true, claudeHome: dataDir, listen: false });
  /** @type {Promise<void> | undefined} */
  let closing;
  t.after(() => (closing ??= app.close()));
  const { rt, store } = app;
  store.emit('project', { id: 'p1', name: 'P', folder: dataDir });
  const room = rt.createThread({ projectId: 'p1', title: 'T', personaIds: ['writer', 'reader'].map((handle) => rt.createPersona({ handle }).id) });
  const tools = (/** @type {string} */ handle) => rt.toolsFor(arrange.agentIn(rt, room.id, handle).id);
  const block = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown', content: 'One.\nTwo.' };
  assert.equal(tools('writer').show_block({ block }).ok, true);
  const { id } = store.pending.items(room.id).find((/** @type {any} */ i) => i.block?.id === 'plan');
  let letGo = () => {};
  const held = new Promise((ok) => (letGo = () => ok(undefined)));
  let asked = () => {};
  const opening = new Promise((ok) => (asked = () => ok(undefined)));
  const { io } = store;
  store.io = {
    ...io,
    open: async (/** @type {string} */ path, /** @type {any[]} */ ...rest) => {
      if (path.includes('reviews') && path.endsWith('.jsonl')) {
        asked();
        await held;
      }
      return io.open(path, ...rest);
    },
  };
  const said = tools('reader').review_block({ blockId: 'plan', comments: [{ line: 1, text: 'Why?' }] });
  await opening;
  closing = app.close();
  // The rest of the stop is over by then, and only the comment is left.
  await new Promise((ok) => setTimeout(ok, 300));
  letGo();
  assert.equal((await said).ok, true, (await said).message);
  await closing;
  const again = await new Store(dataDir).load();
  assert.equal(again.item(room.id, id).review.counts.open, 1);
  await again.close();
});
