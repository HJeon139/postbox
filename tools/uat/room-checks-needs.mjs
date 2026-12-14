// The check of going to what an agent needs (#285): the runner’s go_to_needs action clicks the top bar’s “Next that
// needs you” button or an agent’s needs-you ring, and records where focus landed (facts.probes.jumps). Part of
// tools/uat/room-checks.mjs’s CHECKS, kept apart to keep that file to its size.

import { replacedReply } from '../../shared/marked-items.mjs';
import { conversationOf, needsOrder, needsYouNow, whereNeeds } from '../../shared/needs.mjs';
import { escapeRegExp } from '../../shared/regex.mjs';
import { placeOf } from './room-events.mjs';

const PLACES = {
  next: 'the “Next that needs you” button',
  rail: 'its rail row',
  agents: 'its ring in the Agents section',
  message: 'the ring beside its message',
};

/**
 * Who needed you when the runner clicked, in the order ⌃J takes them from the page it was on (a location.hash).
 * @param {any} state  @param {string} hash
 * @returns {{ here: string|null, needing: { handle: string, sessionId: string, itemId: string, kind: string, threadId: string, side: boolean, here: boolean }[] }}
 */
export function needsAt(state, hash) {
  const m = /^#\/t\/([^/]+)/.exec(String(hash ?? ''));
  const here = m && state.threads[m[1]] ? conversationOf(state, m[1]) : null;
  const live = Object.values(state.sessions ?? {}).filter((se) => !se.archived && state.threads[se.threadId]);
  return {
    here,
    needing: needsOrder(state, live, here).map((se) => {
      const threadId = whereNeeds(state, se);
      const kind = state.threads[threadId]?.kind;
      return {
        handle: se.handle,
        sessionId: se.id,
        itemId: se.needs.itemId,
        kind: se.needs.kind,
        threadId,
        side: kind === 'side' || kind === 'topic',
        here: !!here && conversationOf(state, threadId) === here,
      };
    }),
  };
}

/** Where a jump should land: the agent clicked, or for ⌃J, the first in its order unless it follows another press. */
function expected(j, prev) {
  const needing = j.expect?.needing ?? [];
  if (j.from !== 'next') return needing.find((n) => n.handle === j.handle) ?? null;
  // Pressed again right after a press, it moves on through the rest: any of them is right.
  return prev?.from === 'next' ? null : (needing[0] ?? null);
}

/**
 * Each need an agent kept though there was nothing to go to (#2294): the item it names isn’t anywhere, or is a reply its
 * replay replaced, which the page doesn’t draw. Read from the run’s events, so a need that was stuck only while a turn
 * ran is found after it cleared. Postbox lets go of a need in the write right after its reply is replaced, so a need is
 * stuck once the session’s next event still names that item, or none came. O(the events).
 * @param {any} f  the run’s facts: events, in order, and state
 */
function needsNothing(f) {
  const kinds = new Map(); // each item as the events so far left it: its kind and status
  const known = new Set(Object.values(f.state?.items ?? {}).flatMap((list) => list.map((/** @type {any} */ it) => it.id)));
  const lostEvents = (f.gaps ?? []).some((/** @type {any} */ g) => g.lost !== 'live');
  const sessions = new Map(); // each session’s latest event
  const doubted = new Map(); // each session’s need that named such an item when last looked at
  const out = new Map();
  const why = (/** @type {string} */ id) => {
    const it = kinds.get(id);
    if (replacedReply(it)) return 'a reply its replay replaced, which the page doesn’t draw';
    return it || known.has(id) || lostEvents ? null : 'an item that isn’t in any conversation';
  };
  const doubt = (/** @type {any} */ se) => {
    const reason = needsYouNow(se) ? why(se.needs.itemId) : null;
    if (reason) doubted.set(se.id, { se, reason });
    else doubted.delete(se.id);
  };
  const stuck = (/** @type {any} */ { se, reason }) => out.set(`${se.id}:${se.needs.itemId}`, { se, reason });
  for (const { type, data } of [...(f.events ?? [])].sort((a, b) => placeOf(a) - placeOf(b))) {
    if (type === 'item.add') kinds.set(data.item.id, { kind: data.item.kind, status: data.item.status });
    else if (type === 'item.patch' || type === 'item.move') {
      const it = kinds.get(data.id);
      if (!it || !Object.hasOwn(data.patch ?? {}, 'status')) continue;
      it.status = data.patch.status;
      for (const se of sessions.values()) if (se.needs?.itemId === data.id) doubt(se);
    } else if (type === 'session') {
      const before = doubted.get(data.id);
      sessions.set(data.id, data);
      doubt(data);
      if (before && before.se.needs.itemId === data.needs?.itemId && doubted.has(data.id)) stuck(doubted.get(data.id));
    }
  }
  for (const left of doubted.values()) stuck(left);
  return [...out].map(([key, { se, reason }]) => ({
    key: `needs-nothing:${key}`,
    title: `@${se.handle} needed you for something that wasn’t there`,
    evidence: `Its ${se.needs.kind} need named ${se.needs.itemId}, ${reason}, while it was “${se.state}”${se.updatedAt ? ` at ${new Date(se.updatedAt).toISOString()}` : ''}.`,
  }));
}

