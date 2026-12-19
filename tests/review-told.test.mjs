// What a reader is told of a review’s comments that its item doesn’t have (#2217, designs/architecture/review-move.md,
// “Readers”): how many there are, and what a damaged file lost.

import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { test } from 'node:test';
import { servedReview } from '../server/review-route.mjs';
import { reviewText } from '../server/review-text.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { heldTurns, room } from './review-required-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

test('a review whose one comment finished on an older revision says where it is, in the singular', async () => {
  const s = room();
  assert.equal((await s.tools('critic').review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why first?' }] })).ok, true);
  assert.equal((await s.tools('critic').review_block({ blockId: 'plan', resolve: ['critic-1'] })).ok, true);
  await s.revise();
  const it = s.store.pending.item(s.t.id, s.item().id);
  const text = reviewText(s.store, it, 'critic').join('\n');
  assert.match(text, /It has 1 comment in 1 thread; read_message \{ id: "it_[^"]+" \} reads it a page at a time while Postbox is connected\.$/);
  await s.done();
});

test('#2217 a journal damaged since its last change: whoever reads the review whole is told how much is lost', async () => {
  const dir = tempDir('pb-review-told-');
  const s = room({ store: await new Store(dir).load() });
  for (const text of ['One.', 'Two.', 'Three.'])
    assert.equal((await s.tools('critic').review_block({ blockId: 'plan', comments: [{ line: 3, text }] })).ok, true);
  await s.store.flush();
  const { id } = s.item();
  await s.done();
  await s.store.close();
  const path = `${dir}/reviews/${s.t.id}/${id}.jsonl`;
  await fs.writeFile(path, (await fs.readFile(path, 'utf8')).replace('Two.', 'Tow.'));
  const store = await new Store(dir).load();
  const { rt: now } = heldTurns(store);
  const critic = arrange.agentIn(now, s.t.id, 'critic');
  const { message } = await now.toolsFor(critic.id).read_message({ id });
  assert.match(message, /- @critic: Three\.\n/);
  assert.match(message, /\n\n1 entry of its comments couldn’t be read: their file was damaged or cut short\.$/);
  assert.equal((await servedReview(now, s.t.id, id))?.lost, 1);
  await store.close();
});
