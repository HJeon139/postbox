// A host follow-up that a restart cut off and Postbox attached again (#2581, round 6’s review): the batch it carried is
// on its record, with the durable host turn, so the attached turn settles it as it went and the rest of the ask goes on.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { settleInterrupted } from '../server/restart-sweep.mjs';
import { Store } from '../server/store.mjs';
import { messageOf, rig, running, settled, sleep, starts, startUp, until } from './remote-turns-helpers.mjs';
import { askOf } from './review-pictures-asks-room.mjs';
import { sized } from './review-pictures-room.mjs';
import { tempDir } from './temp-dirs.mjs';

const ask = (/** @type {any} */ r, /** @type {any} */ item) => askOf(r.store.pending.session(r.se().id), item.id);
const reads = (/** @type {any} */ r, /** @type {string} */ turn) => r.d.received.filter((/** @type {any} */ m) => m.type === 'read' && m.turn === turn);
const imagesOf = (/** @type {any} */ start) =>
  JSON.parse(messageOf(start))
    .message.content.filter((/** @type {any} */ p) => p.type === 'image')
    .map((/** @type {any} */ p) => p.source.data);
/**
 * Makes the review another agent’s, so the one here reads it as a reader, not its author, who asks for none of its own
 * review’s pictures. @param {any} r @param {any} it
 */
function shownByAnother(r, it) {
  const p = r.rt.createPersona({ handle: 'author', backend: 'claude-code' });
  const se = r.rt.ensureSession(r.t.id, p.id);
  r.rt.threads.patchItem(r.t.id, it.id, { sessionId: se.id, handle: 'author' });
}
/** @param {any} r @param {string} turn @param {string} name @param {any} args */
async function tool(r, turn, name, args) {
  const id = r.d.tool(turn, name, args);
  await until(() => r.d.received.some((/** @type {any} */ m) => m.type === 'reply' && m.id === id), `${name} reply`);
  const result = r.d.received.find((/** @type {any} */ m) => m.type === 'reply' && m.id === id);
  assert.equal(result.ok, true, result.text);
  return result;
}

test('a host follow-up attached again after a restart settles what it carried, and the next turn carries the rest', async () => {
  const dir = join(tempDir('pb-review-reattach-'), 'data');
  const store = await new Store(dir).load();
  const first = rig({ store });
  const reading = await running(first);
  const files = ['a.png', 'b.png'].map((name, i) => ({ name, path: `figs/${name}`, base64: sized(1_400_000, i + 1).toString('base64') }));
  await tool(first, reading, 'show_block', {
    block: { id: 'viz', type: 'review', version: 1, format: 'markdown', content: '![A](figs/a.png)\n![B](figs/b.png)', fallback: 'The two figures', files },
  });
  const it = store.items(first.t.id).find((/** @type {any} */ x) => x.block?.id === 'viz');
  assert.ok(it);
  shownByAnother(first, it);
  assert.match((await tool(first, reading, 'read_message', { id: it.id })).text, /starts once this turn ends/);
  first.d.end(reading);
  await until(() => starts(first.d).length === 2 && reads(first, starts(first.d)[1].turn).length > 0, 'the follow-up');
  const follow = starts(first.d)[1];
  assert.deepEqual(imagesOf(follow), [files[0].base64]);
  await store.flush();
  await first.rt.stopTurns({ graceMs: 0 });
  first.d.drop();
  first.d.connect();
  await store.close();
  const reopened = await new Store(dir).load();
  const next = rig({ store: reopened, d: first.d });
  settleInterrupted(next.rt);
  startUp(next);
  await until(() => reads(next, follow.turn).length > 1, 'the reattach');
  next.d.end(follow.turn);
  await until(() => starts(next.d).length === 3, 'the turn for the rest');
  assert.deepEqual(imagesOf(starts(next.d)[2]), [files[1].base64]);
  next.d.end(starts(next.d)[2].turn);
  await settled(next);
  await sleep(40);
  assert.deepEqual(ask(next, it).names, []);
  await reopened.close();
});

