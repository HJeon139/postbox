// How an app’s page measures its height for Postbox (app/kit/size.js), in a window of the test’s own: that it reports
// nothing before the app is laid out, and looks again until it is. The browser’s part is
// tests/browser/app-height-off-screen.spec.mjs.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const CODE = readFileSync(new URL('../app/kit/size.js', import.meta.url), 'utf8');

/** A page with no ResizeObserver, as a frame off screen has none that runs, and its events and timers the test’s to run. */
function page() {
  const on = new Map();
  /** @type {{ id: number, fn: () => void, ms: number }[]} */
  let timers = [];
  const sent = [];
  const waits = [];
  let boxes = 0;
  let display = 'block';
  let id = 0;
  const doc = { scrollHeight: 0, getClientRects: () => ({ length: boxes }) };
  const context = vm.createContext({
    innerWidth: 0,
    innerHeight: 200,
    document: { documentElement: doc },
    getComputedStyle: () => ({ display }),
    addEventListener: (type, fn) => on.set(type, [...(on.get(type) ?? []), fn]),
    setTimeout: (fn, ms) => {
      timers.push({ id: ++id, fn, ms });
      waits.push(ms);
      return id;
    },
    clearTimeout: (gone) => {
      timers = timers.filter((t) => t.id !== gone);
    },
  });
  context.window = context;
  vm.runInContext(CODE, context);
  return {
    sent,
    waits,
    size: context.__pbSize((m) => sent.push(m.height)),
    whenLaidOut: () => context.__pbLaidOut(),
    /** The app hides its own page, so its document has no boxes, laid out or not. */
    hides() {
      display = 'none';
    },
    /** The frame’s window has a size; its document still has no boxes, and reads as tall as the window. */
    window() {
      context.innerWidth = 980;
      doc.scrollHeight = 200;
    },
    laidOut(height) {
      context.innerWidth = 980;
      boxes = 1;
      doc.scrollHeight = height;
    },
    fire(type) {
      for (const fn of on.get(type) ?? []) fn();
    },
    waiting: () => [...timers],
    /** Runs the timers waiting now, and says how many there were. */
    later() {
      const due = timers;
      timers = [];
      for (const t of due) t.fn();
      return due.length;
    },
  };
}

test('an app that loads before it’s laid out reports nothing until it is, and then its height, with no event to say so', () => {
  const p = page();
  p.fire('load');
  p.later();
  p.window();
  p.later();
  assert.deepEqual(p.sent, [], 'not its window’s height for its own');
  p.laidOut(320);
  p.later();
  assert.deepEqual(p.sent, [320]);
  assert.equal(p.later(), 0, 'and it stops looking');
});

test('an app never laid out is looked at less and less often, at most once a second, by one timer', () => {
  const p = page();
  p.fire('load');
  p.size.now();
  for (let i = 0; i < 10; i++) assert.equal(p.later(), 1);
  assert.equal(p.waits.at(-1), 1000);
  assert.ok(p.waits.every((ms, i) => i === 0 || ms >= p.waits[i - 1]));
});

test('a height is reported once, and again when it changes or the kit asks', () => {
  const p = page();
  p.laidOut(320);
  p.fire('load');
  p.size.now();
  assert.deepEqual(p.sent, [320]);
  p.laidOut(340);
  p.size.now();
  p.size.again();
  assert.deepEqual(p.sent, [320, 340, 340]);
  assert.equal(p.later(), 0);
});

test('the frame’s own resize, which each height reported causes, isn’t measured', () => {
  const p = page();
  p.laidOut(220);
  p.fire('load');
  p.laidOut(242); // 110% of the window it was just given
  p.fire('resize');
  assert.deepEqual(p.sent, [220]);
});

test('the kit waits on timers until the app is laid out, for what it can measure only then, such as a graph’s labels', async () => {
  const p = page();
  let laid = false;
  const waiting = p.whenLaidOut().then(() => {
    laid = true;
  });
  await Promise.resolve();
  assert.equal(laid, false, 'not before it has boxes');
  assert.equal(p.later(), 1);
  p.laidOut(320);
  p.later();
  await waiting;
  assert.equal(laid, true);
  assert.equal(p.later(), 0, 'and it stops looking');
});

test('what waits for the layout goes on in the order it asked, so a graph drawn again isn’t replaced by its first drawing', async () => {
  const p = page();
  const went = [];
  const first = p.whenLaidOut().then(() => went.push('first'));
  for (let i = 0; i < 4; i++) p.later();
  const second = p.whenLaidOut().then(() => went.push('second'));
  p.laidOut(320);
  // The timer asked for last is the soonest due: the first has been looking less and less often.
  for (const t of p.waiting().reverse()) {
    t.fn();
    await Promise.resolve();
  }
  await Promise.all([first, second]);
  assert.deepEqual(went, ['first', 'second']);
});

test('in a page laid out already there’s nothing to wait for, so a graph is drawn at once', () => {
  const p = page();
  p.laidOut(320);
  assert.equal(p.whenLaidOut(), undefined);
});

test('an app that hides its own page isn’t waited for, at once or while waiting, and reports no height until it shows itself', async () => {
  const hidden = page();
  hidden.window();
  hidden.hides();
  assert.equal(hidden.whenLaidOut(), undefined, 'it may show itself only once its graph is drawn');
  hidden.fire('load');
  hidden.later();
  assert.deepEqual(hidden.sent, []);
  const later = page();
  const waiting = later.whenLaidOut();
  later.hides();
  later.later();
  await waiting;
  assert.equal(later.later(), 0);
});
