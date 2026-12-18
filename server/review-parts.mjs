// The person’s long review send in parts (#2217, designs/review-cases.md, 9.6 and 9.7): each part is stored as it
// arrives, and its entry waits in its agents’ inboxes, as one whose file still uploads does (arriving-uploads.mjs), so
// no turn acts on half a review. The send’s last part, which carries the verdict, lets them go, and one turn takes them
// together (sameBlockAnswer). A send whose last part never comes is let go by the person’s next send or dismissal there,
// whichever comes: their entry is later, and isn’t a part waiting itself. A correction is neither: it waits with them.

import { isEarlyPart } from '../shared/review-parts.mjs';

/** Whether an entry is the person’s answer on a review that’s a part before its send’s last. @param {any} e */
const isEarly = (e) => e.source === 'answer' && isEarlyPart(e.message?.event?.values);
/** Whether an entry ends a send whose last part never came: the person’s whole send there, or their dismissal; never a correction. @param {any} e */
const ends = (e) => e.source === 'answer' && ['submit', 'dismiss'].includes(e.message?.event?.action) && !isEarly(e);

/**
 * Whether an entry waits for the rest of a send: an early part with no later send or dismissal of the person’s on that
 * review, or the person’s correction there after one, which is of words the agent hasn’t heard yet.
 * @param {{ id: string, itemId?: string, source: string, message?: any }} e @param {any[]} waiting  its agent’s, in order
 */
export function waitsForParts(e, waiting) {
  if (e.source !== 'answer') return false;
  const at = waiting.findIndex((x) => x.id === e.id);
  if (isEarly(e)) return !waiting.slice(at + 1).some((x) => x.itemId === e.itemId && ends(x));
  return e.message?.event?.action === 'correct' && waiting.slice(0, at).some((x) => x.itemId === e.itemId && isEarly(x) && waitsForParts(x, waiting));
}
