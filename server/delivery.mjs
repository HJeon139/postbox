// Delivery (designs/architecture/services.md, “Delivery and Turns, built as the inbox”): each agent’s inbox in each
// conversation, as stored entries. An entry is one message for one agent, stored when the message it comes from is
// final (designs/rooms-at-scale.md, “What an entry is”). Nothing is held, merged or dropped: the sender’s newer posts
// are named on what a turn takes (“posted since”, derived then: posted-since.mjs, #1044), and only the person’s Stop and
// delete end one unread.
//
// Its invariants:
// - a send with a retry id already stored makes no second entry (#1138); one entry per final item and recipient is
//   its senders’ rule, such as the item.final listener’s, not something send can check;
// - a take is stored when the turn starts, so a restart knows what the turn held, and a lost turn’s entries reopen
//   once, as a resend (#466);
// - entry.waiting is raised only for an agent that can start a turn now: not busy in Running, its session not failed,
//   not held at the chain cap, and with a waiting entry that isn’t a notice.
//
// Depends on Store, Bus and Running. Until Turns is a service, the composition root listens to entry.waiting and starts
// the turn through today’s deliver, and the chain cap is a predicate the root binds (`chainHeld`).

import { alone, onReview, sameBlockAnswer } from './entry-groups.mjs';
import { postedSince, postPosition } from './posted-since.mjs';
import { spent } from './review-rereview.mjs';
import { newId } from './store.mjs';
import { arrival } from './turn-batch.mjs';

/** Where an entry comes from (designs/rooms-at-scale.md, “What an entry is”). A notice never starts a turn. */
export const SOURCES = Object.freeze(['mention', 'person', 'command', 'review', 'rereview', 'answer', 'event', 'check', 'scheduled', 'notice']);

/**
 * Sources that are the person’s own action, an app’s event included, since it’s their click: one starts a failed
 * agent’s turn, as it did before entries.
 */
const PERSON = new Set(['person', 'answer', 'command', 'event']);

/**
 * Whether an agent is out of quota now: a failed turn recorded it (turn-quota.mjs), and the reset the harness gave, if
 * any, is still ahead (#442). @param {{ quota?: { until: number | null } | null }} se
 */
const outOfQuota = (se) => Boolean(se.quota) && (se.quota?.until == null || se.quota.until > Date.now());

/** @typedef {'waiting'|'taken'|'delivered'|'failed'|'stopped'} EntryState */
/**
 * An entry as stored, in the shape server/turn-input.mjs reads: `itemId` or `text`, never both; `from` the sender’s
 * handle without its @, or “you” for the person, and absent for Postbox. `takenBy` is the turn that took it, and
 * `retryId` what a retried send carries (#1138). `woken`, on an entry the person’s Retry reopened, is whom its failed
 * turn’s reply already handed work to, so the turn that takes it doesn’t again (#485). `bounce`, on a mention, is a reply
 * that went back on its own to the agent that woke its writer (reply-back.mjs): a turn only such replies woke may end
 * quietly (#1543, empty-reply.mjs). `message` is what today’s deliver is given for a review, until Turns
 * builds a turn’s input from entries (step 3). The take derives newer posts after `postCursor`. An entry stored before #1044 carries its earlier `postedSince` list.
 * `acceptedAt`, on a taken entry, is when its backend confirmed it has the message (a Claude Code process’s replay of it):
 * it stays `taken` until its turn settles, and every way back to `waiting` clears it, so it belongs to one take
 * (designs/architecture/background-processes.md, “When a message counts as delivered”).
 * @typedef {{ id: string, sessionId: string, threadId: string, source: string, itemId?: string, text?: string,
 *   message?: any, from?: string, at: number, seq: number, state: EntryState, takenBy: string|null, resend: boolean,
 *   postCursor?: import('./posted-since.mjs').Position, postedSince?: string[], retryId?: string, woken?: string[], bounce?: boolean,
 *   acceptedAt?: number | null }} Entry
 */
