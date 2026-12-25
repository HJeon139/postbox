// What a read asks of an earlier revision’s pictures where its answer can’t carry them, and the turn that carries them
// (#2731; server/review-picture-past.mjs; designs/architecture/review-pictures.md, “Earlier revisions”): one turn
// for one ask, an ask that outlives a turn that never reached its agent and a new revision, and what is said plainly.

import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { withReviewPictures } from '../server/review-picture-reads.mjs';
import { mapHeld, picturesForgotten } from '../server/review-picture-record.mjs';
import * as arrange from './arrange.mjs';
import { png } from './png.mjs';
import { FIRST, recordOf, revisedRoom, SECOND, sha, textOf } from './review-pictures-revised-room.mjs';
import { imageParts, room } from './review-pictures-room.mjs';

/** A backend that opens only the files its turn named at its start, so a read of an earlier revision’s picture asks. */
const FILES = { promptImages: 'files', images: false };
const V1 = { id: 'viz', version: 1, pictures: ['chart.png'] };
const given = (/** @type {any} */ g) => (g.message.pictures?.given ?? []).map((/** @type {any} */ p) => [p.name, p.revision]);

test('#2731 two reads of an earlier revision in one turn start one turn for them, not two', async () => {
  const f = await revisedRoom(FILES);
  const before = f.turnsOf('beta').length;
  await f.during('beta', async (/** @type {any} */ c) => {
    await f.mcp(c, f.sb, 'read_message', V1);
    const again = textOf(await f.mcp(c, f.sb, 'read_message', { ...V1, pictures: ['old.png'] }));
    assert.match(again, /Postbox sends these with your next turn’s message, which starts once this turn ends: old\.png\./);
    f.adapter.queue('beta', async (/** @type {any} */ c2) => c2.text('Figures received.'));
    c.text('Asked.');
  });
  await f.idle();
  const turns = f.turnsOf('beta').slice(before);
  assert.equal(turns.length, 2, 'the turn that read, and one for both asks');
  assert.deepEqual(given(turns[1]), [
    ['chart.png', 1],
    ['old.png', 1],
  ]);
  assert.equal(recordOf(f, f.sb).past, undefined);
});

test('#2731 an ask for an earlier revision outlives a turn that never reached its agent: the next turn carries it', async () => {
  const f = await revisedRoom(FILES);
  await f.during('beta', async (/** @type {any} */ c) => {
    await f.mcp(c, f.sb, 'read_message', V1);
    // The turn its ask starts fails before it reaches the agent.
    f.adapter.queue('beta', async () => {
      throw Object.assign(new Error('The backend’s tools didn’t start.'), { notReached: true });
    });
    c.text('Asked.');
  });
  await f.idle();
  assert.deepEqual(recordOf(f, f.sb).past?.names, ['chart.png'], 'still asked for');
  await f.during('beta', async (/** @type {any} */ c) => c.text('Here.'));
  assert.deepEqual(given(f.turnsOf('beta').at(-1)), [['chart.png', 1]]);
  assert.equal(recordOf(f, f.sb).past, undefined, 'settled once a turn reached it');
});

test('#2731 an ask for an earlier revision outlives a new revision of its review', async () => {
  const f = await revisedRoom(FILES);
  const before = f.turnsOf('beta').length;
  await f.during('beta', async (/** @type {any} */ c) => {
    await f.mcp(c, f.sb, 'read_message', V1);
    // The author revises it again while beta’s turn still runs.
    await writeFile(join(f.root, 'work', 'figs', 'chart.png'), png(40, 30, 0, 0x60));
    const updated = await f.edit('![chart.png](figs/chart.png)\nRevised again.', ['chart.png']);
    assert.equal(updated.result.isError, false, textOf(updated));
    f.adapter.queue('beta', async (/** @type {any} */ c2) => c2.text('Figures received.'));
    c.text('Asked.');
  });
  await f.idle();
  assert.equal(f.item().revision, 3);
  const carried = f.turnsOf('beta').slice(before).flatMap(given);
  assert.ok(
    carried.some(([n, r]) => n === 'chart.png' && r === 1),
    'revision 1’s chart.png still came',
  );
});

