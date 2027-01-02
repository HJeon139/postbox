// What a review’s pictures do across a turn’s life (#2581, server/review-pictures.mjs and review-picture-reads.mjs):
// what a read returns is held apart from what its turn carried, and on a host never settles; a read on a host whose
// agent can’t take its pictures in the answer asks for them, and the next turn, which the ask starts, carries them,
// whether or not the agent owes the review its word; a fresh conversation keeps only what its own attempt carries; and a
// picture whose file went as a turn or a read sent it stays due.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { formatMessage } from '../server/adapters/guide.mjs';
import { pictureParts } from '../server/adapters/turn-pictures.mjs';
import { onTool } from '../server/remote/turns-tools.mjs';
import { tidyTyped } from '../server/review-picture-grants.mjs';
import * as arrange from './arrange.mjs';
import { room, sized } from './review-pictures-room.mjs';

const imageNames = (/** @type {any} */ m) => (m?.pictures?.given ?? []).map((/** @type {any} */ p) => p.name);
const current = (/** @type {any} */ f) => f.rt.s.sessions[f.sb.id].reviewPictures?.[f.item().id];
const running = (/** @type {any} */ f, /** @type {any} */ se = f.sb) => f.rt.turns.get(se.id);

/**
 * A read_message from a host turn of se’s, answered through onTool as a host’s call is: send gets the reply. images: the
 * daemon said its shim and Postbox take a reply’s pictures (`features`).
 * @param {any} f @param {(m: any) => boolean} send @param {{ se?: any, images?: boolean }} [o]
 */
async function hostRead(f, send, { se = f.sb, images = false } = {}) {
  // The running turn as a host turn’s calls see it: Postbox’s own turn, on a host.
  const rt = { ...running(f, se), remote: { hostId: 'h1' } };
  const rts = { rt: f.rt, needed: new Map([['h1', { link: { send } }]]), applying: new Set(), byTurn: new Map([['ht_read', { sessionId: se.id, rt }]]) };
  await onTool(/** @type {any} */ (rts), 'h1', {
    turn: 'ht_read',
    id: `c_${Math.random()}`,
    name: 'read_message',
    args: { id: 'viz' },
    ...(images ? { images } : {}),
  });
}

test('a host read’s pictures are its reader’s once given, hold nothing on the record, and settle nothing its turn carried', async () => {
  const f = await room({ 'a.png': sized(1_400_000, 1), 'b.png': sized(1_400_000, 2) });
  arrange.setSession(f.rt, f.sb.id, { reviewPictures: {} });
  const read = await f.during('beta', async () => {
    const carried = imageNames(f.turnsOf('beta').at(-1).message);
    /** @type {any} */
    let wire;
    // The link drops as the reply goes: Postbox can’t tell the agent got it.
    await hostRead(
      f,
      (m) => {
        wire = m;
        return false;
      },
      { images: true },
    );
    const held = current(f).held.map((/** @type {any} */ h) => h.carried);
    return { carried, offered: wire.images.map((/** @type {any} */ i) => i.name), held };
  });
  const settled = [...current(f).names].sort();
  await f.during('beta');
  const next = imageNames(f.turnsOf('beta').at(-1).message);
  // The read’s b.png is beta’s from then on (#2581): if its reply was lost, read_message’s pictures gives it again.
  assert.deepEqual(
    { ...read, settled, next },
    {
      carried: ['a.png'],
      offered: ['b.png'],
      held: [['a.png']],
      settled: ['a.png', 'b.png'],
      next: [],
    },
  );
});

for (const [label, capabilities] of /** @type {const} */ ([
  ['files, by a backend that sees no tool’s image', { promptImages: 'files' }],
  ['paths, by a backend that sees no tool’s image', { promptImages: 'paths' }],
  ['Claude Code’s parts, through a host from before a reply carried pictures', { promptImages: 'parts', images: true }],
]))
  test(`a host read of a review its agent wasn’t asked to review, by ${label}, asks for them, and its next turn carries them`, async () => {
    const f = await room(undefined, capabilities, { author: 'gamma' });
    /** @type {any} */
    let wire;
    // A turn that replies, as an agent’s does: one that ends with none fails, and a failed agent waits for the person.
    await f.during('alpha', async (c) => {
      await hostRead(
        f,
        (m) => {
          wire = m;
          return true;
        },
        { se: f.sa },
      );
      c.text('Read it.');
    });
    await f.idle();
    for (let tries = 0; tries < 50 && !f.turnsOf('alpha').some((g) => imageNames(g.message).length); tries++) await sleep(10);
    await f.idle();
    assert.equal(wire.images, undefined);
    assert.match(wire.text, /This read can’t carry the pictures of revision 1 here/);
    assert.match(wire.text, /Postbox sends these with your next turn’s message, which starts once this turn ends: chart\.png\./);
    const carried = f.turnsOf('alpha').filter((g) => imageNames(g.message).length);
    assert.deepEqual(
      carried.map((g) => imageNames(g.message)),
      [['chart.png']],
      'one turn carries them, the one the ask started',
    );
    assert.deepEqual(f.rt.s.sessions[f.sa.id].reviewPictures?.[f.item().id]?.ask?.names ?? [], [], 'and the ask is answered');
    await f.during('alpha');
    assert.deepEqual(imageNames(f.turnsOf('alpha').at(-1).message), [], 'not again');
  });

