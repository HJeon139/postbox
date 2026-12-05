// Kept items placed past a load in flight (app/js/item-ranges.mjs, #2101): Home, End and a jump to kept items don’t
// wait for a load past an edge, which is in flight for most of a scroll up, and that load is let go when it lands.
// A load that replaces the range still makes them wait. The module is loaded from a copy, as item-ranges.test.mjs does.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { tempDir } from './temp-dirs.mjs';

const shared = pathToFileURL(join(import.meta.dirname, '../shared/')).href;
const dir = await tempDir('pb-item-ranges-passed-');
for (const name of ['item-ranges.mjs', 'kept-items.mjs']) {
  const src = (await readFile(new URL(`../app/js/${name}`, import.meta.url), 'utf8')).replaceAll("'/shared/", `'${shared}`);
  await writeFile(join(dir, name), src);
}
const { gate, joining, landed, loading, place, placeAround, placeHead, placeTail, replaceAsked } = await import(
  pathToFileURL(join(dir, 'item-ranges.mjs')).href
);

const items = (a, b) => Array.from({ length: b - a }, (_, k) => ({ id: `i${a + k}`, kind: 'message', text: `m${a + k}` }));
/** A room of 100 open on its last ten as of seq 11, with its first five kept as the head. */
function opened() {
  const state = { items: /** @type {Record<string, any[]>} */ ({}) };
  const ranges = new Map();
  loading(ranges, 't');
  place(state, ranges, { threadId: 't', seq: 11, start: 90, total: 100, items: items(90, 100), head: items(0, 5) }, 'replace');
  return { state, ranges, r: ranges.get('t') };
}

/** A load past an edge starts, as open-threads.mjs starts one: counted as such, then in flight. */
const edgeLoad = (/** @type {Map<string, any>} */ ranges, /** @type {'before' | 'after'} */ how) => {
  const turn = joining(ranges, 't', how);
  loading(ranges, 't');
  return turn;
};

test('Home is placed past a load of the range above in flight, and that load is let go when it lands', () => {
  const { state, ranges, r } = opened();
  const turn = edgeLoad(ranges, 'before');
  gate(state, ranges, 'item.patch', { threadId: 't', id: 'i95', patch: { text: 'edited' } }, 12);
  assert.equal(placeHead(state, ranges, 't', 12), true, 'Home, with the load above in flight');
  assert.deepEqual(
    state.items.t.map((x) => x.id),
    ['i0', 'i1', 'i2', 'i3', 'i4'],
  );
  assert.equal(r.start, 0);
  assert.equal(landed(r, 'before', turn), true, 'the load was asked of a range that’s gone');
  assert.deepEqual([r.loads, r.joins, r.heard.length], [0, 0, 0], 'no load is in flight, and nothing is kept for one');
  // End, from the tail Home kept, with the load below in flight; then a jump to an item of the kept head.
  const next = edgeLoad(ranges, 'after');
  assert.equal(placeTail(state, ranges, 't', 12), true, 'End');
  assert.equal(state.items.t.at(-1).id, 'i99');
  assert.equal(landed(r, 'after', next), true);
  edgeLoad(ranges, 'before');
  assert.equal(placeAround(state, ranges, 't', 'i3', 12), true, 'a jump to a kept item');
  assert.equal(state.items.t[0].id, 'i0');
});

test('a load past an edge joins as before when nothing took the range’s place meanwhile', () => {
  const { state, ranges, r } = opened();
  const turn = edgeLoad(ranges, 'before');
  assert.equal(landed(r, 'before', turn), false);
  assert.deepEqual([r.loads, r.joins], [1, 0], 'its answer is here: place() counts the load down');
  place(state, ranges, { threadId: 't', seq: 12, start: 80, total: 100, items: items(80, 90) }, 'before');
  assert.deepEqual([r.loads, r.start, state.items.t.length], [0, 80, 20]);
  // A load that replaces the range is never one past an edge, and never let go.
  assert.equal(joining(ranges, 't', 'replace'), 0);
  loading(ranges, 't');
  assert.equal(r.joins, 0);
  assert.equal(landed(r, 'replace', 0), false);
  assert.equal(r.loads, 1);
});

test('Home, End and a jump still wait for a load that replaces the range', () => {
  const { state, ranges, r } = opened();
  loading(ranges, 't');
  assert.equal(placeHead(state, ranges, 't', 12), false);
  assert.equal(placeAround(state, ranges, 't', 'i3', 12), false);
  r.tail = items(95, 100);
  assert.equal(placeTail(state, ranges, 't', 12), false);
  // And with a load past an edge in flight beside it.
  edgeLoad(ranges, 'before');
  assert.equal(placeHead(state, ranges, 't', 12), false);
  assert.equal(state.items.t[0].id, 'i90', 'the range is as it was');
  // A load past an edge that failed is one no more: a replace in flight after it still makes Home wait.
  const { state: s2, ranges: r2, r: range2 } = opened();
  const turn = edgeLoad(r2, 'before');
  landed(range2, 'before', turn);
  range2.loads--;
  loading(r2, 't');
  assert.equal(placeHead(s2, r2, 't', 12), false);
});

test('a load that replaces the range makes Home, End and a jump wait from when it’s asked for, not from when it starts', () => {
  // Asked for while a load past an edge is in flight, it waits its turn behind it and hasn’t started: placed past it,
  // the kept items would be replaced by its range when it lands.
  const { state, ranges, r } = opened();
  edgeLoad(ranges, 'before');
  const over = replaceAsked(ranges, 't', 'replace');
  assert.equal(placeHead(state, ranges, 't', 12), false, 'Home waits for it');
  assert.equal(placeAround(state, ranges, 't', 'i3', 12), false);
  r.tail = items(95, 100);
  assert.equal(placeTail(state, ranges, 't', 12), false);
  over();
  assert.equal(placeHead(state, ranges, 't', 12), true, 'and goes once it’s over, past the load past the edge');
  // A load past an edge that’s asked for doesn’t count, nor a conversation with no range yet.
  replaceAsked(ranges, 't', 'before');
  assert.equal(r.replaces, 0);
  assert.doesNotThrow(() => replaceAsked(ranges, 'none', 'replace')());
});