/**
 * A room whose agent reads a review of a.png and b.png on its host, which can’t carry them, so its follow-up carries
 * a.png, and returns that follow-up’s start. `before` runs as the read’s turn ends. @param {(r: any) => void} [before]
 */
async function followUpOf(before = () => {}) {
  const dir = join(tempDir('pb-review-reattach-'), 'data');
  const store = await new Store(dir).load();
  const first = rig({ store });
  const reading = await running(first);
  const files = ['a.png', 'b.png'].map((name, i) => ({ name, path: `figs/${name}`, base64: sized(1_400_000, i + 1).toString('base64') }));
  await tool(first, reading, 'show_block', {
    block: { id: 'viz', type: 'review', version: 1, format: 'markdown', content: '![A](figs/a.png)\n![B](figs/b.png)', fallback: 'The two figures', files },
  });
  const it = store.items(first.t.id).find((/** @type {any} */ x) => x.block?.id === 'viz');
  assert.ok(it);
  shownByAnother(first, it);
  assert.match((await tool(first, reading, 'read_message', { id: it.id })).text, /starts once this turn ends/);
  before(first);
  first.d.end(reading);
  await until(() => starts(first.d).length === 2 && reads(first, starts(first.d)[1].turn).length > 0, 'the follow-up');
  await store.flush();
  return { dir, store, first, files, it, follow: starts(first.d)[1] };
}

/** Postbox starts again on the same daemon, which still runs the follow-up, attaches it, and lets it end. @param {any} at */
async function reattached({ dir, store, first, follow }) {
  first.d.drop();
  first.d.connect();
  await store.close();
  const reopened = await new Store(dir).load();
  const next = rig({ store: reopened, d: first.d });
  settleInterrupted(next.rt);
  startUp(next);
  await until(() => reads(next, follow.turn).length > 1, 'the reattach');
  next.d.end(follow.turn);
  await until(() => starts(next.d).length === 3, 'the turn for the rest');
  return { next, reopened };
}

const named = (/** @type {any} */ at, /** @type {any} */ start) => imagesOf(start).map((x) => at.files.find((/** @type {any} */ f) => f.base64 === x)?.name);

test('a host follow-up whose link gave up settles nothing until its attached turn ends, and the turn after carries the rest', async () => {
  const at = await followUpOf();
  assert.deepEqual(named(at, at.follow), ['a.png']);
  at.first.link.giveUp();
  await settled(at.first);
  const se = at.first.store.pending.session(at.first.se().id);
  assert.equal(se.remoteTurn.state, 'lost');
  const record = se.reviewPictures[at.it.id];
  assert.deepEqual(record.names, [], 'nothing is credited while the host turn may be attached');
  assert.deepEqual(
    record.held.map((/** @type {any} */ h) => h.carried),
    [['a.png']],
  );
  const { next, reopened } = await reattached(at);
  assert.deepEqual(named(at, starts(next.d)[2]), ['b.png']);
  next.d.end(starts(next.d)[2].turn);
  await settled(next);
  await sleep(40);
  assert.deepEqual(ask(next, at.it).names, []);
  await reopened.close();
});

test('a host follow-up saved as lost is attached after a restart with its batch, which isn’t sent again', async () => {
  const at = await followUpOf();
  await at.first.rt.stopTurns({ graceMs: 0 });
  at.first.rt.sessions.update(at.first.se().id, (/** @type {any} */ s) => ({ remoteTurn: { ...s.remoteTurn, state: 'lost' } }));
  await at.store.flush();
  const { next, reopened } = await reattached(at);
  assert.deepEqual(named(at, starts(next.d)[2]), ['b.png'], 'the batch the attached turn carried isn’t repeated');
  next.d.end(starts(next.d)[2].turn);
  await settled(next);
  await sleep(40);
  assert.deepEqual(ask(next, at.it).names, []);
  await reopened.close();
});

