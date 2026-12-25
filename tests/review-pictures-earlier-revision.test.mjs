// A reviewer can look at a picture as an earlier revision of a review showed it, one the current revision replaced or
// removed included, for the revisions whose files the review still keeps (#2731; designs/architecture/
// review-pictures.md, “Earlier revisions”): read_message { id, version, pictures } gives it by the routes a current
// picture takes, and says plainly what it can’t give.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { onTool } from '../server/remote/turns-tools.mjs';
import { png } from './png.mjs';
import { imageParts, room } from './review-pictures-room.mjs';

const FIRST = png(40, 30);
const SECOND = png(40, 30, 0, 0x20);
const OLD = png(30, 20);
const sha = (/** @type {Buffer} */ b) => createHash('sha256').update(b).digest('hex');
const textOf = (/** @type {any} */ out) => out.result.content.map((/** @type {any} */ p) => p.text ?? '').join('\n');
const recordOf = (/** @type {any} */ f, /** @type {any} */ se) => f.rt.store.pending.session(se.id).reviewPictures?.[f.item().id];

/**
 * A room whose review showed chart.png and old.png at revision 1, and at revision 2 another chart.png and no old.png.
 * beta’s turns for either revision only reply. @param {any} [capabilities] @param {{ author?: string }} [o]  author: who shows it, alpha unless given
 */
async function revisedRoom(capabilities, o) {
  const f = await room({ 'chart.png': FIRST, 'old.png': OLD }, capabilities, o);
  await writeFile(join(f.root, 'work', 'figs', 'chart.png'), SECOND);
  const updated = await f.edit('![chart.png](figs/chart.png)\nRevised.', ['chart.png']);
  assert.equal(updated.result.isError, false, textOf(updated));
  await f.idle();
  assert.equal(f.item().revision, 2);
  return f;
}

/** A read_message in a turn of handle’s here, with these arguments. @param {any} f @param {string} handle @param {any} args */
const readIn = (f, handle, args) =>
  f.during(handle, async (/** @type {any} */ c) => {
    const out = await f.mcp(c, handle === 'beta' ? f.sb : f.sa, 'read_message', { id: 'viz', ...args });
    c.text('Read.');
    return out;
  });

test('#2731 a read that names an earlier revision gives a picture as that revision showed it, replaced or removed since', async () => {
  const f = await revisedRoom();
  const before = structuredClone(recordOf(f, f.sb));
  const out = await readIn(f, 'beta', { version: 1, pictures: ['chart.png', 'old.png'] });
  assert.deepEqual(
    imageParts(out).map((/** @type {any} */ p) => sha(Buffer.from(p.data, 'base64'))),
    [sha(FIRST), sha(OLD)],
    'revision 1’s bytes, not revision 2’s',
  );
  assert.match(textOf(out), /This text is revision 2’s: version gives an earlier revision’s pictures, not its text\./);
  assert.match(textOf(out), /The pictures of revision 1 follow, each after its name: chart\.png, old\.png\./);
  assert.deepEqual(recordOf(f, f.sb), before, 'and its record of the current revision is as it was');
});

test('#2731 a read that names an earlier revision and no pictures says which it showed, and gives none', async () => {
  const f = await revisedRoom();
  const out = await readIn(f, 'beta', { version: 1 });
  assert.equal(imageParts(out).length, 0);
  assert.match(
    textOf(out),
    /Revision 1 showed these pictures: chart\.png, old\.png\. read_message \{ id: "it_\w+", version: 1, pictures: \["chart\.png"\] \} gives one as it was then\./,
  );
});

