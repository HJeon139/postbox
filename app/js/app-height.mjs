// How tall an app with no cap on its height is drawn (apps.mjs): one in a review, answered or not. Its frame
// takes the height the app reports (app/kit/size.js). An app that’s always a little taller than its window, such as
// `min-height: 100vh` with a margin, then grows with every height it’s given, without end, and no height shows all of it.
// In the transcript the cap stops it. Here, past that cap, Postbox tells the growth its own resize made from the app’s:
//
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

const fresh = () => ({ streak: 0, quiet: false, tall: 0, stays: false, atCap: false });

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
  let timer = null;
  const give = (/** @type {number} */ h) => {
    height = h;
    size();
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
      const grew = m.height > last.height;
      const ours = grew && last.window > 0 && m.window !== last.window && now() - sizedAt < SOON_MS;
      last = m;
      if (is.tall) {
        // Asked, with the frame at the cap.
        const follows = m.height < is.tall;
        cancel(timer);
        is = { ...fresh(), stays: !follows, atCap: follows };
        return follows ? undefined : give(m.height);
      }
      if (is.atCap && m.height > cap()) return;
      if (!ours || m.height <= cap()) {
        cancel(timer);
        is = fresh();
        return give(m.height);
      }
      if (is.stays) return;
      if (is.quiet) {
        is = { ...fresh(), tall: m.height, atCap: true };
        size();
        timer = later(measure, ASK_MS);
      } else if (++is.streak < 3) give(m.height);
      else
        timer = later(() => {
          is.quiet = true;
          give(m.height);
        }, SOON_MS);
    },
  };
}
