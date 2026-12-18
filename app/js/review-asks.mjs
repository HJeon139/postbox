// What a review on the page asks for, a page at a time (#2217, designs/review-cases.md, sheet 9): the rest of its draft’s
// threads by themselves, an older revision’s finished threads 50 at a time as the person asks, the words of a thread’s
// comments as they’re shown, and where a thread the person writes in is on the text now. What came is added to the
// review’s copy (review-whole.mjs) once its item is as new.

import { client } from './client.mjs';
import { h } from './dom.mjs';
import { handOf } from './review-whole.mjs';

/** How many of a list one press shows (#2217): the next 50, as a page of them is. */
export const UNFOLD = 50;

/**
 * What a button that shows the next of some says: how many it shows, and how many are left when that’s not all (#2217).
 * @param {number} left @param {string} one @param {string} many
 */
export const showMore = (left, one, many) =>
  left > UNFOLD ? `Show ${UNFOLD} more ${many} (${left.toLocaleString('en-US')} left)` : `Show ${left} more ${left === 1 ? one : many}`;

/** Draws a review again, as a change of its item does. @param {any} item @param {string} threadId */
const redraw = (item, threadId) => client.emit({ type: 'item.patch', data: { threadId, id: item.id, patch: {} } });

/**
 * Asks for a list’s next page, once at a time, until it has none; after one failed, only as the person tries again.
 * @param {any} item @param {string} threadId @param {string} name  the list’s @param {Record<string, string | number>} first  what asks for its first page
 * @param {{ again?: boolean, once?: boolean, pressed?: boolean }} [how]  once: the first page is all it asks for; pressed: a
 *   button asked, which says it’s loading
 */
export async function askPage(item, threadId, name, first, { again = false, once = false, pressed = false } = {}) {
  const hand = handOf(item);
  if (!hand) return;
  const list = hand.lists.get(name) ?? { next: undefined, asking: false, failed: '', first, once };
  hand.lists.set(name, list);
  if (list.asking || list.next === null || (list.failed && !again)) return;
  Object.assign(list, { asking: true, failed: '' });
  // So what was pressed says it’s loading.
  if (again || pressed) redraw(item, threadId);
  const { epoch } = client;
  const query = new URLSearchParams(Object.entries(typeof list.next === 'string' ? { cursor: list.next } : list.first).map(([k, v]) => [k, String(v)]));
  try {
    const r = await fetch(`/api/threads/${threadId}/items/${item.id}/review?${query}`, { cache: 'no-store' });
    const got = await r.json().catch(() => null);
    if (!r.ok) throw new Error(got?.error ?? 'Postbox didn’t answer.');
    // Another history’s is asked for again; one newer than the item waits there for its event.
    if (got.epoch === epoch) {
      // With the list that asked: one asked for again since, as after a gap, has another, and this answer is dropped.
      hand.arrived.push({ ...got, name, asked: list });
      list.next = list.once ? null : got.next;
    }
  } catch (e) {
    list.failed = e instanceof TypeError ? 'Postbox didn’t answer.' : /** @type {Error} */ (e).message;
  }
  list.asking = false;
  redraw(item, threadId);
}

/** The words of a thread’s comments the page shows without them: the 50 below the newest missing one. @param {any} item @param {string} threadId @param {any} t @param {number} below */
export const askComments = (item, threadId, t, below) => askPage(item, threadId, `comments:${t.id}:${below}`, { thread: t.id, before: below }, { once: true });

/** Whether a list failed. @param {any} item */
const failedOf = (item) => [...(handOf(item)?.lists ?? new Map())].filter(([, l]) => l.failed);

/** What stands in a thread for the comments that aren’t here: why they didn’t load is under the draft. @param {any} item */
export const standIn = (item) => (failedOf(item).length ? 'These comments didn’t load' : 'Loading comments');

