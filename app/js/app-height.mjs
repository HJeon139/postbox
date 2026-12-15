// How tall an app with no cap on its height is drawn (apps.mjs): one in a review, answered or not. Its frame
// takes the height the app reports (app/kit/size.js). An app that’s always a little taller than its window, such as
// `min-height: 100vh` with a margin, then grows with every height it’s given, without end, and no height shows all of it.
// In the transcript the cap stops it. Here, past that cap, Postbox tells the growth its own resize made from the app’s:
//
// - The first height past the cap isn’t given. The frame gets the cap, and the app is measured there. Taller by just
//   what its window gained, it follows, and stays at the cap, so nobody sees the frame climb. Otherwise it gets the
//   height it has, and what’s below tells the rest: an app that follows late, or by another measure.
// - Growth while the frame stood still is the app’s own. It’s given, and what’s below starts over.
// - Growth right after Postbox’s resize may be either, as a list can gain a row just then. After three in a row the
//   frame stands still for a moment. Nothing more then, and growth again at the next height, means the app may follow
//   its frame, so it’s asked: the frame goes back to the cap. Shorter there, it follows, and stays at the cap, the
//   height it has in the transcript, whatever grows in it, since a taller frame would show no more of it: until it’s
//   shorter than the cap, or drawn anew. No shorter, it gets its height back, and grows no more from a resize alone.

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
      if (is.first) {
        if (m.window !== was.window) return settle(followed(was, m), m.height);
        // Not resized yet: its frame’s new height takes longer to reach an app that’s off screen.
        return wait(measure, ASK_MS);
      }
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