/**
 * An entry as a take gives it to its turn: with the ids of its sender’s posts in its thread since its message, as they
 * were when it was taken (posted-since.mjs), which its line names.
 * @typedef {Entry & { postedSince: string[] }} Taken
 */

/**
 * An entry as a turn takes it: taken by it, with its sender’s posts since as they are now (Taken).
 * @param {import('./store.mjs').Store} store
 * @param {Entry} e
 * @param {string} turnId
 * @returns {Taken}
 */
/** Back to waiting, untaken: the take’s acceptance mark goes with it, so a resend never shows as accepted before its own. */
const REOPENED = /** @type {const} */ ({ state: 'waiting', takenBy: null, acceptedAt: null });

const asTaken = (store, e, turnId) => ({ ...e, state: 'taken', takenBy: turnId, postedSince: postedSince(store, e) });

export class Delivery {
  /**
   * @param {{ store: import('./store.mjs').Store, bus: import('./bus.mjs').Bus, running: import('./running.mjs').Running,
   *   chainHeld: (entry: Entry) => boolean, sizeOf: (entry: Entry) => number }} deps
   *   chainHeld: whether the chain cap holds an entry back; sizeOf: the characters an entry takes of a turn’s budget
   */
  constructor({ store, bus, running, chainHeld, sizeOf }) {
    this.store = store;
    this.bus = bus;
    this.running = running;
    this.chainHeld = chainHeld;
    this.sizeOf = sizeOf;
    /** @type {Map<string, Set<string>>} the person’s entries each failed agent holds for the person (failedWith) */
    this.heldByFailure = new Map();
    /** @type {Map<string, any>} what an entry carries in memory only, by its id (send’s `carry`) */
    this.carried = new Map();
    /** @type {((sessionId: string) => boolean) | null} whether a run clock holds the agent, once run clocks are on (server/run-clock-install.mjs) */
    this.clockHeld = null;
  }

  /**
   * Stores one entry for one agent, and raises entry.waiting if the agent can start a turn from it. An entry with an
   * item keeps no copy of its text; one without keeps its own text (a check’s findings, an event, a notice). Until Turns
   * builds a turn’s input from entries, `message` is what today’s deliver is given for it.
   * `wake: false` stores it without raising entry.waiting: the end of the turn that wrote its item raises it, once that
   * turn has written what its failed reply says (designs/architecture/services.md, “The end of a turn”).
   * `at` is when it arrived, now unless it waited somewhere first, as a stored queue’s row did (#1423).
   * @param {{ sessionId: string, threadId: string, source: string, itemId?: string, text?: string, message?: any,
   *   from?: string, retryId?: string, at?: number, bounce?: boolean, about?: any }} e  `bounce`: a reply going back (Entry); `about`, what a notice is about
   * `carry` is a message kept in memory for the turn that takes the entry, and never stored: what an app sent, which
   * stays out of the public inbox (#1425). A restart loses it, as it lost a message held for a busy agent before.
   * @param {{ wake?: boolean, carry?: any }} [opts]
   * @returns {Entry}
   */
  send({ sessionId, threadId, source, itemId, text, message, from, retryId, at, bounce = false, about }, { wake = true, carry = undefined } = {}) {
    if (!SOURCES.includes(source)) throw new Error(`An entry’s source is one of ${SOURCES.join(', ')}, not “${source}”.`);
    if ((itemId === undefined) === (text === undefined)) throw new Error('An entry has an item or its own text, and not both.');
    const se = this.store.pending.session(sessionId);
    if (!se) throw new Error('That agent’s session doesn’t exist any more, so nothing can be sent to it.');
    if (se.retiredFork) throw new Error(`@${se.handle}’s session was retired, so nothing can be sent to it.`);
    const stored = retryId ? this.inbox(sessionId).find((x) => x.retryId === retryId) : undefined;
    if (stored) return stored;
    /** @type {Entry} */
    const entry = {
      id: newId('en'),
      sessionId,
      threadId,
      source,
      ...(itemId === undefined ? { text } : { itemId }),
      ...(message === undefined ? {} : { message }),
      ...(from === undefined ? {} : { from }),
      at: at ?? Date.now(),
      // Its place among what arrived in the same millisecond, here and with the queue’s messages (#733).
      seq: arrival(),
      ...(from && from !== 'you' ? { postCursor: postPosition(this.store) } : {}),
      state: 'waiting',
      takenBy: null,
      resend: false,
      ...(retryId === undefined ? {} : { retryId }),
      ...(bounce ? { bounce: true } : {}),
      // What a notice is about, when Postbox reads it back (the person’s unread resolve of a review’s thread, #2215).
      ...(about === undefined ? {} : { about }),
    };
    this.store.emit('entry.add', { sessionId, entry });
    if (carry !== undefined) this.carried.set(entry.id, carry);
    if (wake) this.wake(sessionId);
    return entry;
  }