/**
 * What a drawn review says of comments that aren’t here, above its controls: nothing when it shows none of them; that
 * they’re loading, which asks for them; that they didn’t load, with Try again; or on an older revision, how many more of
 * its finished threads there are, to show the next 50. @param {any} item
 * @param {{ threadId: string, revision: number | null }} drawn  revision: the older one on screen
 */
export function restNote(item, { threadId, revision }) {
  const hand = handOf(item);
  if (!hand) return null;
  const failed = failedOf(item);
  if (failed.length) return failedNote(item, threadId, failed);
  const loading = () => h('p.small.dim.rv-rest', { role: 'status' }, 'Loading comments');
  const asks = [];
  if (!hand.whole) asks.push(() => askPage(item, threadId, 'draft', {}));
  // One reopened by an event that brought only what was just said in it has no first comment here.
  const unbegun = [...hand.threads.values()].filter((t) => t.comments[0]?.missing).map((t) => t.id);
  for (const id of new Set([...hand.stale, ...[...hand.writing].filter((id) => !hand.threads.has(id)), ...unbegun])) {
    // Asked for and answered before, it’s needed again, as at a later revision: it’s asked for again.
    const spent = hand.lists.get(`thread:${id}`);
    if (spent?.next === null && !spent.asking && !spent.failed) hand.lists.delete(`thread:${id}`);
    asks.push(() => askPage(item, threadId, `thread:${id}`, { now: id }, { once: true }));
  }
  if (revision !== null && !hand.lists.has(`revision:${revision}`)) asks.push(() => askPage(item, threadId, `revision:${revision}`, { revision }));
  if (asks.length) {
    queueMicrotask(() => asks.forEach((ask) => void ask()));
    return loading();
  }
  return revision === null ? null : moreOn(item, threadId, revision);
}

/** An older revision’s finished threads that aren’t here yet: the button that shows the next of them. @param {any} item @param {string} threadId @param {number} revision */
function moreOn(item, threadId, revision) {
  const hand = /** @type {import('./review-whole.mjs').Hand} */ (handOf(item));
  const list = hand.lists.get(`revision:${revision}`);
  const [resolved = 0, outdated = 0] = item.review.finished?.[revision] ?? [];
  let here = 0;
  for (const t of hand.threads.values()) if (t.started === revision && (t.status === 'resolved' || t.status === 'outdated')) here++;
  const left = resolved + outdated - here;
  if (!list || list.next === null || left <= 0) return null;
  const asking = list.asking;
  return h(
    'div.rv-rest',
    h(
      'button.btn.sm',
      {
        type: 'button',
        'data-part': `rest:${revision}`,
        'aria-disabled': asking ? 'true' : null,
        onclick: () => (asking ? undefined : askPage(item, threadId, `revision:${revision}`, { revision }, { pressed: true })),
      },
      asking ? 'Loading comments' : showMore(left, 'comment', 'comments'),
    ),
  );
}

/** @param {any} item @param {string} threadId @param {[string, import('./review-whole.mjs').List][]} failed */
const failedNote = (item, threadId, failed) =>
  h(
    'div.rv-rest',
    { role: 'alert' },
    h('span.small', `The rest of the comments didn’t load. ${failed[0][1].failed}`),
    h(
      'button.btn.sm',
      {
        type: 'button',
        'data-part': 'rest',
        onclick: () => {
          for (const [name, list] of failed) void askPage(item, threadId, name, list.first, { again: true });
        },
      },
      'Try again',
    ),
  );

/** What a review’s journal lost, or nothing. @param {any} item */
export function lostNote(item) {
  const n = Math.max(item.review?.lost ?? 0, handOf(item)?.lost ?? 0);
  if (!n) return null;
  return h(
    'p.small.dim.rv-rest',
    `Postbox couldn’t read ${n} ${n === 1 ? 'entry' : 'entries'} of this review’s comments: their file was damaged or cut short. The rest is here.`,
  );
}