export const NEEDS_CHECKS = [
  { id: 'needs-nothing', inputs: ['events', 'state'], issue: 2294, run: needsNothing },
  {
    id: 'needs-jump-missed',
    inputs: ['probes'],
    issue: 285,
    run: (f) =>
      (f.probes?.jumps ?? []).flatMap((j, i, all) => {
        const needing = j.expect?.needing ?? [];
        if (!needing.length) return [];
        const want = expected(j, all[i - 1]);
        // An agent that didn’t need you when clicked: its ring does what it always did.
        if (j.from !== 'next' && !want) return [];
        const onAsk = needing.find((n) => n.itemId === j.landed?.key);
        const right = want ? j.landed?.key === want.itemId : !!onAsk;
        const where = j.landed
          ? `${onAsk ? `@${onAsk.handle}’s ask` : `item ${j.landed.key}`}${j.landed.onScreen ? '' : ' (off screen)'}${j.landed.outlined ? '' : ' (not outlined)'}`
          : 'nothing';
        if (right && j.landed?.onScreen && j.landed?.outlined) return [];
        const who = want ? `@${want.handle}` : 'the next agent';
        return [
          {
            title: `Going to what ${who} needs from ${PLACES[j.from] ?? j.from} didn’t land on its ask`,
            evidence: `Step ${j.step}: from ${j.before}, with ${needing.map((n) => `@${n.handle}${n.side ? ' (side thread)' : ''}`).join(', ')} waiting, focus landed on ${where}${want && !right ? `, not @${want.handle}’s ask` : ''}.`,
          },
        ];
      }),
  },
];

export const NEEDS_TRIGGERS = {
  'two-need-you': {
    issue: 285,
    says: 'two or more agents needed you at once when you went to one of them',
    recorded: (f) => Array.isArray(f.probes?.jumps),
    run: (f) =>
      (f.probes.jumps ?? [])
        .filter((j) => (j.expect?.needing ?? []).length >= 2)
        .map((j) => ({ at: j.at ?? null, evidence: `${j.expect.needing.map((n) => `@${n.handle}`).join(', ')} were waiting at step ${j.step}.` })),
  },
  'side-thread-need': {
    issue: 285,
    says: 'you went to what an agent needed in a side or topic thread',
    recorded: (f) => Array.isArray(f.probes?.jumps),
    run: (f) =>
      (f.probes.jumps ?? [])
        .filter((j) => (j.expect?.needing ?? []).some((n) => n.side && (j.from === 'next' || n.handle === j.handle)))
        .map((j) => ({ at: j.at ?? null, evidence: `Step ${j.step}, from ${PLACES[j.from] ?? j.from}.` })),
  },
  'ring-jump': {
    issue: 285,
    says: 'you clicked a waiting agent’s ring or row, not the global button',
    recorded: (f) => Array.isArray(f.probes?.jumps),
    run: (f) =>
      (f.probes.jumps ?? [])
        .filter((j) => j.from !== 'next' && (j.expect?.needing ?? []).some((n) => n.handle === j.handle))
        .map((j) => ({ at: j.at ?? null, evidence: `@${j.handle}, from ${PLACES[j.from] ?? j.from}, at step ${j.step}.` })),
  },
  'declined-add-no-card': {
    issue: 693,
    says: 'after you declined adding an agent, another agent mentioned it in prose, and no new card asked you again',
    recorded: (f) => !!f.state,
    run: declinedThenMentioned,
  },
};

/**
 * Each prose mention of an agent the person declined to add, later in that conversation, with no add-agent card for it
 * after the decline (#693). Read from the items alone, in the order the conversation keeps them; O(items).
 * @param {any} f  the run's facts: threads, and state.items by thread
 */
function declinedThenMentioned(f) {
  const out = [];
  for (const t of f.threads ?? []) {
    const items = f.state?.items?.[t] ?? [];
    items.forEach((card, i) => {
      if (card.kind !== 'hop' || !card.join || card.status !== 'declined') return;
      const after = items.slice(i + 1);
      const askedAgain = after.some((x) => x.kind === 'hop' && x.join && x.to === card.to);
      const mention = new RegExp(`(^|[^\\w@])@${escapeRegExp(card.to)}(?![\\w-])`);
      // The person adding that agent themselves lifts the decline (#789, `lifted` is when): a mention after it rightly
      // reaches the agent with no card, so only one before it counts.
      const standing = (x) => !card.lifted || (x.at ?? 0) < card.lifted;
      const said = after.find((x) => x.kind === 'agent' && typeof x.text === 'string' && mention.test(x.text) && standing(x));
      if (said && !askedAgain)
        out.push({
          at: said.at ?? null,
          evidence: `card ${card.id} to add @${card.to} was declined; @${said.handle} then mentioned @${card.to} (${said.id}), and no card asked again`,
        });
    });
  }
  return out;
}