test('a fresh conversation keeps only what its own attempt carries, so a picture the old one had goes again', async () => {
  const f = await room(
    { 'a.png': sized(1_400_000, 1), 'b.png': sized(1_400_000, 2) },
    { promptImages: 'files' },
    {
      before: (adapter) => adapter.queue('beta', async (c) => c.saveState({ kiroSessionId: 'first' })),
    },
  );
  const first = imageNames(f.asked().message);
  const retry = await f.during('beta', async (c) => {
    c.saveState({ kiroSessionId: null });
    c.saveState({ kiroSessionId: 'fresh' });
    return imageNames(f.turnsOf('beta').at(-1).message);
  });
  // Given as files to open, on this backend: kept as filed, apart from what reached it as images (#2581).
  const settled = [...current(f).names, ...(current(f).filed ?? [])];
  await f.during('beta');
  assert.deepEqual(
    { first, retry, settled, next: imageNames(f.turnsOf('beta').at(-1).message) },
    { first: ['a.png'], retry: ['b.png'], settled: ['b.png'], next: ['a.png'] },
  );
});

test('a picture whose file went as Claude Code’s parts were made is named as not sent, before the prompt is written, and the next turn carries it', async () => {
  const f = await room();
  arrange.setSession(f.rt, f.sb.id, { reviewPictures: {} });
  const real = fs.openSync;
  let failed = false;
  // The first open of a typed copy as the turn’s parts are made fails, as a file gone by then would.
  // @ts-expect-error a stand-in for the one open
  fs.openSync = (/** @type {any} */ p, /** @type {any[]} */ ...args) => {
    if (!failed && String(p).includes('.typed')) {
      failed = true;
      throw Object.assign(new Error('gone'), { code: 'ENOENT' });
    }
    return real(p, ...args);
  };
  syncBuiltinESMExports();
  /** @type {any} */
  let seen = {};
  try {
    await f.during('beta', async () => {
      const { message } = f.turnsOf('beta').at(-1);
      // As the adapter gets it, before it writes the prompt: what the parts left out is known.
      const missing = (message.pictures.missing ?? []).map((/** @type {any} */ m) => m.name);
      seen = { missing, prompt: formatMessage(message), images: pictureParts(message).filter((p) => p.type === 'image').length };
    });
  } finally {
    fs.openSync = real;
    syncBuiltinESMExports();
  }
  assert.ok((await readFile(join(f.root, 'work', 'figs', 'chart.png'))).length > 0, 'the review still shows it');
  const settled = current(f)?.names ?? [];
  await f.during('beta');
  assert.equal(failed, true);
  assert.deepEqual({ missing: seen.missing, images: seen.images }, { missing: ['chart.png'], images: 0 });
  assert.match(seen.prompt, /Not sent, as its file went as this message was made: chart\.png/);
  assert.doesNotMatch(seen.prompt, /come with this message: chart\.png/);
  assert.deepEqual({ settled, next: imageNames(f.turnsOf('beta').at(-1).message) }, { settled: [], next: ['chart.png'] });
});

test('a review updated while a read reads a picture’s bytes gives its text and says to read again, not an error', async () => {
  const f = await room({ 'a.png': sized(1000, 1), 'b.png': sized(1000, 2) }, undefined, { perReview: 1, author: 'gamma' });
  const path = f.asked().message.pictures.given[0].path;
  const { open: oldOpen, readFile: oldRead, rm: oldRm } = fs.promises;
  const reached = Promise.withResolvers();
  const barrier = Promise.withResolvers();
  const removed = Promise.withResolvers();
  let opens = 0;
  const hold = () => {
    reached.resolve();
    return barrier.promise;
  };
  fs.promises.rm = async (file, options) => {
    await oldRm(file, options);
    if (file === path) removed.resolve();
  };
  // Held as the read takes the picture’s bytes: its second open of the copy (one checks it as fitWithin finds it), or a
  // whole-file read, as an earlier read took them.
  fs.promises.open = /** @type {any} */ (
    async (/** @type {any} */ p, /** @type {any[]} */ ...a) => {
      if (p === path && ++opens === 2) await hold();
      return oldOpen(p, ...a);
    }
  );
  fs.promises.readFile = /** @type {any} */ (
    async (/** @type {any} */ p, /** @type {any[]} */ ...a) => {
      if (p === path) await hold();
      return oldRead(p, ...a);
    }
  );
  syncBuiltinESMExports();
  try {
    // alpha reads it, which no turn of its carried: a read gives no picture its reader has.
    const read = f.during('alpha', (c) => f.mcp(c, f.sa, 'read_message', { id: 'viz' }));
    try {
      await Promise.race([reached.promise, read.then(() => assert.fail('the read ended before taking the picture’s bytes'))]);
      assert.equal((await f.edit('Revision two ![B](figs/b.png)', ['b.png'])).result.isError, false);
      await tidyTyped(f.rt.store, f.t.id, f.item().id);
      assert.ok(fs.existsSync(path), 'the read still holds the old copy');
    } finally {
      barrier.resolve();
    }
    const out = await read;
    assert.equal(out.result.isError, false, out.result.content[0].text);
    assert.match(out.result.content[0].text, /changed to revision 2 while this read ran/);
    assert.equal(out.result.content.filter((/** @type {any} */ p) => p.type === 'image').length, 0);
    await removed.promise;
    assert.equal(fs.existsSync(path), false, 'the old copy went after the read released it');
  } finally {
    fs.promises.open = oldOpen;
    fs.promises.readFile = oldRead;
    fs.promises.rm = oldRm;
    syncBuiltinESMExports();
    await f.idle();
  }
});
