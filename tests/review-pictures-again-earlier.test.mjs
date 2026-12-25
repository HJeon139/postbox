// #2581, round 13: after a text-only revision, a reader whose read can’t carry the pictures (one that opens files,
// here or on a host, or one on a host that sees no image in a tool’s answer) names one with read_message’s pictures.
// The turn that ask starts carries it, unchanged though it is: the changed-only rule doesn’t name it as given then.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { onTool } from '../server/remote/turns-tools.mjs';
import { png } from './png.mjs';
import { room } from './review-pictures-room.mjs';

let calls = 0;
/** A read_message from a host turn of beta’s, with these arguments, as onTool answers it: its text. @param {any} f @param {any} args */
async function hostRead(f, args) {
  /** @type {any} */
  let wire;
  const rt = { ...f.rt.turns.get(f.sb.id), remote: { hostId: 'h1' } };
  const send = (/** @type {any} */ m) => {
    wire = m;
    return true;
  };
  const rts = { rt: f.rt, needed: new Map([['h1', { link: { send } }]]), applying: new Set(), byTurn: new Map([['ht', { sessionId: f.sb.id, rt }]]) };
  await onTool(/** @type {any} */ (rts), 'h1', { turn: 'ht', id: `e${++calls}`, name: 'read_message', args: { id: 'viz', ...args } });
  assert.equal(wire.ok, true, wire.text);
  return /** @type {string} */ (wire.text);
}

/** A read_message here, in a turn of beta’s: its text. @param {any} f @param {any} c @param {any} args */
async function localRead(f, c, args) {
  const out = await f.mcp(c, f.sb, 'read_message', { id: 'viz', ...args });
  assert.equal(out.result.isError, false, out.result.content[0].text);
  return out.result.content.map((/** @type {any} */ p) => p.text ?? '').join('\n');
}

const READERS = [
  { label: 'a reader here that opens files', capabilities: { promptImages: 'files' }, host: false },
  { label: 'a reader on a host that opens files', capabilities: { promptImages: 'files' }, host: true },
  { label: 'a reader on a host whose Postbox carries no image in a tool’s answer', capabilities: { promptImages: 'parts', images: true }, host: true },
];

for (const { label, capabilities, host } of READERS)
  test(`#2581 ${label}: after a text-only revision, a named read’s turn carries the picture it names`, async () => {
    const f = await room({ 'chart.png': png(40, 30) }, capabilities);
    const updated = await f.during('alpha', (c) => f.mcp(c, f.sa, 'update_block', { block: f.block('![chart.png](figs/chart.png)\nRevised words.') }));
    assert.equal(updated.result.isError, false, updated.result.content[0].text);
    assert.equal(f.item().revision, 2);
    await f.during('beta', async (c) => {
      const out = await f.mcp(c, f.sb, 'review_block', { blockId: 'viz', verdict: 'approve', revision: 2 });
      assert.equal(out.result.isError, false, out.result.content[0].text);
      c.text('Approved.');
    });
    const named = f.turnsOf('beta').find((g) => g.message.pictures?.taken?.some((/** @type {any} */ t) => t.revision === 2));
    assert.deepEqual(
      named?.message.pictures.taken[0].earlier?.map((/** @type {any} */ e) => e.name),
      ['chart.png'],
      'revision 2’s turn named the picture as given at revision 1',
    );
    const before = f.turnsOf('beta').length;
    const text = await f.during('beta', async (c) => {
      const t = host ? await hostRead(f, { pictures: ['chart.png'] }) : await localRead(f, c, { pictures: ['chart.png'] });
      f.adapter.queue('beta', async (/** @type {any} */ cc) => cc.text('Figures received.'));
      c.text('Asked.');
      return t;
    });
    assert.match(text, /Postbox sends these with your next turn’s message, which starts once this turn ends: chart\.png\./);
    for (let i = 0; i < 50 && f.turnsOf('beta').length < before + 2; i++) await new Promise((r) => setTimeout(r, 10));
    await f.idle();
    const turn = f.turnsOf('beta').at(-1);
    assert.equal(f.turnsOf('beta').length, before + 2, 'the ask started one turn');
    assert.deepEqual(
      (turn.message.pictures?.given ?? []).map((/** @type {any} */ p) => [p.name, p.revision]),
      [['chart.png', 2]],
      'the turn the ask started carries the picture it named',
    );
    const said = formatMessage(turn.message, turn.ctx.pathOf);
    assert.match(said, /The pictures of revision 2 of review it_\w+ that your read_message asked for come with this message: chart\.png\./);
    assert.doesNotMatch(said, /Unchanged since you were given them/);
    assert.doesNotMatch(said, /none of them came with it/);
    assert.deepEqual(f.rt.store.pending.session(f.sb.id).reviewPictures[f.item().id].ask?.names ?? [], [], 'and its ask owes nothing');
  });
