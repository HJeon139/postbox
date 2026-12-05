// A conversation’s work is found by id, and its changed files indexed, at a cost that doesn’t grow with how much work
// the conversation holds (#2083). Each step an agent takes patches a work entry, and with ten agents in a room of
// 28,000 items, 95,000 entries, each patch walked the whole list: in the reducer, on the server and on the page, in the
// ledger’s own lookup, and in the page’s index of changed files, built again for each entry added. Counted here in
// reads of an entry’s fields, not in time: the same action on ten times the entries may read no more than three times
// as much.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Ledger } from '../server/ledger.mjs';
import { pendingReads } from '../server/store-held.mjs';
import { hasRefs, refLookup } from '../shared/room-refs.mjs';
import { apply } from '../shared/state.mjs';

/** `n` work entries whose reads of `field` are counted, one in nine of them a changed file. */
function counted(n, field) {
  const reads = { n: 0 };
  const list = Array.from({ length: n }, (_, i) => entry(i, field, reads));
  return { list, reads };
}
function entry(i, field, reads) {
  const values = { id: `wk${i}`, kind: i % 9 === 0 ? 'file' : 'command', turnId: `tu${i >> 3}`, path: `/p/f${i}.mjs`, rel: `src/f${i}.mjs` };
  const e = { ...values };
  Object.defineProperty(e, field, {
    enumerable: true,
    get() {
      reads.n++;
      return values[field];
    },
  });
  return e;
}
const SMALL = 2000;
const LARGE = 20_000;
/** Runs `act` on a list of each size, after `warm` has run once on it, and gives the reads each took. */
function readsAt(field, warm, act) {
  return [SMALL, LARGE].map((n) => {
    const c = counted(n, field);
    warm(c.list, n);
    c.reads.n = 0;
    act(c.list, n);
    return c.reads.n;
  });
}
const bounded = (small, large, what) => assert.ok(large <= Math.max(3 * small, 12), `${what}: ${small} reads at ${SMALL} entries, ${large} at ${LARGE}`);

test('a work.patch finds its entry without walking the conversation’s work', () => {
  const patch = (list, n) => apply({ work: { c: list } }, 'work.patch', { convId: 'c', id: `wk${n - 1}`, patch: { state: 'done' } });
  const [small, large] = readsAt('id', patch, patch);
  bounded(small, large, 'a patch of the newest entry');
  // And it still patches: the entry named, and only that one.
  const list = [
    { id: 'a', state: 'running' },
    { id: 'b', state: 'running' },
  ];
  apply({ work: { c: list } }, 'work.patch', { convId: 'c', id: 'b', patch: { state: 'done' } });
  assert.deepEqual(
    list.map((e) => e.state),
    ['running', 'done'],
  );
  apply({ work: { c: list } }, 'work.patch', { convId: 'c', id: 'gone', patch: { state: 'x' } });
  assert.deepEqual(
    list.map((e) => e.state),
    ['running', 'done'],
    'an id that isn’t there changes nothing',
  );
});

test('the ledger finds an entry by id without walking the conversation’s work', () => {
  // On a store with nothing held, whose pending reads are the published lists (server/store-held.mjs).
  const ledgerOver = (list) => {
    const store = /** @type {any} */ ({ state: { work: { c: list } }, held: 0, views: new Map(), heldLog: [] });
    store.pending = pendingReads(store);
    return new Ledger({ store });
  };
  const find = (list, n) => assert.equal(ledgerOver(list).entry('c', `wk${n - 1}`)?.rel, `src/f${n - 1}.mjs`);
  const [small, large] = readsAt('id', find, find);
  bounded(small, large, 'a lookup of the newest entry');
  assert.equal(ledgerOver([{ id: 'a' }]).entry('c', 'gone'), null);
});

test('an entry added to the work costs the page’s index of changed files that entry, not the whole list', () => {
  const state = (list) => ({ threads: { c: { id: 'c' } }, assetRooms: {}, assets: {}, work: { c: list } });
  const reads = { n: 0 };
  const look = (list) => {
    assert.equal(hasRefs(state(list), 'c'), true);
    return refLookup(state(list), 'c');
  };
  const [small, large] = readsAt('kind', look, (list, n) => {
    list.push(entry(n, 'kind', reads));
    look(list);
  });
  bounded(small, large, 'the index after one entry more');
  // The index is the one a build from nothing gives: by path, by path in the project, and by a file name only one has.
  const c = counted(40, 'kind');
  look(c.list);
  c.list.push({ id: 'wkx', kind: 'file', path: '/p/new.mjs', rel: 'src/new.mjs' }, { id: 'wky', kind: 'file', path: '/q/f0.mjs', rel: 'lib/f0.mjs' });
  const find = look(c.list);
  assert.deepEqual(find('src/new.mjs'), { at: 'wkx', kind: 'file' });
  assert.deepEqual(find('new.mjs'), { at: 'wkx', kind: 'file' });
  assert.deepEqual(find('/p/f9.mjs'), { at: 'wk9', kind: 'file' });
  assert.equal(find('f0.mjs'), null, 'a file name two files share names neither');
  // A list that got shorter is another list: indexed again from its start.
  c.list.length = 5;
  assert.equal(look(c.list)('src/new.mjs'), null);
});