test('#2731 one turn carries a picture of the current revision and the same name as an earlier revision showed it, each said apart', async () => {
  const f = await revisedRoom(FILES);
  // beta no longer has revision 2’s, and asked for revision 1’s.
  f.rt.sessions.update(f.sb.id, (/** @type {any} */ s) => {
    const r = s.reviewPictures[f.item().id];
    return { reviewPictures: { [f.item().id]: { revision: 2, scope: r.scope, names: [], past: { revision: 1, names: ['chart.png'], wakes: 0, at: 1 } } } };
  });
  await f.during('beta', async (/** @type {any} */ c) => c.text('Here.'));
  const turn = f.turnsOf('beta').at(-1);
  assert.deepEqual(
    turn.message.pictures.given.map((/** @type {any} */ p) => [p.name, p.revision, p.sha256]),
    [
      ['chart.png', 2, sha(SECOND)],
      ['chart.png', 1, sha(FIRST)],
    ],
  );
  const said = formatMessage(turn.message, turn.ctx.pathOf);
  assert.match(said, /The pictures of revision 2 of review it_\w+, which you’re asked to review come with this message: chart\.png\./);
  assert.match(said, /The pictures of revision 1 of review it_\w+ that your read_message asked for come with this message: chart\.png\./);
  assert.equal(said.match(/- chart\.png, of @alpha’s review “viz” \(it_\w+\), revision 2: /g)?.length, 1, 'revision 2’s is listed once, under its own line');
  assert.equal(said.match(/- chart\.png, of @alpha’s review “viz” \(it_\w+\), revision 1: /g)?.length, 1, 'and revision 1’s once, under its own');
  const record = recordOf(f, f.sb);
  assert.deepEqual([record.filed, record.past], [['chart.png'], undefined], 'revision 2’s is had, and the ask is settled');
});

test('#2731 a picture asked for of an earlier revision that the review let go of meanwhile is said no longer kept', async () => {
  const f = await revisedRoom(FILES);
  await f.during('beta', async (/** @type {any} */ c) => {
    await f.mcp(c, f.sb, 'read_message', V1);
    // As when eight more replacements pushed it out before the next turn.
    arrange.setItem(f.rt, f.t.id, f.item().id, { pastFiles: [] });
    f.adapter.queue('beta', async (/** @type {any} */ c2) => c2.text('Read.'));
    c.text('Asked.');
  });
  await f.idle();
  const turn = f.turnsOf('beta').at(-1);
  assert.match(
    formatMessage(turn.message, turn.ctx.pathOf),
    /No longer kept, as a review keeps only the 8 files it replaced last: chart\.png of revision 1 of review it_\w+, which your read_message asked for\./,
  );
  assert.equal(recordOf(f, f.sb).past, undefined, 'and it isn’t asked for again');
});

test('#2731 a read of an earlier revision in a turn that was stopped asks for nothing', async () => {
  const f = await revisedRoom(FILES);
  const se = f.rt.s.sessions[f.sb.id];
  const out = await withReviewPictures(f.rt, se, { id: 'tn_gone', closed: true }, V1, f.rt.memory.readMessage(se, V1));
  assert.match(out.message, /This turn was stopped, so Postbox asked for none of these: chart\.png\./);
  assert.equal(recordOf(f, f.sb).past, undefined);
});