  /**
   * Every session that may have entries, read pending as its writes are, so an inbox whose first entry is held behind a
   * commit is in it (#796’s class): a session’s entries go with it, so it has none without a session.
   */
  sessionIds() {
    return Object.keys(this.store.pending.sessions());
  }

  /** The agent’s entries, as memory will hold them once what is held is released. @param {string} sessionId */
  inbox(sessionId) {
    return this.store.pending.inbox(sessionId);
  }

  /** The agent’s waiting entries, oldest first. @param {string} sessionId */
  waiting(sessionId) {
    return this.inbox(sessionId).filter((e) => e.state === 'waiting');
  }

  /** Every entry made from an item, in any inbox. @param {string} itemId */
  entriesFrom(itemId) {
    return this.sessionIds().flatMap((sessionId) => this.inbox(sessionId).filter((e) => e.itemId === itemId));
  }

  /**
   * Whether the agent can start a turn from its entries now: free in Running, its session there and not failed, its run
   * clock, with run clocks on, not holding it (paused, expired or ended), and with a waiting entry that isn’t a notice and
   * isn’t held at the chain cap.
   * @param {string} sessionId
   */
  ready(sessionId) {
    if (this.running.busy(sessionId) || this.running.closing) return false;
    const se = this.store.pending.session(sessionId);
    if (!se || se.retiredFork || this.clockHeld?.(sessionId)) return false;
    return this.waiting(sessionId).some((e) => this.canStart(e, se));
  }

  /**
   * Whether an entry can start a turn: not a notice, not held at the chain cap, and, for a failed agent, the person’s
   * own action or its own scheduled wake, since anything else waits for the person; not their messages that were
   * waiting when its turn failed, though (failedWith). Out of quota, the person’s own action alone (#442).
   * @param {Entry} e @param {{ id?: string, state?: string, quota?: { until: number | null } | null }} se  the agent’s session
   */
  canStart(e, se) {
    if (e.source === 'notice' || this.chainHeld(e)) return false;
    // Out of quota, only the person’s own action tries again before the reset (#442): anything else would fail the same way.
    if (outOfQuota(se) && !PERSON.has(e.source)) return false;
    if (se.state !== 'failed') return true;
    // A scheduled wake is the agent’s own, which started a failed agent’s turn before entries, as its retries rely on (#466).
    if (e.source === 'scheduled') return true;
    return PERSON.has(e.source) && !this.heldByFailure.get(e.sessionId)?.has(e.id);
  }

  /**
   * The agent’s turn failed: the person’s messages waiting for it wait for the person to act (Retry, or a new message),
   * as their queued messages did when a failed turn’s end drained only agents’ wakes (#1146). Kept in memory, as that
   * rule was: a restart, or a host turn’s attach given up, sends what waited, as the queue’s drain did (#1135).
   * @param {string} sessionId
   */
  failedWith(sessionId) {
    const ids = this.waiting(sessionId)
      .filter((e) => e.source === 'person')
      .map((e) => e.id);
    if (ids.length) this.heldByFailure.set(sessionId, new Set(ids));
  }

