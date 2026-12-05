// The transcript window taking a range loaded past an edge of its list (#2101, app/js/window-extend.mjs), on a window
// made of plain records: the page is read only through it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AHEAD, ahead, joined, Places } from '../app/js/window-extend.mjs';
import { createHeights } from '../app/js/window-heights-ends.mjs';

const item = (/** @type {number} */ i) => ({ id: `it${i}`, kind: 'agent' });
const range = (/** @type {number} */ from, /** @type {number} */ to) => Array.from({ length: to - from }, (_, k) => item(from + k));

/**
 * A window over `list` with items [from, to) mounted, each 50 px, on a page 0 px down: its first mounted item sits at
 * the height of what’s before it, and scrolling moves it up by as much.
 */
function windowOver(list, from, to) {
  const heights = createHeights({ agent: 50 });
  for (const it of list) heights.push(it.kind);
  const w = {
    // Reading, as after a scroll up: a view that follows the end asks for nothing above (view-publish.mjs).
    el: { isConnected: true, dataset: { viewMode: 'reading' } },
    entry: { ids: list.map((it) => it.id), kinds: list.map((it) => it.kind) },
    heights,
    indexOf: new Places(list.map((it) => it.id)),
    islands: new Map(),
    gaps: new Map(),
    nodes: new Map(),
    from,
    to,
    above: 0,
    scrolledBy: 0,
    painted: 0,
    asked: /** @type {string[]} */ ([]),
    get total() {
      return this.entry.ids.length;
    },
    paintSpacers() {
      this.above = this.heights.span(0, this.from);
      this.painted++;
    },
    paintBelow() {
      this.painted++;
    },
    wakes: 0,
    scrolled() {
      this.wakes++;
    },
    edges: { grow: (/** @type {string} */ side) => w.asked.push(side) },
    /** The view is 900 px tall, and what it unmounts is noted, not done. */
    viewH: () => 900,
    get size() {
      return this.to - this.from;
    },
    dropped: /** @type {[string, number][]} */ ([]),
    dropBottom(/** @type {number} */ px) {
      this.dropped.push(['bottom', px]);
    },
    dropTop(/** @type {number} */ px) {
      this.dropped.push(['top', px]);
    },
  };
  w.above = heights.span(0, from);
  // Each mounted item, 50 px tall, where the items before it put it on the page.
  const rect = (/** @type {number} */ k) => {
    const top = w.above - w.scrolledBy + (w.indexOf.get(list[k].id) - w.from) * 50;
    return { top, bottom: top + 50 };
  };
  for (let i = from; i < to; i++) w.nodes.set(list[i].id, { getBoundingClientRect: () => rect(i) });
  return w;
}
/** The view’s part (view-geometry.mjs, carry): it scrolls the page by what the window asks. @param {any} w */
const carryOf = (w) => (/** @type {any} */ _el, /** @type {number} */ px) => {
  w.scrolledBy += px;
};
const noView = () => {};

test('a range that joins ahead moves every place on, and the view by the height it took', () => {
  const had = range(200, 400);
  const w = windowOver(had, 10, 50);
  w.islands.set(120, 'an island');
  w.gaps.set(120, 'its gap');
  /** @type {number[]} */
  const carried = [];
  const list = [...range(0, 200), ...had];
  assert.equal(
    joined(w, 'before', list, (el, px) => {
      carried.push(px);
      carryOf(w)(el, px);
    }),
    true,
  );
  assert.equal(w.total, 400);
  assert.deepEqual([w.from, w.to], [210, 250]);
  assert.equal(w.indexOf.get('it0'), 0);
  assert.equal(w.indexOf.get('it199'), 199);
  assert.equal(w.indexOf.get('it200'), 200, 'the item that was first');
  assert.equal(w.indexOf.get('it399'), 399);
  assert.deepEqual([...w.islands.keys()], [320], 'an island keeps its item');
  assert.deepEqual([...w.gaps.keys()], [320]);
  assert.deepEqual(carried, [200 * 50], 'the view carries the page by the 200 items the spacer now stands for');
  assert.equal(w.entry.ids[210], 'it210');
});

test('a range that joins after adds its items at the end, and moves nothing', () => {
  const had = range(0, 200);
  const w = windowOver(had, 100, 140);
  assert.equal(joined(w, 'after', [...had, ...range(200, 300)], noView), true);
  assert.equal(w.total, 300);
  assert.deepEqual([w.from, w.to], [100, 140]);
  assert.equal(w.indexOf.get('it299'), 299);
  assert.equal(w.heights.length, 300);
  assert.equal(w.scrolledBy, 0);
  assert.equal(w.painted, 1, 'the spacer below stands for the new items');
  assert.equal(w.wakes, 1, 'and the window goes on from where it is: toward them, if the view is near');
});

test('a range placed over the window’s is never joined, whatever its list', () => {
  // A load of the latest range again, as the window’s own with new items after it: built again, around where it goes.
  const had = range(0, 200);
  const w = windowOver(had, 100, 140);
  assert.equal(joined(w, 'replace', [...had, ...range(200, 300)], noView), false);
  assert.deepEqual([w.total, w.painted, w.wakes], [200, 0, 0], 'and nothing was touched');
});

