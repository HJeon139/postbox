// #2581 with #2417: a temporary agent may revise the review of the agent that started it. That revision is the review’s
// like any other, so a reviewer’s next turn carries only the pictures that changed and names the rest, and its verdict
// records what it had.

import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { png } from './png.mjs';
import { room } from './review-pictures-room.mjs';

test('#2581 a temporary agent’s revision of its starter’s review sends beta only the changed picture', async () => {
  // gamma shows the review; alpha is a temporary agent gamma started.
  const f = await room({ 'chart.png': png(40, 30), 'b.png': png(30, 20) }, undefined, { author: 'gamma' });
  const { store } = f.rt;
  store.emit('persona', { ...store.pending.persona(f.sa.personaId), child: { by: f.sg.id, parent: f.sg.personaId } });
  await writeFile(join(f.root, 'work', 'figs', 'b.png'), png(30, 20, 0, 0x30));
  // Who must approve it stays its author’s to decide (#2417), so the update leaves required out.
  const { required: _r, ...block } = f.block('![chart.png](figs/chart.png)\n![b.png](figs/b.png)\nRevised.');
  const updated = await f.during('alpha', (c) => f.mcp(c, f.sa, 'update_block', { block }));
  assert.equal(updated.result.isError, false, updated.result.content[0].text);
  assert.equal(f.item().revision, 2);
  assert.ok(f.item().actedBy?.length, 'recorded as acted by the temporary agent');
  await f.during('beta', async (c) => {
    const out = await f.mcp(c, f.sb, 'review_block', { blockId: 'viz', verdict: 'approve', revision: 2 });
    assert.equal(out.result.isError, false, out.result.content[0].text);
    c.text('Approved.');
  });
  const turn = f.turnsOf('beta').find((g) => g.message.pictures?.taken?.some((/** @type {any} */ t) => t.revision === 2));
  assert.ok(turn, 'a turn of beta’s carries revision 2’s pictures');
  assert.deepEqual(
    turn.message.pictures.given.map((/** @type {any} */ p) => [p.name, p.revision]),
    [['b.png', 2]],
  );
  assert.deepEqual(
    turn.message.pictures.taken[0].earlier.map((/** @type {any} */ e) => e.name),
    ['chart.png'],
  );
  const entry = (f.item().reviews ?? []).filter((/** @type {any} */ r) => r.handle === 'beta').at(-1);
  assert.equal(entry.pictures, 'received');
});
