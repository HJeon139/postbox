// #2146 (designs/architecture/background-processes.md, “Writes between turns”): a write between turns that waits, behind
// a review’s journal read, behind another of the agent’s calls, or while a review’s change is stored, is checked again
// when it would land. If the next turn settled its background period meanwhile, or the process exited or began
// retiring, nothing lands: a write after its period is settled, or after the exit, is one no one records. An asset write
// is checked as its commit is made, after it reads the agent’s file and stores the bytes.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PERIOD_ENDED, settlePeriod } from '../server/background-period.mjs';
import { Store } from '../server/store.mjs';
import { between, call, progress, publishes } from './between-turns-room.mjs';
import { sleep, until } from './live-process-room.mjs';
import { code } from './review-app-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

/** Holds `obj[name]` until release() is called, then answers as it would, or with `answer`. @param {any} obj @param {string} name @param {any} [answer] */
function hold(obj, name, answer) {
  let release = () => {};
  const held = new Promise((r) => {
    release = () => r(undefined);
  });
  const was = obj[name].bind(obj);
  let waiting = 0;
  obj[name] = async (/** @type {any[]} */ ...a) => {
    waiting++;
    await held;
    return answer ?? was(...a);
  };
  return { release, waiting: () => waiting };
}

/**
 * The room between turns, with @coder’s app under a review it showed with a journal, so update_app reads it first, and a
 * markdown review of its own, whose threads it may change between turns.
 */
async function withReviews() {
  const r = await between();
  const recorded = publishes(r.rt);
  const shown = await call(r.rt, r.se.id, 'show_app', { id: 'one', title: 'One', code: code('v1') }, r.token);
  assert.equal(shown.result?.isError, false, shown.result?.content[0].text);
  const at = { turn: null, se: () => r.rt.session(r.se.id), threadId: () => r.t.id, endSegment: () => {}, tools: {} };
  for (const block of [
    { id: 'plan', type: 'review', version: 1, fallback: 'Read', format: 'app', appId: 'one', required: ['you'] },
    { id: 'notes', type: 'review', version: 1, fallback: 'Read', format: 'markdown', content: 'Draft', required: ['you'] },
  ]) {
    const s = await r.rt.apps.showBlock(r.se.id, at, { block });
    assert.equal(s.ok, true, s.message);
  }
  const item = (/** @type {string} */ id) => r.store.items(r.t.id).find((/** @type {any} */ i) => i.block?.id === id);
  r.rt.threads.patchItem(r.t.id, item('plan').id, { review: { revision: 1 } });
  /** What the period wrote, by item id. */
  const stamped = () =>
    r.store
      .items(r.t.id)
      .filter((/** @type {any} */ i) => i.turnId?.endsWith(':bg'))
      .map((/** @type {any} */ i) => i.id);
  return { ...r, recorded, item, stamped };
}

/** How a background period ends while a write waits: the next turn settles it, the process exits, or it’s retiring. */
const ENDS = {
  'the next turn settles it': (/** @type {any} */ r) => {
    const turn = /** @type {any} */ ({ id: 'tu_next', sessionId: r.se.id, threadId: r.t.id, token: r.token });
    settlePeriod(r.rt, turn, null);
    // Its end records what the period it took showed, as the exit does (settleAtExit).
    const work = { convId: r.rt.ledger.convOf(r.t.id), se: { id: r.se.id, handle: r.se.handle }, host: null };
    r.rt.ledger.recordPublishes({ id: turn.period.turnId, threadId: r.t.id, work, period: turn.period }, { own: false });
  },
  'the process exits': async (/** @type {any} */ r) => {
    const [child] = r.children;
    child.stdout.end();
    child.emit('exit', null, 'SIGKILL');
    child.emit('close', null, 'SIGKILL');
    await until(() => !r.rt.running.executionOf(r.se.id), 'the process exited');
  },
  'the process is retiring': (/** @type {any} */ r) => r.rt.running.retire(r.se.id),
};

/** Once the process has exited, every item a period wrote is recorded once, by the turn or the exit that settled it. @param {any} r */
async function recordedAtEnd(r) {
  if (r.rt.running.executionOf(r.se.id)) r.go();
  await until(() => !r.rt.running.executionOf(r.se.id), 'the process exited');
  for (const id of r.stamped())
    assert.equal(r.recorded.filter((/** @type {any} */ e) => e.itemId === id).length, 1, `${id}, which the period wrote, is recorded once`);
}

/** The period’s end, then what the held calls answer, and nothing they sent has landed. */
async function endedWhileHeld(/** @type {any} */ r, /** @type {string} */ end, /** @type {any} */ held, /** @type {Promise<any>[]} */ calls) {
  await until(() => held.waiting() > 0, 'the first call waits');
  const before = JSON.stringify(r.stamped());
  await /** @type {any} */ (ENDS)[end](r);
  held.release();
  for (const answer of await Promise.all(calls)) {
    assert.equal(answer.result?.isError, true, `refused: ${answer.result?.content[0].text}`);
    assert.equal(answer.result.content[0].text, PERIOD_ENDED, 'with why');
  }
  assert.equal(JSON.stringify(r.stamped()), before, 'nothing more is stamped with a period');
}

