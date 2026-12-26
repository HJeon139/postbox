// An app put at the cap when its frame’s new height doesn’t reach it at once (app/js/app-height.mjs): a press holds the
// frame, or the app is off screen, and a resize meanwhile can make the cap the height its window already has.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { growth } from '../app/js/app-height.mjs';

const CAP = 760;

/**
 * A frame whose new height doesn’t reach its app while `held` (a press holds it, or the app is off screen), with a
 * window around Postbox that `resize` changes, sizing the frame at once as apps.mjs does. Timers run at once.
 * @param {number} window @param {number} [cap]
 */
function heldRoom(window, cap = CAP) {
  const at = { cap, window, held: false, asks: 0 };
  const g = growth({
    cap: () => at.cap,
    size: () => {
      if (at.held) return;
      g.sized();
      at.window = g.height();
    },
    measure: () => at.asks++,
    now: () => 0,
    later: (fn) => fn(),
    cancel: () => {},
  });
  const resize = (/** @type {number} */ cap) => {
    at.cap = cap;
    g.sized();
    at.window = g.height();
  };
  return { at, g, resize };
}

test('a long app put at the cap under a press, and a resize that makes the cap the height the press holds, gets its full height', () => {
  const { at, g, resize } = heldRoom(500);
  g.reported({ height: 500, window: 500 });
  at.held = true;
  g.reported({ height: 5000, window: 500 });
  resize(500);
  const { asks } = at;
  g.reported({ height: 5000, window: 500 });
  assert.equal(at.asks, asks, 'not asked again for a window that won’t change');
  assert.equal(g.height(), 5000);
});

test('a long app put at the cap under a press, and a resize that makes the cap a pixel from the height the press holds, gets its full height', () => {
  for (const cap of [499, 501]) {
    const { at, g, resize } = heldRoom(500);
    g.reported({ height: 500, window: 500 });
    at.held = true;
    g.reported({ height: 5000, window: 500 });
    resize(cap);
    g.reported({ height: 5000, window: cap });
    assert.equal(g.height(), 5000, `the cap at ${cap}`);
  }
});

test('an app put back at the cap off screen, and a resize that makes the cap the height it had, isn’t asked again and again', () => {
  const { at, g, resize } = heldRoom(300, 300);
  // Its own growth, three that follow the frame, and the one after the frame stood still: it’s given each.
  for (const h of [400, 500, 600, 700]) g.reported({ height: h, window: at.window });
  assert.equal(at.window, 700);
  // The next puts it back at the cap, a height that takes longer to reach an app off screen.
  at.held = true;
  g.reported({ height: 800, window: 700 });
  assert.equal(g.height(), 300);
  resize(700);
  const { asks } = at;
  g.reported({ height: 800, window: 700 });
  assert.equal(at.asks, asks, 'not asked again for a window that won’t change');
  assert.equal(g.height(), 800, 'it keeps the height it had, as on main');
});

// The cap moves while a press holds the window: the app reports the same window again, and `there` decides.
function heldAtCap() {
  const { at, g, resize } = heldRoom(500);
  g.reported({ height: 500, window: 500 });
  at.held = true;
  g.reported({ height: 5000, window: 500 });
  return { at, g, resize };
}

test('a long app held under a press, and a resize that puts the cap 1 or 2 px from the window it has, gets its full height', () => {
  for (const cap of [498, 499, 501, 502]) {
    const { at, g, resize } = heldAtCap();
    resize(cap);
    const { asks } = at;
    g.reported({ height: 5000, window: 500 });
    assert.equal(at.asks, asks, `the cap at ${cap}: not asked again for a window that won’t change`);
    assert.equal(g.height(), 5000, `the cap at ${cap}`);
  }
});

test('a long app held under a press, and a resize that puts the cap 3 to 59 px from the window it has, is asked again', () => {
  for (const cap of [441, 460, 497, 503, 540, 559]) {
    const { at, g, resize } = heldAtCap();
    resize(cap);
    const { asks } = at;
    g.reported({ height: 5000, window: 500 });
    assert.equal(at.asks, asks + 1, `the cap at ${cap}: asked again once its frame gets there`);
    assert.equal(g.height(), cap, `the cap at ${cap}: it stays at the cap until then`);
  }
});