test('#2731 its author’s read of an earlier revision that names no pictures gives no image', async () => {
  const f = await revisedRoom();
  const out = await readIn(f, 'alpha', { version: 1 });
  assert.equal(imageParts(out).length, 0);
  assert.doesNotMatch(textOf(out), /\.typed\//, 'nor a path to a copy');
});

test('#2731 a version the review hasn’t, a picture that revision hadn’t, and pictures on a later page are each said plainly', async () => {
  const f = await revisedRoom();
  assert.match(
    textOf(await readIn(f, 'beta', { version: 5, pictures: ['chart.png'] })),
    /This review has revisions 1 to 2, so that version gives no pictures\./,
  );
  const unknown = await readIn(f, 'beta', { version: 1, pictures: ['nope.png'] });
  assert.match(
    textOf(unknown),
    /Revision 1 of this review has no picture named “nope\.png”, so this read gives none\. Its pictures are: chart\.png, old\.png\./,
  );
  const later = await readIn(f, 'beta', { from: 1, pictures: ['chart.png'] });
  assert.equal(imageParts(later).length, 0);
  assert.match(textOf(later), /pictures come with a review’s first page, so this read gives none/);
});

test('#2731 a revision too old to have its file says so, and still gives the ones kept', async () => {
  const f = await room({ 'chart.png': FIRST, 'keep.png': OLD });
  // A review keeps the 8 files it replaced last: the ninth replacement lets revision 1’s chart.png go.
  for (let i = 1; i <= 9; i++) {
    await writeFile(join(f.root, 'work', 'figs', 'chart.png'), png(40, 30, 0, i));
    const updated = await f.edit(`![chart.png](figs/chart.png)\nRevision ${i + 1}.`, ['chart.png', 'keep.png']);
    assert.equal(updated.result.isError, false, textOf(updated));
    await f.idle();
  }
  const out = await readIn(f, 'beta', { version: 1, pictures: ['chart.png', 'keep.png'] });
  assert.match(textOf(out), /Revision 1’s chart\.png can’t be had again, as a review keeps only the 8 files it replaced last\./);
  assert.deepEqual(
    imageParts(out).map((/** @type {any} */ p) => sha(Buffer.from(p.data, 'base64'))),
    [sha(OLD)],
  );
  const listed = await readIn(f, 'beta', { version: 1 });
  assert.match(textOf(listed), /Revision 1 showed these pictures: keep\.png\..* Revision 1’s chart\.png can’t be had again/);
});

test('#2731 a verdict after only an earlier revision’s pictures records not-received: they aren’t the current one’s', async () => {
  // gamma shows it; alpha isn’t asked, so it has only what its read gives: revision 1’s chart.png.
  const f = await revisedRoom(undefined, { author: 'gamma' });
  await f.during('alpha', async (/** @type {any} */ c) => {
    const read = await f.mcp(c, f.sa, 'read_message', { id: 'viz', version: 1, pictures: ['chart.png'] });
    assert.equal(imageParts(read).length, 1);
    assert.equal(f.rt.turns.get(f.sa.id).picturesRead, undefined, 'the turn keeps nothing of it as read');
    const out = await f.mcp(c, f.sa, 'review_block', { blockId: 'viz', verdict: 'approve', revision: 2 });
    assert.equal(out.result.isError, false, textOf(out));
    c.text('Approved.');
  });
  assert.equal(recordOf(f, f.sa), undefined, 'and its session keeps no record of it');
  assert.equal((f.item().reviews ?? []).filter((/** @type {any} */ r) => r.handle === 'alpha').at(-1).pictures, 'not-received');
});

const SVG_FIRST = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30"/></svg>');
const SVG_SECOND = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><circle r="9"/></svg>');

/** A room whose review showed plan.svg at revision 1 and another plan.svg at revision 2. @param {any} [capabilities] */
async function svgRoom(capabilities) {
  const f = await room({ 'plan.svg': SVG_FIRST }, capabilities);
  await writeFile(join(f.root, 'work', 'figs', 'plan.svg'), SVG_SECOND);
  const updated = await f.edit('![plan.svg](figs/plan.svg)\nRevised.', ['plan.svg']);
  assert.equal(updated.result.isError, false, textOf(updated));
  await f.idle();
  return f;
}

test('#2731 an earlier revision’s SVG comes by its copy’s path, which the turn holds: its Read needs no card, and nothing else does', async () => {
  const { grantedRead } = await import('../server/review-picture-files.mjs');
  const { readFile } = await import('node:fs/promises');
  const f = await svgRoom();
  /** @type {string} */
  let path = '';
  await f.during('beta', async (/** @type {any} */ c) => {
    const out = await f.mcp(c, f.sb, 'read_message', { id: 'viz', version: 1, pictures: ['plan.svg'] });
    path = /- plan\.svg: (\S+)/.exec(textOf(out))?.[1] ?? '';
    assert.match(path, /\.typed\//, 'the path of a typed copy');
    assert.equal(sha(await readFile(path)), sha(SVG_FIRST), 'of revision 1’s bytes');
    const turn = f.rt.turns.get(f.sb.id);
    assert.equal(grantedRead(turn, 'Read', { file_path: path }), true, 'its Read is allowed without a card');
    assert.equal(grantedRead(turn, 'Read', { file_path: `${path}x` }), false, 'no other path is');
    assert.equal(grantedRead(turn, 'Read', { file_path: join(path, '..', '..', `${f.item().id}.files`) }), false, 'nor the review’s own folder');
    assert.equal(grantedRead(turn, 'Read', { file_path: join(f.root, 'data', 'events.jsonl') }), false, 'nor a file of Postbox’s data');
    assert.equal(grantedRead(turn, 'Write', { file_path: path }), false, 'nor another tool');
    assert.equal(grantedRead(turn, 'Bash', { command: `cat ${path}` }), false, 'nor a command');
    // Another session’s turn, running beside this one, holds none of it.
    await new Promise((ok, fail) => {
      f.adapter.queue('alpha', async (/** @type {any} */ a) => {
        try {
          assert.equal(grantedRead(f.rt.turns.get(f.sa.id), 'Read', { file_path: path }), false, 'another session’s turn isn’t let read it');
          ok(undefined);
        } catch (e) {
          fail(e);
        }
        a.text('Checked.');
      });
      f.rt.sendMessage(f.t.id, { text: '@alpha go' });
    });
    c.text('Read.');
  });
  await f.idle();
  assert.equal(grantedRead(f.rt.turns.get(f.sb.id), 'Read', { file_path: path }), false, 'nor is any turn once this one ended');
});

/** A read_message from a host turn of se’s, as onTool answers it; images: whether its daemon and shim carry pictures. */
async function hostRead(/** @type {any} */ f, /** @type {any} */ se, /** @type {any} */ args, images = false) {
  /** @type {any} */
  let wire;
  const rt = { ...f.rt.turns.get(se.id), remote: { hostId: 'h1' } };
  const link = { send: (/** @type {any} */ m) => (wire = m) && true };
  const rts = { rt: f.rt, needed: new Map([['h1', { link }]]), applying: new Set(), byTurn: new Map([['ht', { sessionId: se.id, rt }]]) };
  await onTool(/** @type {any} */ (rts), 'h1', {
    turn: 'ht',
    id: 'c1',
    name: 'read_message',
    args: { id: 'viz', ...args },
    ...(images ? { images: true } : {}),
  });
  assert.equal(wire.ok, true, wire.text);
  return { wire, turn: rt };
}

test('#2731 on a host, an earlier revision’s SVG has no route: the read gives no path, and holds nothing', async () => {
  const { grantedRead } = await import('../server/review-picture-files.mjs');
  const f = await svgRoom();
  await f.during('beta', async (/** @type {any} */ c) => {
    const { wire, turn } = await hostRead(f, f.sb, { version: 1, pictures: ['plan.svg'] }, true);
    assert.match(wire.text, /Not sent, as models take only PNG, JPEG, GIF and WebP: plan\.svg\. Postbox has no route/);
    assert.doesNotMatch(wire.text, /\.typed\//, 'no path to a file on this computer');
    assert.equal(wire.images, undefined);
    // A typed copy is named by its bytes’ hash (review-picture-files.mjs, typedName).
    const held = [...(turn.pictureReads?.keys() ?? [])];
    assert.equal(
      held.some((p) => p.includes(sha(SVG_FIRST).slice(0, 32))),
      false,
      'the turn holds no copy of revision 1’s',
    );
    assert.equal(grantedRead(turn, 'Read', { file_path: join(f.root, 'data', 'reviews') }), false);
    c.text('Read.');
  });
});

test('#2731 on a host that carries a tool’s pictures, an earlier revision’s PNG comes in the answer', async () => {
  const f = await revisedRoom();
  await f.during('beta', async (/** @type {any} */ c) => {
    const { wire } = await hostRead(f, f.sb, { version: 1, pictures: ['chart.png'] }, true);
    assert.deepEqual(
      wire.images?.map((/** @type {any} */ i) => sha(Buffer.from(i.data, 'base64'))),
      [sha(FIRST)],
    );
    c.text('Read.');
  });
});

for (const [label, capabilities, viaHost] of /** @type {const} */ ([
  ['an agent that opens only the files its turn named (Kiro, Antigravity)', { promptImages: 'files', images: false }, false],
  ['a hosted agent whose tool answers carry no picture', { promptImages: 'paths', images: false }, true],
])) {
  test(`#2731 ${label} asks for an earlier revision’s picture, and its next turn carries it, once`, async () => {
    const f = await revisedRoom(capabilities);
    const before = f.turnsOf('beta').length;
    const text = await f.during('beta', async (/** @type {any} */ c) => {
      const args = { version: 1, pictures: ['chart.png'] };
      const t = viaHost ? (await hostRead(f, f.sb, args)).wire.text : textOf(await f.mcp(c, f.sb, 'read_message', { id: 'viz', ...args }));
      f.adapter.queue('beta', async (/** @type {any} */ c2) => c2.text('Figures received.'));
      c.text('Asked.');
      return t;
    });
    assert.match(text, /Postbox sends these with your next turn’s message, which starts once this turn ends: chart\.png\./);
    assert.doesNotMatch(text, /\.typed\//, 'no path it can’t open in this turn');
    await f.idle();
    const turns = f.turnsOf('beta').slice(before);
    assert.equal(turns.length, 2, 'the turn that read, and the one its ask started');
    const next = turns[1];
    assert.deepEqual(
      next.message.pictures.given.map((/** @type {any} */ p) => [p.name, p.revision, p.sha256]),
      [['chart.png', 1, sha(FIRST)]],
      'revision 1’s chart.png',
    );
    const said = formatMessage(next.message, next.ctx.pathOf);
    assert.match(said, /The pictures of revision 1 of review it_\w+ that your read_message asked for come with this message: chart\.png\./);
    assert.equal(
      next.ctx.pathOf(next.message.pictures.given[0]),
      next.message.pictures.given[0].path,
      'at its copy’s path, though the review no longer shows it',
    );
    if (capabilities.promptImages === 'files') assert.ok(next.ctx.readFiles.includes(next.message.pictures.given[0].path), 'and its turn may open the copy');
    assert.equal(recordOf(f, f.sb).past, undefined, 'the ask is settled');
    await f.during('beta');
    assert.equal(f.turnsOf('beta').at(-1).message.pictures, undefined, 'and no later turn carries it again');
  });
}

test('#2731 a turn for a revised review says how to see a picture as an earlier revision showed it', async () => {
  const f = await revisedRoom();
  const turn = f.turnsOf('beta').find((g) => g.message.pictures?.taken?.some((/** @type {any} */ t) => t.revision === 2));
  assert.match(
    formatMessage(turn.message, turn.ctx.pathOf),
    /To see one as an earlier revision showed it: read_message \{ id: "it_\w+", version: 1, pictures: \["chart\.png"\] \}\./,
  );
  const first = f.turnsOf('beta')[0];
  assert.doesNotMatch(formatMessage(first.message, first.ctx.pathOf), /as an earlier revision showed it/, 'a first revision has none earlier');
});
