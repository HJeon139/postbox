// #2581, round 13, the code-quality review’s P2 4: a review with no pictures owes its reviewer none, so a turn start
// plans nothing for it and writes no record, however many such reviews wait on the agent.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { picturesDue } from '../server/review-pictures.mjs';
import { room } from './review-pictures-room.mjs';

test('#2581 reviews with no pictures that wait on a reviewer make no picture record and no picture work', async () => {
  const f = await room();
  // alpha shows 20 more reviews, each with no picture, all requiring beta.
  await f.during('alpha', async (/** @type {any} */ c) => {
    for (let i = 0; i < 20; i++) {
      const { files: _, ...block } = f.block('Words only.', [], `text-${i}`);
      const out = await f.mcp(c, f.sa, 'show_block', { block });
      assert.equal(out.result.isError, false, out.result.content[0].text);
    }
    c.text('Shown.');
  });
  const ids = new Set(
    f.rt.store
      .items(f.t.id)
      .filter((/** @type {any} */ i) => i.block?.id?.startsWith('text-'))
      .map((/** @type {any} */ i) => i.id),
  );
  assert.equal(ids.size, 20);
  await f.during('beta');
  const records = Object.keys(f.rt.store.pending.session(f.sb.id).reviewPictures ?? {});
  assert.deepEqual(
    records.filter((id) => ids.has(id)),
    [],
    'no record for a review with no pictures',
  );
  const se = f.rt.s.sessions[f.sb.id];
  assert.equal(picturesDue(f.rt, se, { id: 't' }, { kind: 'user', text: 'x' }), false, 'and a turn start has no picture work');
});
