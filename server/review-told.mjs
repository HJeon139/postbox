// What an author is told of its update’s entries that did less than it may have meant
// (designs/architecture/review-updates.md, “What the author is told”). No name in it has an @: an agent that copies the
// words into a reply would wake whom they name (designs/review-state.md, “What agents read”).

import { PERSON } from '../shared/review-comments.mjs';
import { leftOutText } from '../shared/review-entries.mjs';
import { namesOf } from '../shared/review-words.mjs';

/** The most threads a sentence names; the rest are counted. */
const NAMED = 5;
/** @param {string[]} ids */
const listed = (ids) => (ids.length > NAMED ? `${ids.slice(0, NAMED).join(', ')} and ${ids.length - NAMED} more` : namesOf(ids));

/**
 * Each thing to say, in its order, with what it says of the threads it’s true of. host: whether an agent on a host, which
 * read “sent” before Postbox saw its call, is told at its next turn: what it must do something about, or didn’t mean.
 * @type {{ why: string, host: boolean, says: (ids: string, many: boolean, told: any[]) => string }[]}
 */
const SAYS = [
  {
    why: 'same',
    host: false,
    says: (ids, many) => (many ? `Nothing was new in ${ids}, so they’re as they were.` : `Nothing was new in ${ids}, so it’s as it was.`),
  },
  {
    why: 'said',
    host: true,
    says: (ids, many) => `${ids} already ${many ? 'have' : 'has'} those words, so they weren’t added again.`,
  },
  {
    why: 'moved',
    host: true,
    says: (ids, many, [{ status }]) =>
      many
        ? `${ids} are ${status}; they already have those words, so they weren’t added again.`
        : `${ids} is ${status}; it already has those words, so they weren’t added again.`,
  },
  {
    why: 'closed',
    host: true,
    says: (ids, many, [{ status }]) => `${ids} ${many ? 'stay' : 'stays'} ${status}: only a new comment opens a thread again.`,
  },
  {
    why: 'others',
    host: true,
    says: (ids, _many, told) => {
      const n = told.reduce((sum, t) => sum + t.n, 0);
      return `${n === 1 ? '1 comment in another name wasn’t' : `${n} comments in another name weren’t`} added (${ids}): update_block adds only yours.`;
    },
  },
  {
    why: 'unsure',
    host: true,
    says: (ids, _many, told) => {
      const n = told.reduce((sum, t) => sum + t.n, 0);
      const what = n === 1 ? `1 comment with no name wasn’t added (${ids}): it comes` : `${n} comments with no name weren’t added (${ids}): each comes`;
      return `${what} before words already there, so it may be someone else’s. If it’s yours, send it alone.`;
    },
  },
  {
    why: 'done',
    host: false,
    says: (ids, many) =>
      many
        ? `The text of ${ids} is gone from the draft, so they’re done, with your replies in them.`
        : `The text of ${ids} is gone from the draft, so it’s done, with your reply in it.`,
  },
  {
    why: 'gone',
    host: false,
    says: (ids, many) =>
      many
        ? `${ids} are outdated: their text is gone from the draft, so they weren’t resolved, and nothing more is needed.`
        : `${ids} is outdated: its text is gone from the draft, so it wasn’t resolved, and nothing more is needed.`,
  },
];

/** Things told, in groups with the same key. @param {any[]} told @param {(t: any) => string} key @returns {any[][]} */
function groupsOf(told, key) {
  /** @type {Map<string, any[]>} */
  const groups = new Map();
  for (const t of told) groups.set(key(t), [...(groups.get(key(t)) ?? []), t]);
  return [...groups.values()];
}

/** Whoever changed a thread’s status, unread: one sentence for each of them and each status. @param {any[]} told */
function unreadText(told) {
  const by = groupsOf(told, (t) => `${t.status} ${t.by}`);
  return by.map((of) => {
    const [{ status, by: who }] = of;
    const did = status === 'open' ? 'reopened' : 'resolved';
    const many = of.length > 1;
    return `${who === PERSON ? 'The person' : who.replace(/^@/, '')} ${did} ${listed(of.map((t) => t.id))}, which you haven’t read yet, so ${many ? 'they stay' : 'it stays'} ${status}; you’ll hear of it in your next turn.`;
  });
}

/**
 * What follows the answer to an update, and what an agent on a host must still hear of it.
 * @param {import('./review-entries.mjs').Told[]} told @param {import('../shared/review-entries.mjs').Wrong[]} wrong  entries
 *   whose shape isn’t right, which a host’s shim said in the call
 * @param {boolean} [wrote]  whether anything was
 * @returns {{ note: string, left: string }}  left: '' when there’s nothing to pass on
 */
export function toldText(told, wrong, wrote = true) {
  const of = (/** @type {string} */ why) => told.filter((t) => t.why === why);
  const out = of('left').map(({ id, said }) => ({ name: id, why: said }));
  const says = SAYS.filter(({ why }) => of(why).length && (wrote || why !== 'same')).flatMap((s) => {
    // A sentence that says a status is true of the threads that have it.
    const by = groupsOf(of(s.why), (t) => (s.why === 'moved' || s.why === 'closed' ? t.status : ''));
    return by.map((ts) => ({ host: s.host, text: s.says(listed(ts.map((t) => t.id)), ts.length > 1, ts) }));
  });
  const unread = unreadText(of('unread'));
  const join = (/** @type {string[]} */ xs) => xs.filter(Boolean).join(' ');
  const note = join([
    wrote && out.length + wrong.length ? 'The rest was applied.' : '',
    leftOutText([...wrong, ...out]),
    ...says.map((s) => s.text),
    ...unread,
  ]);
  const left = join([leftOutText(out), ...says.filter((s) => s.host).map((s) => s.text), ...unread]);
  return { note: note && ` ${note}`, left };
}