  /**
   * Re-reviews with nothing left for their reviewer are done without a turn (#1975, review-rereview.mjs, spent): checked
   * here, before any turn starts from the inbox. @param {string} sessionId
   */
  dropSpent(sessionId) {
    for (const e of this.waiting(sessionId))
      if (e.source === 'rereview' && spent(this.store.pending.item(e.threadId, e.itemId ?? ''), this.store.pending.session(sessionId)?.handle))
        this.patch(e, { state: 'delivered' });
  }

  /** Raises entry.waiting for the agent, if it can start a turn now. @param {string} sessionId */
  wake(sessionId) {
    this.dropSpent(sessionId);
    if (this.ready(sessionId)) this.bus.emit('entry.waiting', { sessionId });
  }

  /**
   * A turn starts and takes the waiting entries of one thread, that of the oldest waiting entry that can start one, with
   * the notices waiting to ride it, in order, up to `budget` characters (designs/rooms-at-scale.md, “The budget”). That
   * oldest entry, the lead, is always taken: one larger than the budget still reaches a turn, and a notice before it
   * can’t crowd it out. The rest wait for the next turn, so nothing is dropped. Each taken entry records the turn.
   * `threadId` names the thread when the turn already has one: one the queue started for the person’s message there
   * takes that thread’s entries with it. Each is given, and sized, with its sender’s posts since (Taken).
   * @param {string} sessionId @param {string} turnId @param {number} [budget] @param {string} [threadId]
   * @returns {Taken[]}
   */
  take(sessionId, turnId, budget = Number.POSITIVE_INFINITY, threadId = undefined) {
    const waiting = this.waiting(sessionId).filter((e) => threadId === undefined || e.threadId === threadId || e.source === 'notice');
    const se = this.store.pending.session(sessionId) ?? {};
    const lead = waiting.find((e) => this.canStart(e, se)) ?? waiting.find((e) => e.source !== 'notice');
    if (!lead) return [];
    if (alone(lead)) {
      // A turn that already has its message (threadId) takes none: this one waits for a turn of its own.
      if (threadId !== undefined) return [];
      // The person’s sends on one block that wait right after it take one turn together (#2215), each still its own
      // entry, and nothing else that arrived between them is passed over; Postbox’s notices ride it, as any turn.
      // A reviewer’s re-reviews all read the block as it is now, so one turn takes every one, whatever came between (#1975).
      const same = [];
      for (const e of waiting.slice(waiting.indexOf(lead) + 1)) {
        if (sameBlockAnswer(lead, e)) same.push(e);
        else if (e.source !== 'notice' && lead.source !== 'rereview') break;
      }
      // A slash command is its whole prompt (adapters/guide.mjs, formatMessage), so notices wait for the next turn.
      const notes = lead.message?.slash ? [] : waiting.filter((e) => e.source === 'notice');
      const taken = [lead, ...same, ...notes];
      for (const e of taken) this.patch(e, { state: 'taken', takenBy: turnId });
      return taken.map((e) => asTaken(this.store, e, turnId));
    }
    // The lead first, whatever its size, so nothing that arrived before it uses the budget up; then the rest in order,
    // until one doesn’t fit. They’re taken, and given, in the order they arrived. Only the entries sized are given
    // their posts since, which reads their thread.
    const chosen = new Map([[lead, asTaken(this.store, lead, turnId)]]);
    let size = this.sizeOf(/** @type {Taken} */ (chosen.get(lead)));
    for (const e of waiting) {
      if (e === lead || !(e.source === 'notice' || (e.threadId === lead.threadId && !this.chainHeld(e)))) continue;
      // One for a turn of its own waits, with what came after it, so the order holds.
      if (alone(e)) break;
      const given = asTaken(this.store, e, turnId);
      const n = this.sizeOf(given);
      if (size + n > budget) break;
      chosen.set(e, given);
      size += n;
    }
    const taken = waiting.filter((e) => chosen.has(e));
    for (const e of taken) this.patch(e, { state: 'taken', takenBy: turnId });
    return taken.map((e) => /** @type {Taken} */ (chosen.get(e)));
  }