test('a list is the window’s own only with its first, its last and the places between as they were', () => {
  const had = range(200, 400);
  const join = (/** @type {any[]} */ list) => joined(windowOver(had, 10, 50), 'before', list, noView);
  const whole = [...range(0, 200), ...had];
  assert.equal(join(whole), true);
  // One item other than the window’s, each where only one of the comparisons reads: the last, which no sample
  // lands on (200 items, every sixth); the first; and one in the middle that a sample does land on.
  const withOther = (/** @type {number} */ at) => whole.map((it, i) => (i === 200 + at ? { id: 'other', kind: 'agent' } : it));
  assert.equal(join(withOther(199)), false, 'its last item is another');
  assert.equal(join(withOther(0)), false, 'its first item is another');
  assert.equal(join(withOther(96)), false, 'an item between is another');
});

test('a list that isn’t the window’s own with a range joined to it is left for a rebuild', () => {
  const had = range(200, 400);
  const fresh = () => windowOver(had, 10, 50);
  // Another range of the conversation was placed over the window’s, with as many items ahead of it.
  const other = [...range(0, 200), ...range(5000, 5200)];
  let w = fresh();
  assert.equal(joined(w, 'before', other, noView), false);
  assert.deepEqual([w.total, w.from, w.to, w.painted], [200, 10, 50, 0], 'and nothing was touched');
  // Nothing new came: every item of the load was held already.
  w = fresh();
  assert.equal(joined(w, 'before', had, noView), false);
  // The transcript is off the page, or has nothing mounted to hold in place.
  w = fresh();
  w.el.isConnected = false;
  assert.equal(joined(w, 'before', [...range(0, 200), ...had], noView), false);
  w = windowOver(had, 10, 10);
  assert.equal(joined(w, 'before', [...range(0, 200), ...had], noView), false);
  // Asked to join after, with the new items ahead: not the window’s list from its start.
  w = fresh();
  assert.equal(joined(w, 'after', [...range(0, 200), ...had], noView), false);
});

test('the range past an edge is asked for only while fewer than a load’s worth of items are unmounted there', () => {
  const list = range(0, 1000);
  let w = windowOver(list, AHEAD, 900);
  ahead(w, 'before');
  assert.deepEqual(w.asked, [], 'a load’s worth still unmounted above');
  w = windowOver(list, AHEAD - 1, 900);
  ahead(w, 'before');
  assert.deepEqual(w.asked, ['before']);
  w = windowOver(list, 400, 1000 - AHEAD);
  ahead(w, 'after');
  assert.deepEqual(w.asked, []);
  w = windowOver(list, 400, 1000 - AHEAD + 1);
  ahead(w, 'after');
  assert.deepEqual(w.asked, ['after']);
  // Following the end, the range above isn’t asked for, however few are left; the one below still is.
  w = windowOver(list, 5, 1000 - 5);
  w.el.dataset.viewMode = 'following';
  ahead(w, 'before');
  ahead(w, 'after');
  assert.deepEqual(w.asked, ['after']);
});

test('a range that joins unmounts what’s beyond the margin on the far side, and nothing nearer', () => {
  const had = range(200, 400);
  // 100 items mounted from the top of the page: 5,000 px, the view 900 px and its margin two views more.
  let w = windowOver(had, 0, 100);
  assert.equal(joined(w, 'before', [...range(0, 200), ...had], carryOf(w)), true);
  assert.deepEqual(w.dropped, [['bottom', 5000 - 900 - 2 * 900]], 'from the bottom, down to the margin below the view');
  // 40 items mounted: 2,000 px, all within the margin.
  w = windowOver(had, 0, 40);
  assert.equal(joined(w, 'before', [...range(0, 200), ...had], carryOf(w)), true);
  assert.deepEqual(w.dropped, []);
  // After: the top of the range, 3,000 px above the view, is beyond the margin by 1,200.
  w = windowOver(range(0, 200), 100, 200);
  w.scrolledBy = 5000 + 3000;
  assert.equal(joined(w, 'after', [...range(0, 200), ...range(200, 300)], noView), true);
  assert.deepEqual(w.dropped, [['top', 3000 - 2 * 900]]);
});

test('taking a range in reads the same of the list however much the page has loaded', () => {
  // Counted in reads of the list’s items: a comparison of every id reads the whole of what’s loaded for each range.
  const readsAt = (loaded) => {
    const had = range(200, 200 + loaded);
    const w = windowOver(had, 10, 50);
    let reads = 0;
    const list = new Proxy([...range(0, 200), ...had], {
      get(items, key) {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
        return Reflect.get(items, key);
      },
    });
    assert.equal(joined(w, 'before', list, noView), true);
    return reads;
  };
  const [small, large] = [2000, 20_000].map(readsAt);
  assert.ok(large <= 3 * small, `reads of the list: ${small} with 2,000 items loaded, ${large} with 20,000`);
});
