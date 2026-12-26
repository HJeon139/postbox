// How tall an app with no cap on its height is drawn (app/js/app-height.mjs), with simulated apps on the test’s clock:
// one that follows its window settles, however it follows it, and one that really grows always gets its full height.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ASK_MS, growth, SOON_MS } from '../app/js/app-height.mjs';

const CAP = 760;

/**
 * A frame sized by growth(), holding an app. tall: its height, from its window’s and the time. answers: how long it
 * takes to follow a resize. As the kit does, it reports only a height that changed, or when asked.
 * @param {(window: number, t: number, was: number) => number} tall @param {{ answers?: number, from?: number }} [o]
 */
function room(tall, { answers = 0, from = 200 } = {}) {
  const at = { t: 0, cap: CAP, window: from, follows: from, changed: 0, height: 0, reports: 0 };
  let timers = [];
  let asked = false;
  const heights = [];
  const g = growth({
    cap: () => at.cap,
    size: () => size(),
    measure: () => {
      asked = true;
    },
    now: () => at.t,
    later: (fn, ms) => {
      const timer = { fn, at: at.t + ms };
      timers.push(timer);
      return timer;
    },
    cancel: (timer) => {
      timers = timers.filter((x) => x !== timer);
    },
  });
  function size() {
    g.sized();
    if (g.height() === at.window) return;
    at.window = g.height();
    at.changed = at.t;
    heights.push(at.window);
  }
  /** Runs the room for a while, 10 ms at a time. @param {number} ms */
  const run = (ms) => {
    for (const end = at.t + ms; at.t < end; at.t += 10) {
      for (const timer of timers.filter((x) => x.at <= at.t)) {
        timers = timers.filter((x) => x !== timer);
        timer.fn();
      }
      if (at.t - at.changed >= answers) at.follows = at.window;
      const h = tall(at.follows, at.t, at.height);
      if (h === at.height && !asked) continue;
      asked = false;
      at.height = h;
      at.reports++;
      g.reported({ height: h, window: at.window });
    }
  };
  return { at, g, heights, run, size };
}

for (const [what, tall, answers] of /** @type {const} */ ([
  ['its CSS is its window and a margin', (w) => w + 24, 0],
  ['its CSS is 130% of its window', (w) => Math.round(w * 1.3), 0],
  ['its script follows a resize 200 ms late', (w) => w + 24, 200],
]))
  test(`an app that follows its frame settles at the cap: ${what}`, () => {
    const { at, g, heights, run } = room(tall, { answers });
    run(15_000);
    assert.equal(g.height(), CAP);
    const settled = { reports: at.reports, changes: heights.length };
    run(60_000);
    assert.deepEqual({ reports: at.reports, changes: heights.length }, settled, 'and stays there');
    assert.ok(heights.filter((h) => h > CAP).length <= 5, `few steps past the cap: ${heights.filter((h) => h > CAP)}`);
  });

for (const [what, more] of /** @type {const} */ ([
  ['a margin', 24],
  ['a page of content', 2880],
]))
  test(`an app as tall as its window and ${what} never gets a frame past the cap, from its first report`, () => {
    const { g, heights, run } = room((w) => w + more);
    run(15_000);
    assert.equal(g.height(), CAP);
    assert.equal(Math.max(...heights), CAP);
  });

test('a long app gets the cap, then its full height, and nothing between', () => {
  const { heights, run } = room(() => 5000);
  run(15_000);
  assert.deepEqual(heights, [CAP, 5000]);
});

test('a long app whose window takes a while to resize, as off screen, still gets its full height', () => {
  const asks = [];
  const sizes = [];
  const g = growth({
    cap: () => CAP,
    size: () => sizes.push(g.height()),
    measure: () => asks.push('now'),
    now: () => 0,
    later: (fn) => fn(),
    cancel: () => {},
  });
  g.reported({ height: 5000, window: 200 });
  g.reported({ height: 5000, window: 200 }); // answered before the frame’s new height reached it
  assert.deepEqual([sizes, asks.length], [[CAP], 2], 'it’s asked again');
  g.reported({ height: 5000, window: CAP });
  assert.deepEqual(sizes, [CAP, 5000]);
});

test('an app already in a window of the cap, which needn’t be a whole number of pixels, gets its full height when it grows', () => {
  const g = growth({ cap: () => 720.8, size: () => {}, measure: () => assert.fail('it would answer in the same window, for good') });
  g.reported({ height: 720, window: 720 });
  g.reported({ height: 5000, window: 720 });
  assert.equal(g.height(), 5000);
});

test('an app that only ever grows on a resize, never gets shorter, and answers 200 ms late, ends a little past the cap', () => {
  const { g, heights, run } = room((w, _t, was) => Math.max(was, w + 24), { answers: 200 });
  run(15_000);
  const end = g.height();
  const { length } = heights;
  assert.ok(end > CAP && end < CAP + 200, String(end));
  run(60_000);
  assert.deepEqual([g.height(), heights.length], [end, length]);
});

test('under the cap an app is never put back, follower or not', () => {
  const { heights, run } = room((w) => Math.min(w + 24, 700));
  run(15_000);
  assert.equal(heights.at(-1), 700);
  assert.deepEqual(
    heights,
    [...heights].sort((a, b) => a - b),
  );
});

