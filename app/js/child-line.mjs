// The line that says an agent started a temporary one for a task (server/children.mjs), and how that ended, in the thread of
// the message it was started from, where its work is; and the one that says it has left.

import { clip } from '/shared/text.mjs';
import { hrefOf } from './client.mjs';
import { h, icon } from './dom.mjs';

/** How a child agent stands, after its name. */
const STATE = /** @type {Record<string, string>} */ ({
  waiting: 'waits for a place',
  working: 'at work',
  done: 'finished',
  failed: 'failed',
  stopped: 'stopped',
  // One that stays after its result (server/child-stay.mjs), and one that left after a day with no turn.
  stays: 'finished, and stays for questions',
  idle: 'left after a day with no turn',
});

/** @type {Record<string, (it: any) => HTMLElement>} */
export const CHILD_LINES = Object.freeze({
  child: (it) => {
    const name = it.topicId ? h('a', { href: hrefOf(it.topicId), 'aria-label': `${it.handle}: open its thread` }, it.handle) : h('b', it.handle);
    // In its own thread the task is the message below. A line v5.48.0 left in a conversation has nothing that repeats it.
    // One of several started together, whose parent hears once all have ended (server/child-batch.mjs).
    const together = it.batch?.of > 1 ? `${it.batch.ended ?? 0} of ${it.batch.of} ended` : '';
    // One past the cap on its computer says how many wait before it (server/child-queue.mjs).
    const ahead = it.state === 'waiting' && it.ahead ? `${it.ahead} ahead` : '';
    const how = [STATE[it.state] ?? it.state, ahead, together, it.topicId ? clip(it.text, 120) : it.branch].filter(Boolean).join(' · ');
    // One sentence, so it wraps as words do, and not in a column beside the names.
    // A copy of a room agent says whose (server/child-copy.mjs).
    const copy = it.copyOf ? `, a copy of ${it.copyOf}` : '';
    return h('div.col.sys-line', icon('agent', 'i-sm'), h('span', h('b', it.by), ' started ', name, copy, h('span.dim', ` · ${how}`)));
  },
  // Someone wrote to one that had left (server/child-close.mjs), or an agent left with messages unread (server/unread-left.mjs).
  'child-gone': (it) => h('div.col.sys-line', icon('agent', 'i-sm'), it.text),
});