  /**
   * A turn ended, well or stopped: what it took was delivered, and the agent’s next turn starts if entries are left.
   * @param {{ sessionId: string, turnId: string }} turn
   */
  turnEnded({ sessionId, turnId }) {
    this.heldByFailure.delete(sessionId);
    for (const e of this.takenBy(sessionId, turnId)) this.patch(e, { state: 'delivered' });
    this.wake(sessionId);
  }

  /**
   * The agent was given these entries another way than a turn: update_block’s refusal carried an answer whole (#1810).
   * Each, waiting or taken by a turn that never started, is delivered, so no turn gives it again.
   * @param {Entry[]} entries
   */
  deliveredNow(entries) {
    for (const e of entries) this.patch(e, { state: 'delivered' });
  }

  /**
   * A turn failed. Lost after the harness accepted it, and not a resend, its entries go back to waiting as a resend,
   * and start the one resend on their own (#466); lost again, they fail. Any other failure delivered them: the agent was
   * given them, and the failed session waits for the person. Either way the person can Retry it, which reopens them,
   * so what they carry in memory stays until a turn delivers them for good, or their agent is removed.
   * @param {{ sessionId: string, turnId: string, lost: boolean }} turn
   */
  turnFailed({ sessionId, turnId, lost }) {
    for (const e of this.takenBy(sessionId, turnId)) {
      if (!lost) this.patch(e, { state: 'delivered' }, { keepCarry: true });
      else if (e.resend) this.patch(e, { state: 'failed' }, { keepCarry: true });
      else this.patch(e, { ...REOPENED, resend: true });
    }
    this.wake(sessionId);
  }

  /**
   * The person’s Retry of a failed turn: what it took waits again, as a resend, for the turn Turns starts from it
   * (#1429), marked with whom the failed reply already woke (`woken`).
   * @param {string} turnId @param {string[]} woken @returns {Entry[]} the entries reopened
   */
  retry(turnId, woken) {
    const reopened = [];
    for (const sessionId of this.sessionIds())
      for (const e of this.inbox(sessionId))
        if (e.takenBy === turnId) {
          const entry = { ...e, ...REOPENED, resend: true, woken };
          // Whole: it was delivered, so a page has dropped it, and a patch would reach nothing there.
          this.store.emit('entry.put', { sessionId, id: e.id, entry });
          reopened.push(entry);
        }
    return reopened;
  }

  /**
   * The person removed one waiting entry from the agent’s queue: it’s stopped, so no turn starts from it, and the
   * sender can see it. Returns it, or null when it isn’t waiting there any more.
   * @param {string} sessionId @param {string} entryId @returns {Entry|null}
   */
  cancel(sessionId, entryId) {
    const e = this.waiting(sessionId).find((x) => x.id === entryId);
    if (!e) return null;
    this.patch(e, { state: 'stopped' });
    return e;
  }

  /**
   * What the agent hasn’t been given yet: its waiting entries, and those taken by a turn that hasn’t started, as Send
   * now’s waits behind another. The turn reading has its own: the live one, or the one about to be.
   * @param {string} sessionId @param {string} [turnId] @returns {Entry[]}
   */
  ungiven(sessionId, turnId = this.running.turnOf(sessionId)?.id) {
    return this.inbox(sessionId).filter((e) => e.state === 'waiting' || (e.state === 'taken' && e.takenBy !== turnId));
  }

  /**
   * The person’s Send now on one waiting entry: a turn takes it ahead of the rest, with the notices waiting, which ride
   * whatever turn starts but a slash command’s (#2215). It first, then them; none when it isn’t waiting there any more.
   * @param {string} sessionId @param {string} entryId @param {string} turnId @returns {Taken[]}
   */
  takeOne(sessionId, entryId, turnId) {
    const waiting = this.waiting(sessionId);
    const e = waiting.find((x) => x.id === entryId);
    if (!e) return [];
    const taken = [e, ...(e.message?.slash ? [] : waiting.filter((x) => x.source === 'notice'))];
    for (const x of taken) this.patch(x, { state: 'taken', takenBy: turnId });
    return taken.map((x) => asTaken(this.store, x, turnId));
  }

