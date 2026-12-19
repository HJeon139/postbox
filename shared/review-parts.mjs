// A long send of the person’s review in parts (#2217, designs/review-cases.md, 9.6 and 9.7): one request a part, each
// stored whole as it arrives, and the review’s agents woken once, by the last, which carries the verdict
// (server/review-parts.mjs holds the earlier ones back).

/**
 * How long a send’s parts wait for the rest of it: past this with no part coming, they go to its agents as they stand,
 * told the rest didn’t come (the owner, 17 December 2026). The page sends the rest when the review is opened again.
 */
export const STALL_MS = 10 * 60_000;

/** The most comments one request sends: a longer send goes in parts of this many. */
export const SEND_PART = 200;
/** The most parts one send has: 1,000 comments a part’s worth of times over. */
const MOST = 10_000;
const SEND_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * A part as sent, checked: undefined when the send is whole, null when it isn’t one.
 * @param {unknown} v @returns {{ send: string, n: number, of: number } | null | undefined}
 */
export function partOf(v) {
  if (v === undefined) return undefined;
  if (!v || typeof v !== 'object') return null;
  const { send, n, of } = /** @type {Record<string, unknown>} */ (v);
  if (typeof send !== 'string' || !SEND_ID.test(send)) return null;
  if (!Number.isSafeInteger(of) || !Number.isSafeInteger(n)) return null;
  if (
    /** @type {number} */ (of) < 2 ||
    /** @type {number} */ (of) > MOST ||
    /** @type {number} */ (n) < 1 ||
    /** @type {number} */ (n) > /** @type {number} */ (of)
  )
    return null;
  return { send, n: /** @type {number} */ (n), of: /** @type {number} */ (of) };
}

/** Whether an answer’s values are a part before its send’s last. @param {any} values */
export const isEarlyPart = (values) => Boolean(values?.part && values.part.n < values.part.of);
