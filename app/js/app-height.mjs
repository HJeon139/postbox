// How tall an app in a review is drawn, past the transcript’s cap (designs/agent-apps.md, “Lifecycle”). It tells the
// app’s own growth from growth that Postbox’s resize caused, and keeps an app that follows its frame at the cap.

/** How soon after Postbox’s resize growth may be its doing, and how long the frame stands still to see. */
export const SOON_MS = 500;
/** How long a frame put back has before its app is measured: an app can take a moment to answer a resize. */
export const ASK_MS = 400;

const fresh = () => ({ first: false, streak: 0, quiet: false, tall: 0, stays: false, atCap: false });

/**
 * Whether an app got taller by just what its window gained between two reports, to a pixel’s rounding.
 * @param {{ height: number, window: number }} was @param {{ height: number, window: number }} now
 */
const followed = (was, now) => Math.abs(now.height - now.window - (was.height - was.window)) <= 1;

/** One wait at a time: a new one takes the last one’s place, and stop() ends it. */
function oneWait(later, cancel) {
  let timer = null;
  const stop = () => cancel(timer);
  const wait = (/** @type {() => void} */ fn, /** @type {number} */ ms) => {
    stop();
    timer = later(fn, ms);
  };
  return { wait, stop };
}

/**
 * The height of one app’s frame, past the cap.
 * @param {{ cap: () => number, size: () => void, measure: () => void, now?: () => number,
 *   later?: (fn: () => void, ms: number) => any, cancel?: (timer: any) => void }} o
 *   size: sizes the frame to height(); measure: has the app report its height again, once its frame is at height()
 */
export function growth({ cap, size, measure, now = () => performance.now(), later = setTimeout, cancel = clearTimeout }) {
  let is = fresh();
  let last = { height: 0, window: 0 };
  let height = 0;
  let sizedAt = 0;
  const { wait, stop } = oneWait(later, cancel);
  const give = (/** @type {number} */ h) => {
    height = h;
    size();
  };
  /** Puts the frame at the cap, to measure the app there. */
  const toCap = (/** @type {{ first?: boolean, tall?: number }} */ why) => {
    stop();
    is = { ...fresh(), ...why, atCap: true };
    size();
  };
  /** An app that follows its frame stays at the cap. Any other gets its height, and what’s seen next starts over. */
  const settle = (/** @type {boolean} */ follows, /** @type {number} */ h, stays = false) => {
    stop();
    is = { ...fresh(), stays, atCap: follows };
    if (!follows) give(h);
  };
  return {
    /** The frame’s height now. */
    height: () => (is.atCap ? cap() : height),
    /** Postbox sized the frame: growth soon after may be that. */
    sized() {
      sizedAt = now();
    },
    /** The app reported its height, in a window this tall. @param {{ height: number, window: number }} m */
    reported(m) {
      const was = last;
      const ours = m.height > was.height && was.window > 0 && m.window !== was.window && now() - sizedAt < SOON_MS;
      last = m;
      // Put at the cap and not resized yet: its new height takes longer to reach an app off screen, and waits for a
      // press to end (after-press.mjs). A resize meanwhile can put the cap at the window it has, or a pixel or two off:
      // it’s there then, but can’t be told from one that follows its window, so it gets its height.
      const there = Math.abs(m.window - cap()) <= 2;
      if ((is.first || is.tall) && m.window === was.window && !there) return wait(measure, ASK_MS);
      if (is.first) return settle(Math.abs(m.window - was.window) > 2 && followed(was, m), m.height);
      if (is.tall) return settle(m.height < is.tall, m.height, m.height >= is.tall);
      if (is.atCap && m.height > cap()) return;
      // Within 2 px of the cap, the cap is no other window to measure it in.
      if (m.height > cap() && m.window < cap() - 2) {
        toCap({ first: true });
        return measure();
      }
      if (!ours || m.height <= cap()) return settle(false, m.height);
      if (is.stays) return;
      if (is.quiet) {
        toCap({ tall: m.height });
        wait(measure, ASK_MS);
      } else if (++is.streak < 3) give(m.height);
      else
        wait(() => {
          is.quiet = true;
          give(m.height);
        }, SOON_MS);
    },
  };
}