test('#2731 a version that isn’t a revision’s number is said so, whatever it is', async () => {
  const f = await revisedRoom();
  const se = f.rt.s.sessions[f.sb.id];
  for (const version of [0, -1, 1.5, '1', 3, 1e9]) {
    const args = { id: 'viz', version, pictures: ['chart.png'] };
    const out = await withReviewPictures(f.rt, se, null, args, f.rt.memory.readMessage(se, args));
    assert.match(out.message, /This review has revisions 1 to 2, so that version gives no pictures\./, String(version));
    assert.equal(out.images, undefined, String(version));
  }
});

test('#2731 a read outside a turn gives an earlier revision’s SVG by its path, and holds nothing', async () => {
  const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30"/></svg>');
  const f = await room({ 'plan.svg': SVG });
  await writeFile(join(f.root, 'work', 'figs', 'plan.svg'), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"/>'));
  await f.edit('![plan.svg](figs/plan.svg)\nRevised.', ['plan.svg']);
  await f.idle();
  const se = f.rt.s.sessions[f.sb.id];
  const args = { id: 'viz', version: 1, pictures: ['plan.svg'] };
  const out = await withReviewPictures(f.rt, se, null, args, f.rt.memory.readMessage(se, args));
  assert.match(out.message, /- plan\.svg: \S+\.typed\//);
});

test('#2731 a read that names only a file the review no longer keeps gives no picture, and says so', async () => {
  const f = await revisedRoom();
  arrange.setItem(f.rt, f.t.id, f.item().id, { pastFiles: [] });
  const out = await f.during('beta', async (/** @type {any} */ c) => {
    const read = await f.mcp(c, f.sb, 'read_message', V1);
    c.text('Read.');
    return read;
  });
  assert.equal(imageParts(out).length, 0);
  assert.match(textOf(out), /Revision 1’s chart\.png can’t be had again, as a review keeps only the 8 files it replaced last\.$/, 'and nothing after it');
});

test('#2731 a record that only asks for an earlier revision, or only keeps what was had before, isn’t dropped or forgotten', async () => {
  const past = { revision: 1, names: ['chart.png'], wakes: 0, at: 1 };
  const held = [{ turn: 't1', carried: [] }];
  const records = /** @type {any} */ ({
    asks: { revision: 2, scope: 's', names: [], held, past },
    had: { revision: 2, scope: 's', names: [], held, before: { names: ['chart.png'] } },
    empty: { revision: 2, scope: 's', names: [], held },
  });
  assert.deepEqual(Object.keys(mapHeld(records, () => null, { drop: true })), ['asks', 'had'], 'only the one that holds nothing at all goes');
  const f = await revisedRoom(FILES);
  f.rt.sessions.update(f.sb.id, (/** @type {any} */ s) => ({ reviewPictures: { [f.item().id]: { ...s.reviewPictures[f.item().id], past } } }));
  picturesForgotten(f.rt, f.sb.id, undefined);
  assert.deepEqual(recordOf(f, f.sb), { revision: 2, scope: recordOf(f, f.sb).scope, names: [], past }, 'a conversation started over still owes the ask');
});

test('#2731 past the turns Postbox starts for one earlier revision, the ask stands and no turn starts', async () => {
  const f = await revisedRoom(FILES);
  const id = f.item().id;
  f.rt.sessions.update(f.sb.id, (/** @type {any} */ s) => ({
    reviewPictures: { [id]: { ...s.reviewPictures[id], past: { revision: 1, names: [], wakes: 3, at: 1 } } },
  }));
  const before = f.turnsOf('beta').length;
  const text = await f.during('beta', async (/** @type {any} */ c) => {
    const out = textOf(await f.mcp(c, f.sb, 'read_message', V1));
    c.text('Asked.');
    return out;
  });
  assert.match(text, /Postbox starts no turn for these, as it started enough for your reads already; your next turn’s message carries them/);
  await f.idle();
  assert.equal(f.turnsOf('beta').length, before + 1, 'no turn but the one that read');
  assert.deepEqual(recordOf(f, f.sb).past.names, ['chart.png'], 'and the ask stands');
});

test('#2731 an ask for an earlier revision that can’t be saved, or that a newer record refuses, says so and asks for nothing', async () => {
  const f = await revisedRoom(FILES);
  const se = f.rt.s.sessions[f.sb.id];
  const read = () => withReviewPictures(f.rt, se, null, V1, f.rt.memory.readMessage(se, V1));
  const id = f.item().id;
  // The session’s record is of a newer revision than the review this read read.
  f.rt.sessions.update(f.sb.id, (/** @type {any} */ s) => ({ reviewPictures: { [id]: { ...s.reviewPictures[id], revision: 9 } } }));
  assert.match((await read()).message, /The review changed while this read ran, so Postbox asked for none of these: chart\.png\./);
  assert.equal(recordOf(f, f.sb).past, undefined);
  Object.defineProperty(f.rt.store, 'writable', { get: () => false, configurable: true });
  try {
    assert.match((await read()).message, /Postbox can’t save an ask for these just now, as it can’t write its store: chart\.png\./);
  } finally {
    delete f.rt.store.writable;
  }
});

test('#2731 a command’s turn carries none of what a read asked for of an earlier revision', async () => {
  const { picturesDue } = await import('../server/review-pictures.mjs');
  const f = await revisedRoom(FILES);
  const id = f.item().id;
  f.rt.sessions.update(f.sb.id, (/** @type {any} */ s) => ({
    reviewPictures: { [id]: { ...s.reviewPictures[id], past: { revision: 1, names: ['chart.png'], wakes: 0, at: 1 } } },
  }));
  const se = f.rt.s.sessions[f.sb.id];
  assert.equal(picturesDue(f.rt, se, {}, { kind: 'user', text: 'Go.' }, 'h1'), true, 'a message’s turn has them to carry');
  assert.equal(picturesDue(f.rt, se, {}, { kind: 'user', text: '/compact', slash: true }, 'h1'), false, 'a command’s has none');
});

test('#2731 what a turn took of an earlier revision settles only its own ask, and only what reached the agent', async () => {
  const { pastSettled } = await import('../server/review-picture-record.mjs');
  const f = await revisedRoom(FILES);
  const id = f.item().id;
  const asked = (/** @type {number} */ revision) =>
    f.rt.sessions.update(f.sb.id, (/** @type {any} */ s) => ({
      reviewPictures: { [id]: { ...s.reviewPictures[id], past: { revision, names: ['chart.png', 'old.png'], wakes: 1, at: 1 } } },
    }));
  const took = { itemId: id, revision: 1, carried: ['chart.png'], omitted: [], asked: true, past: true };
  const settle = (/** @type {any} */ turn) => pastSettled(f.rt, f.sb.id, { id: 'tn_1', picturesPast: [took], ...turn }, f.rt.store.pending.session(f.sb.id));
  // Another earlier revision was asked for since: this turn’s isn’t that ask.
  asked(2);
  settle({});
  assert.deepEqual(recordOf(f, f.sb).past.names, ['chart.png', 'old.png']);
  // Its transport found the file gone as it sent it: it didn’t come.
  asked(1);
  settle({ picturesOut: [{ missing: [{ itemId: id, name: 'chart.png' }] }] });
  assert.deepEqual(recordOf(f, f.sb).past.names, ['chart.png', 'old.png']);
  // A host turn that may still be attached settles nothing yet.
  f.rt.sessions.update(f.sb.id, () => ({ remoteTurn: { state: 'running', rtTurn: 'tn_1' } }));
  settle({ remote: { hostId: 'h1' } });
  assert.deepEqual(recordOf(f, f.sb).past.names, ['chart.png', 'old.png']);
  f.rt.sessions.update(f.sb.id, () => ({ remoteTurn: null }));
  // It reached its agent: what it carried is no longer asked for, and the rest still is.
  settle({});
  assert.deepEqual(recordOf(f, f.sb).past.names, ['old.png']);
});
