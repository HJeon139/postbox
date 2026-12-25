// The cases of what a peer says it takes beyond the protocol’s version (#2581; `features`, and the tool’s `images`),
// beside the rest in remote-protocol-cases.mjs.

const features = {
  ok: { images: true },
  bad: [
    [{ images: 'yes' }, /features\.images must be/],
    [{ images: true, video: true }, /“video” isn’t a field of features/],
  ],
};

export const FEATURE_CASES = /** @type {Record<string, Record<string, { ok: any, bad: [any, RegExp][] }>>} */ ({
  'postbox-to-daemon': { features },
  'shim-to-daemon': { features },
});