  /**
   * The person stopped the agent: its waiting entries are stopped, so none starts a turn, and the sender can see it.
   * The person’s messages keep waiting, as their queued messages did across a Stop (#1040), and so does what they did on
   * a review (onReview) and Postbox’s notices, which start no turn (#2215), unless the agent was removed (`all`).
   * @param {string} sessionId @param {{ all?: boolean }} [opts] @returns {Entry[]} the entries stopped
   */
  stopped(sessionId, { all = false } = {}) {
    const stopped = this.waiting(sessionId).filter(
      (e) => all || !(e.source === 'person' || e.source === 'notice' || onReview(e, this.store.pending.item(e.threadId, e.itemId ?? ''))),
    );
    for (const e of stopped) this.patch(e, { state: 'stopped' });
    // A removed agent’s failed turn can’t be retried: what its entries kept for a Retry goes (turnFailed).
    if (all) for (const e of this.inbox(sessionId)) this.carried.delete(e.id);
    return stopped;
  }

  /**
   * Postbox started. An entry taken by a turn that has no record of ending reopens once, as a resend, and one a resend
   * took fails; one a host turn took stays with it while the turn waits to be attached. Then every agent that can
   * start a turn from its entries is woken. Runs after the host turns are restored, so Running knows which wait.
   */
  start() {
    for (const sessionId of this.sessionIds()) {
      if (this.running.awaitsAttach(sessionId)) continue;
      for (const e of this.inbox(sessionId)) if (e.state === 'taken') this.patch(e, e.resend ? { state: 'failed' } : { ...REOPENED, resend: true });
    }
    for (const sessionId of this.sessionIds()) this.wake(sessionId);
  }

  /**
   * A message written into a live process that the process never took (#1975, 2b; it ended before the message’s turn
   * began): what its turn took goes back to waiting, untaken and not a resend, since the agent never had it. Returns how
   * many went back. @param {string} sessionId @param {string} turnId @returns {number}
   */
  untake(sessionId, turnId) {
    const taken = this.takenBy(sessionId, turnId);
    for (const e of taken) this.patch(e, REOPENED);
    return taken.length;
  }

  /**
   * The backend confirmed it has the message a turn took (a Claude Code process replayed it): each entry the turn took is
   * marked once, and stays taken until the turn settles. `entries` narrows it to those a line written into the turn
   * later carried (#1975 slice 3). @param {string} sessionId @param {string} turnId @param {string[]} [entries]
   */
  accepted(sessionId, turnId, entries) {
    const at = Date.now();
    for (const e of this.takenBy(sessionId, turnId)) if (!e.acceptedAt && (!entries || entries.includes(e.id))) this.patch(e, { acceptedAt: at });
  }

  /** The agent’s entries a turn took. @param {string} sessionId @param {string} turnId */
  takenBy(sessionId, turnId) {
    return this.inbox(sessionId).filter((e) => e.state === 'taken' && e.takenBy === turnId);
  }

  /** What an entry carries in memory, if it still does (send’s `carry`). @param {string} entryId */
  carriedFor(entryId) {
    return this.carried.get(entryId);
  }

  /**
   * Writes fields of one entry. One that leaves waiting and taken for good, whichever way (delivered, failed, stopped),
   * lets go of what it carried in memory (send’s `carry`), unless a Retry can still reopen it (`keepCarry`).
   * @param {Entry} e @param {Partial<Entry>} patch @param {{ keepCarry?: boolean }} [opts]
   */
  patch(e, patch, { keepCarry = false } = {}) {
    if (!keepCarry && patch.state && patch.state !== 'waiting' && patch.state !== 'taken') this.carried.delete(e.id);
    this.store.emit('entry.patch', { sessionId: e.sessionId, id: e.id, patch });
  }
}
