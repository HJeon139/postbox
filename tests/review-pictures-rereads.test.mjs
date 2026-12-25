// A reread of a review sends nothing its reader already has (#2581, review guide “Waits and waste”): a reviewer that
// has the current revision’s pictures, in the turn that carried them or a later one, and the author, whose own review
// it is, ask for none, which the first cases show by counting the reader’s turns with the read and without it; and no
// read gives again, as images, a picture its turn carried or a read before it in that turn gave.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { handleMcp } from '../server/mcp.mjs';
import { FILES, hostRead } from './review-pictures-asks-room.mjs';
import { imageParts, room } from './review-pictures-room.mjs';

const names = (/** @type {any} */ g) => (g?.message?.pictures?.given ?? []).map((/** @type {any} */ p) => p.name);

/** Waits until no turn runs and no follow-up waits to start one, or a while. @param {any} f */
async function settled(f) {
  for (let i = 0; i < 50; i++) {
    await sleep(10);
    await f.idle();
    if (
      !f.rt.delivery
        .sessionIds()
        .some((/** @type {string} */ id) => f.rt.delivery.waiting(id).some((/** @type {any} */ e) => e.retryId?.startsWith('review-pictures ')))
    )
      return;
  }
}

/** The waiting or taken follow-up entries of a session. @param {any} f @param {any} se */
const followUps = (f, se) => f.rt.delivery.inbox(se.id).filter((/** @type {any} */ e) => e.retryId?.startsWith('review-pictures ') && e.state !== 'stopped');

/**
 * beta, a hosted reviewer whose backend opens pictures as files, approves in the turn that carries them, and with
 * `reread` reads the review on its host in that turn and again in a later one: its turns, and what each read said.
 * @param {boolean} reread
 */
async function reviewer(reread) {
  /** @type {string[]} */
  const texts = [];
  const f = await room(undefined, FILES, {
    before: (adapter, { rt, sb }) =>
      adapter.queue('beta', async (/** @type {any} */ c) => {
        const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'review_block', arguments: { blockId: 'viz', verdict: 'approve' } } };
        const approved = await handleMcp(rt, sb.id, call, new URL(c.mcpUrl).searchParams.get('turn'));
        assert.equal(approved.result.isError, false, approved.result.content[0].text);
        if (reread) texts.push(await hostRead({ rt }, sb));
        c.text('Approved.');
      }),
  });
  await settled(f);
  await f.during('beta', async (/** @type {any} */ c) => {
    if (reread) texts.push(await hostRead(f, f.sb));
    c.text('Still approved.');
  });
  await settled(f);
  return { f, turns: f.turnsOf('beta').length, texts };
}

test('a reviewer that rereads the review it approved, in the turn that carried its pictures or a later one, starts no turn', async () => {
  const plain = await reviewer(false);
  const again = await reviewer(true);
  assert.equal(again.turns, plain.turns, `${plain.turns} turns without the rereads, ${again.turns} with them`);
  assert.deepEqual(followUps(again.f, again.f.sb), [], 'no follow-up waits or was taken');
  assert.equal(again.f.turnsOf('beta').at(-1).message.pictures, undefined, 'its last turn carries no picture');
  for (const text of again.texts) {
    assert.match(text, /already/, text);
    assert.doesNotMatch(text, /Postbox sends these|already asked for these/, text);
  }
});

/** alpha, the review’s author, on a hosted backend that opens pictures as files, with `read` reads it on its host. @param {boolean} read */
async function author(read) {
  const f = await room(undefined, FILES);
  await settled(f);
  const text = await f.during('alpha', async (/** @type {any} */ c) => {
    const out = read ? await hostRead(f, f.sa) : '';
    c.text('Read it.');
    return out;
  });
  await settled(f);
  return { f, turns: f.turnsOf('alpha').length, text };
}

test('the author reading its own review asks for no pictures and starts no turn', async () => {
  const plain = await author(false);
  const read = await author(true);
  assert.equal(read.turns, plain.turns, `${plain.turns} turns without the read, ${read.turns} with it`);
  assert.deepEqual(followUps(read.f, read.f.sa), [], 'no follow-up waits or was taken');
  assert.equal(read.f.rt.store.pending.session(read.f.sa.id).reviewPictures?.[read.f.item().id]?.ask, undefined, 'no ask');
  assert.match(read.text, /your own review/, read.text);
});

test('a read in the turn that carried the pictures, and a reread after a read gave them, send no picture again and name them', async () => {
  /** @type {any[]} */
  const outs = [];
  const f = await room(undefined, undefined, {
    author: 'gamma',
    before: (adapter, { rt, sb }) =>
      adapter.queue('beta', async (/** @type {any} */ c) => {
        const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_message', arguments: { id: 'viz' } } };
        outs.push(await handleMcp(rt, sb.id, call, new URL(c.mcpUrl).searchParams.get('turn')));
        c.text('Read it.');
      }),
  });
  assert.deepEqual(names(f.asked()), ['chart.png'], 'beta’s turn carried it');
  // alpha, which no turn carried them to, gets them from its first read, and not from its second.
  outs.push(
    ...(await f.during('alpha', async (/** @type {any} */ c) => {
      const both = [await f.mcp(c, f.sa, 'read_message', { id: 'viz' }), await f.mcp(c, f.sa, 'read_message', { id: 'viz' })];
      c.text('Read it twice.');
      return both;
    })),
  );
  const [owed, first, again] = outs;
  assert.equal(imageParts(first).length, 1, 'a reader that hasn’t had it gets it');
  for (const out of [owed, again]) {
    assert.equal(imageParts(out).length, 0, 'none is sent again');
    assert.match(out.result.content[0].text, /Postbox gave you these pictures of revision 1 already, .*: chart\.png\./);
  }
});