for (const every of [10, 50, 150, 400, 490, 510, 700, 2000])
  test(`a list that gains a row every ${every} ms is always drawn whole, and never put back`, () => {
    const rows = 60;
    const { g, heights, run } = room((_w, t) => 900 + 40 * Math.min(rows, Math.floor(t / every)));
    run(every * rows + 3000);
    assert.equal(g.height(), 900 + 40 * rows);
    assert.deepEqual(
      heights,
      [...heights].sort((a, b) => a - b),
    );
  });

for (let stops = 1; stops <= 8; stops++)
  test(`a list that gains a row at ${stops} of Postbox’s resizes in a row, and stops, is whole, at the latest once it next changes`, () => {
    const seen = new Set();
    const { g, run } = room((w, t) => {
      if (w >= 900 && seen.size < stops) seen.add(w);
      return 900 + 40 * seen.size + (t > 15_000 ? 40 : 0);
    });
    run(14_000);
    // Past four, a row each time Postbox asks is what an app that only grows on a resize does too.
    if (stops <= 4) assert.equal(g.height(), 900 + 40 * stops);
    run(5000);
    assert.equal(g.height(), 900 + 40 * (stops + 1));
  });

test('a follower whose own content grows stays at the cap: no height would show more of it', () => {
  const { g, heights, run } = room((w, t) => Math.max(w + 24, t > 20_000 ? 2000 : 0));
  run(19_000);
  assert.equal(g.height(), CAP);
  const { length } = heights;
  run(30_000);
  assert.deepEqual([g.height(), heights.length], [CAP, length]);
});

test('a page with a hero as tall as its window, and a list that gains a row every 3 s, isn’t sized again once it settles', () => {
  const { g, heights, run } = room((w, t) => w + 900 + 20 * Math.floor(t / 3000));
  run(15_000);
  assert.equal(g.height(), CAP);
  const { length } = heights;
  run(60_000);
  assert.deepEqual([g.height(), heights.length], [CAP, length]);
});

test('a follower that gets shorter than the cap is an app like any other again', () => {
  const { g, run } = room((w, t) => (t < 20_000 ? w + 24 : 400));
  run(19_000);
  assert.equal(g.height(), CAP);
  run(5000);
  assert.equal(g.height(), 400);
});

test('a follower stays at the cap as the window around Postbox gets shorter and taller', () => {
  const { at, g, heights, run, size } = room((w) => w + 24);
  run(15_000);
  for (const cap of [500, 760, 620]) {
    at.cap = cap;
    size();
    run(5000);
    assert.equal(g.height(), cap);
  }
  const { length } = heights;
  run(30_000);
  assert.equal(heights.length, length);
});

test('a follower measured again at the cap, as after full screen, stays there', () => {
  const { at, g, heights, run } = room((w) => w + 24);
  run(15_000);
  const { length } = heights;
  g.reported({ height: CAP + 24, window: at.window });
  run(5000);
  assert.deepEqual([g.height(), heights.length], [CAP, length]);
});

test('a follower that reports before its frame is at the cap, as while a press holds the frame’s height, is measured once it’s there', () => {
  const at = { t: 0, window: 800, held: false };
  /** @type {{ fn: () => void, at: number }[]} */
  let timers = [];
  const g = growth({
    cap: () => CAP,
    size: () => {
      if (at.held) return;
      g.sized();
      at.window = g.height();
    },
    measure: () => {},
    now: () => at.t,
    later: (fn, ms) => {
      const timer = { fn, at: at.t + ms };
      timers.push(timer);
      return timer;
    },
    cancel: (timer) => {
      timers = timers.filter((x) => x !== timer);
    },
  });
  /** The app reports that it’s 100 px taller than its window, and extra more. */
  const report = (extra = 0) => g.reported({ height: at.window + 100 + extra, window: at.window });
  const run = (/** @type {number} */ ms) => {
    at.t += ms;
    for (const timer of timers.filter((x) => x.at <= at.t)) {
      timers = timers.filter((x) => x !== timer);
      timer.fn();
    }
  };
  // Its own growth, three that follow the frame, and the one after the frame stood still.
  for (let i = 0; i < 4; i++) {
    report();
    run(10);
  }
  run(SOON_MS);
  assert.equal(at.window, 1200);
  run(10);
  // The next puts the frame back at the cap, but a press holds the frame where it is.
  at.held = true;
  report();
  assert.equal(g.height(), CAP);
  // The app gains a row meanwhile, in the window it had.
  run(50);
  report(40);
  assert.equal(g.height(), CAP, 'a report in the same window isn’t the app’s height at the cap');
  // The press ends: the frame gets the cap, and the app, which follows it, is shorter there.
  at.held = false;
  g.sized();
  at.window = g.height();
  report(40);
  assert.equal(g.height(), CAP);
});

test('a long app keeps its full height, and gets a shorter one when it shrinks', () => {
  const { g, run } = room((_w, t) => (t < 5000 ? 3000 : 1200));
  run(4000);
  assert.equal(g.height(), 3000);
  run(4000);
  assert.equal(g.height(), 1200);
});

test('the waits are longer than the 200 ms an app may take to answer a resize', () => {
  assert.ok(SOON_MS > 200 && ASK_MS > 200);
});