test('a hosted Claude picture its message couldn’t carry is on the record before the host turn starts, so the attached turn doesn’t count it', async () => {
  const real = fs.openSync;
  let failed = false;
  const at = await followUpOf(() => {
    // The first open of a typed copy as the follow-up’s message is made fails, as a file gone by then would.
    // @ts-expect-error a stand-in for the one open
    fs.openSync = (/** @type {any} */ p, /** @type {any[]} */ ...args) => {
      if (!failed && String(p).includes('.typed')) {
        failed = true;
        throw Object.assign(new Error('gone'), { code: 'ENOENT' });
      }
      return real(p, ...args);
    };
    syncBuiltinESMExports();
  });
  fs.openSync = real;
  syncBuiltinESMExports();
  assert.equal(failed, true);
  assert.deepEqual(named(at, at.follow), [], 'the follow-up carried no picture');
  const held = at.first.store.pending.session(at.first.se().id).reviewPictures[at.it.id].held;
  assert.deepEqual(
    held.map((/** @type {any} */ h) => h.gone),
    [['a.png']],
  );
  await at.first.rt.stopTurns({ graceMs: 0 });
  await at.store.flush();
  const { next, reopened } = await reattached(at);
  assert.deepEqual(named(at, starts(next.d)[2]), ['a.png'], 'the picture that didn’t go comes with the next turn');
  next.d.end(starts(next.d)[2].turn);
  await until(() => starts(next.d).length === 4, 'the turn for b.png');
  assert.deepEqual(named(at, starts(next.d)[3]), ['b.png']);
  next.d.end(starts(next.d)[3].turn);
  await settled(next);
  await sleep(40);
  assert.deepEqual(ask(next, at.it).names, []);
  await reopened.close();
});

test('any log that has a hosted Claude follow-up’s host turn has what its parts left out, so a crash there credits nothing missing', async () => {
  const real = fs.openSync;
  let failed = false;
  const at = await followUpOf(() => {
    // @ts-expect-error a stand-in for the one open of a typed copy as the follow-up’s parts are made
    fs.openSync = (/** @type {any} */ p, /** @type {any[]} */ ...args) => {
      if (!failed && String(p).includes('.typed')) {
        failed = true;
        throw Object.assign(new Error('gone'), { code: 'ENOENT' });
      }
      return real(p, ...args);
    };
    syncBuiltinESMExports();
  });
  fs.openSync = real;
  syncBuiltinESMExports();
  assert.equal(failed, true);
  const id = at.first.se().id;
  const rtTurn = at.first.store.pending.session(id).remoteTurn.rtTurn;
  await at.first.rt.stopTurns({ graceMs: 0 });
  await at.store.flush();
  at.first.d.drop();
  await at.store.close();
  // The log cut just after the line that records the follow-up’s host turn, as a crash there would leave it.
  const segment = fs
    .readdirSync(at.dir)
    .filter((n) => /^events-\d+\.jsonl$/.test(n))
    .sort((a, b) => Number(a.match(/\d+/)?.[0]) - Number(b.match(/\d+/)?.[0]))
    .at(-1);
  const file = join(at.dir, /** @type {string} */ (segment));
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const cut = lines.findIndex((l) => l.includes('"remoteTurn"') && l.includes(`"rtTurn":"${rtTurn}"`));
  assert.ok(cut >= 0, 'the host turn is in the log');
  fs.writeFileSync(file, `${lines.slice(0, cut + 1).join('\n')}\n`);
  const prefix = await new Store(at.dir).load();
  const held = prefix.pending.session(id).reviewPictures[at.it.id].held;
  assert.deepEqual(
    held.map((/** @type {any} */ h) => [h.turn, h.gone]),
    [[rtTurn, ['a.png']]],
  );
  await prefix.close();
});