for (const end of Object.keys(ENDS)) {
  test(`#2146 an update_app held on a review’s journal, and a show_block queued behind it, don’t land when ${end}`, { timeout: 15_000 }, async () => {
    const r = await withReviews();
    const held = hold(r.rt.apps.reviews, 'read');
    const app = call(r.rt, r.se.id, 'update_app', { id: 'one', code: code('v1'), title: 'Renamed' }, r.token);
    await until(() => held.waiting() > 0, 'update_app reads the review’s journal');
    // Past its files and the check before it runs (mcp.mjs, refusedLate), it waits in line behind update_app.
    const files = hold(r.rt.assets, 'blockFiles');
    files.release();
    const queued = call(r.rt, r.se.id, 'show_block', { block: progress('bk_queued') }, r.token);
    await until(() => files.waiting() > 0, 'show_block reads its files');
    await sleep(5);
    await endedWhileHeld(r, end, held, [app, queued]);
    assert.equal(r.store.pending.app('one').title, 'One', 'the app is as it was');
    assert.equal(r.item('bk_queued'), undefined, 'the queued block isn’t in the room');
    await recordedAtEnd(r);
  });

  test(`#2146 a review’s threads, held while they’re stored, don’t land when ${end}`, { timeout: 15_000 }, async () => {
    const r = await withReviews();
    const held = hold(r.rt.apps.reviews, 'change');
    const threads = [{ id: 'th1', line: 1, comments: [{ text: 'A note on the draft.' }] }];
    const update = call(r.rt, r.se.id, 'update_block', { block: { id: 'notes', threads } }, r.token);
    await endedWhileHeld(r, end, held, [update]);
    assert.doesNotMatch(JSON.stringify(r.item('notes')), /A note on the draft/, 'the thread isn’t on the review');
    await recordedAtEnd(r);
  });
}

/** The room between turns, with a data folder its assets keep their bytes in. */
const withAssets = () => between({ store: new Store(tempDir('pb-between-assets-')) });

/** Holds the store’s next commit that’s made from the state, as an asset write’s is, until release(). @param {any} store */
function holdCommit(store) {
  let release = () => {};
  const held = new Promise((r) => {
    release = () => r(undefined);
  });
  const was = store.commit.bind(store);
  let waiting = 0;
  store.commit = async (/** @type {any} */ events, /** @type {any} */ options) => {
    if (typeof events !== 'function' || waiting) return was(events, options);
    waiting++;
    await held;
    return was(events, options);
  };
  return { release, waiting: () => waiting };
}

/** The period’s end while an asset write waits, then its answer, and no asset by `name` in the room. */
async function assetRefused(
  /** @type {any} */ r,
  /** @type {string} */ end,
  /** @type {any} */ held,
  /** @type {Promise<any>} */ write,
  /** @type {string} */ name,
) {
  await until(() => held.waiting() > 0, 'the asset write waits');
  await /** @type {any} */ (ENDS)[end](r);
  held.release();
  const answer = await write;
  assert.equal(answer.result?.isError, true, `refused: ${answer.result?.content[0].text}`);
  assert.equal(answer.result.content[0].text, PERIOD_ENDED, 'with why');
  const names = Object.values(r.store.state.assets ?? {}).map((/** @type {any} */ a) => a.name);
  assert.ok(!names.includes(name), `no asset named ${name}: ${names.join(', ')}`);
  if (r.rt.running.executionOf(r.se.id)) r.go();
  await until(() => !r.rt.running.executionOf(r.se.id), 'the process exited');
}

for (const end of Object.keys(ENDS)) {
  test(`#2146 a write_asset held on reading its file doesn’t land when ${end}`, { timeout: 15_000 }, async () => {
    const r = await withAssets();
    const held = hold(r.rt.assets, 'agentFile', Buffer.from('Written late'));
    const write = call(r.rt, r.se.id, 'write_asset', { name: 'late.md', path: 'late.md' }, r.token);
    await assetRefused(r, end, held, write, 'late.md');
  });

  test(`#2146 a rename_asset held while its commit waits doesn’t land when ${end}`, { timeout: 15_000 }, async () => {
    const r = await withAssets();
    const written = await call(r.rt, r.se.id, 'write_asset', { name: 'notes.md', text: 'Notes' }, r.token);
    assert.equal(written.result?.isError, false, written.result?.content[0].text);
    const [asset] = Object.values(r.store.state.assets);
    const held = holdCommit(r.store);
    const rename = call(r.rt, r.se.id, 'rename_asset', { id: asset.id, base: 1, name: 'renamed.md' }, r.token);
    await assetRefused(r, end, held, rename, 'renamed.md');
    assert.equal(r.store.state.assets[asset.id].name, 'notes.md', 'the asset keeps its name');
  });
}
