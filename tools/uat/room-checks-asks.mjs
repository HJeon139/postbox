// The checks of what waits on the person (#508, designs/508/testing-strategy.md, “Triggers, checks and seeds to
// add”): a wake the limit held that went away unanswered and undelivered (#439), and a needs-you ring that disagrees
// with the asks open in the state. Each reads only what `main` records, and names the requirements it serves beside
// its issue. Part of tools/uat/room-checks.mjs’s CHECKS, kept apart for size.

import { ASKING } from '../../shared/catalog.mjs';
import { needsYouNow } from '../../shared/needs.mjs';
import { waitsOnPerson } from '../../shared/review-states.mjs';
import { clip } from '../../shared/text.mjs';
import { cardHistory, heldKey, holds, inputsOf, recorded, turnsOf } from './room-delivery.mjs';
import { placeOf } from './room-events.mjs';
import { notCheckableAll, unreadable } from './room-unverified.mjs';

// Closed: its agent was archived, removed or retired, and everyone held on it was told (#693).
const ANSWERED = new Set(['allowed', 'declined', 'closed']);
/**
 * How many events before a held patch a Stop’s marks can be: stop() (server/runtime.mjs) records the stopped turn’s
 * items and its session going to stopping, then what else the turn left, before dropHeld patches the card.
 */
const STOP_WINDOW = 60;

/**
 * Whether a wake held on a card went undelivered by design, not by a defect, so its sender was told and ask-dropped
 * has nothing to report. dropHeld (server/wake-cards.mjs) takes an agent’s held wakes off an open card when the person
 * stops it (#439), archives it or removes it (#228); sendHeld reports a retired card’s wake to a target archived
 * meanwhile as not sent. The events keep no reason on the patch, and no notice, so the reason is read from around it:
 * the target’s empty stopped item or its session going to stopping within STOP_WINDOW events before the patch; its
 * session archived in the state; or no session of its handle in the state, or a “left” line after the patch.
 * @param {any} f  @param {{ to: string }} w  @param {number|null} at  the held patch’s place across the run’s epochs
 * (placeOf), when one took it off
 */
function byDesign(f, w, at) {
  const sessions = Object.values(f.state?.sessions ?? {}).filter((se) => se?.handle === w.to);
  if (!sessions.length || sessions.every((se) => se.archived)) return true;
  const ids = new Set(sessions.map((se) => se.id));
  return (f.events ?? []).some(
    (e) =>
      (at !== null &&
        placeOf(e) <= at &&
        placeOf(e) >= at - STOP_WINDOW &&
        ((e.type === 'session' && e.data?.state === 'stopping' && ids.has(e.data.id)) ||
          (e.type === 'item.add' && e.data?.item?.kind === 'agent' && e.data.item.status === 'stopped' && e.data.item.handle === w.to))) ||
      (at !== null && placeOf(e) > at && e.type === 'item.add' && e.data?.item?.kind === 'system' && e.data.item.variant === 'left' && e.data.item.to === w.to),
  );
}

/**
 * Since when a moved wake could reach its target: when it was first held, on the first card it was on.
 * @param {ReturnType<typeof cardHistory>} cards  @param {any} h
 */
function firstHeld(cards, h) {
  let w = h;
  for (let i = 0; i < cards.size && w.movedFrom; i++) {
    const c = cards.get(w.movedFrom);
    const k = heldKey(w.w);
    const before = c && (heldKey(c.own.w) === k && c.own.movedTo ? c.own : c.held.get(k));
    if (!before) break;
    w = before;
  }
  return w.w.at ?? 0;
}

/**
 * ask-dropped: a held wake, or a card, that left the state with no answer from the person and never reached its
 * target. The turn it went on in, the target’s first after its card settled, may have no line in the transcript
 * (stopped before Claude Code wrote its prompt): then the check says it couldn’t check it there. A wake a retired
 * card sent on to the next card is that card’s to settle (cardHistory’s movedTo): it counts as dropped only when the
 * last card it was on ends without delivering it. One taken off, or not sent on, because its target was stopped,
 * archived or removed went by design, and its sender was told (byDesign): not dropped.
 */
function droppedAsks(f) {
  const live = new Set((f.threads ?? []).flatMap((t) => (f.state?.items?.[t] ?? []).map((it) => it.id)));
  const unread = new Map();
  const reached = (w, since, settled) => {
    const got = inputsOf(f, w.to);
    // No transcript of the target: whether it got the wake can’t be read, so the wake isn’t called dropped, and the
    // check says it didn’t check it.
    if (!got) {
      unreadable(unread, w.to);
      return true;
    }
    if (got.some((x) => x.at >= since && holds(x, { itemId: w.itemId ?? null, text: w.text ?? '' }))) return true;
    const due = turnsOf(f, w.to).find((t) => t.started >= (settled ?? since) - 1000);
    // The turn due to carry it is still running: it may yet, so it isn’t judged until it ends.
    if (due?.running) return true;
    if (!due || recorded(got, due)) return false;
    unreadable(unread, w.to, due);
    return true;
  };
  const out = [];
  const cards = cardHistory(f.events);
  for (const [id, c] of cards) {
    const answered = c.statuses.some((s) => ANSWERED.has(s));
    const own = { to: c.card.to, itemId: c.card.itemId, text: c.card.text ?? c.card.reason, at: c.card.at };
    if (!answered && !live.has(id) && !c.own.movedTo && !reached(own, own.at ?? 0, c.settled))
      out.push({
        key: `ask-dropped:${id}`,
        title: `@${c.card.from}’s request to wake @${c.card.to} left the room unanswered`,
        evidence: `Card ${id} (“${clip(own.text, 100)}”) went from the state without the person answering it, and @${c.card.to} never got its message.`,
      });
    for (const [k, h] of c.held) {
      // Taken over by the next card: that one settles it.
      if (h.movedTo) continue;
      const retired = !answered && c.statuses.includes('retired');
      // Settled with its card: Allow or Don’t allow is the person’s answer; retiring sends it on, so it must arrive.
      const cardGone = !answered && !live.has(id);
      if (!(h.removedOpen || cardGone || retired)) continue;
      if ((h.removedOpen || retired) && byDesign(f, h.w, h.removedOpen ? h.removedAt : null)) continue;
      if (reached(h.w, firstHeld(cards, h), retired ? c.settled : null)) continue;
      const via = h.movedFrom ? `, moved from ${h.movedFrom}` : '';
      out.push({
        key: `ask-dropped:${id}:${k}`,
        title: `@${h.w.from}’s wake of @${h.w.to}, held on a card, went without an answer and never arrived`,
        evidence: `Held on ${id}${via} (“${clip(h.w.text, 100)}”), it ${h.removedOpen ? 'was taken off the card while it still waited' : retired ? 'went on when the card was retired' : 'went with its card'}, and @${h.w.to} never got it.`,
      });
    }
  }
  return [...notCheckableAll(f, 'ask-dropped', unread), ...out];
}

/**
 * needs-mismatch: a ring that disagrees with the open asks. An agent with an open card or an unanswered block that
 * doesn’t need you (a block once the turn that showed it has ended), or one that needs you for an ask already settled.
 */
function needsMismatches(f) {
  const out = [];
  const sessions = f.state?.sessions ?? {};
  const byId = new Map();
  for (const t of f.threads ?? [])
    for (const it of f.state?.items?.[t] ?? []) {
      byId.set(it.id, it);
      const sid = it.kind === 'hop' ? it.fromSessionId : it.kind === 'block' ? it.sessionId : null;
      const se = sid ? sessions[sid] : null;
      if (!se || se.archived) continue;
      const open = it.kind === 'hop' ? it.status === 'open' : blockWaits(it);
      if (open && !needsYouNow(se) && !shownByRunningTurn(it, se))
        out.push({
          key: `needs-mismatch:${it.id}`,
          title: `@${se.handle} has an open ask, and its ring doesn’t say it needs you`,
          evidence: `${it.kind === 'hop' ? `Its request to wake @${it.to}` : `Its ${it.block.type} “${clip(it.block.title ?? it.block.prompt ?? '', 80)}”`} (${it.id}) is open, and @${se.handle} needs ${se.needs ? `you for ${se.needs.kind}, not this` : 'nothing'}.`,
        });
    }
  for (const se of Object.values(sessions)) {
    if (se.archived || !needsYouNow(se) || !se.needs.itemId) continue;
    const it = byId.get(se.needs.itemId);
    if (settledAsk(it))
      out.push({
        key: `needs-mismatch:${se.id}:${it.id}`,
        title: `@${se.handle}’s ring says it needs you for an ask that’s settled`,
        evidence: `@${se.handle} needs you for ${se.needs.kind} ${it.id}, which is ${it.kind === 'block' ? 'answered or withdrawn' : it.status}.`,
      });
  }
  return out;
}

/**
 * Whether a block was shown by its agent’s turn that’s still running: a turn clears `finishedAt` as it starts and sets
 * it as it ends. That turn’s own end decides whether its block needs you (server/card-needs.mjs, turnsOf), so a run
 * that reads the room mid-turn, as it does when it hands a block to the tester while the agent works (#289), finds no
 * need yet on any backend. Not an AskUserQuestion’s block shown here (#521): its call waits on the person, so it needs
 * you mid-turn. One on a host may be let go mid-turn by the host’s own limit (#1059), so it’s judged at the turn’s end.
 * @param {any} it  @param {any} se
 */
const shownByRunningTurn = (it, se) =>
  it.kind === 'block' && (!it.question || Boolean(it.remote)) && Boolean(it.turnId) && it.turnId === se.lastTurnId && !se.finishedAt;

/** Whether a block that asks waits on the person: a review on its turns, any other until it’s answered or closed. @param {any} it */
const blockWaits = (it) => waitsOnPerson({ ...it, valid: it.valid !== false }) && !it.closed;

/**
 * Whether the ask a ring points at is settled: a wake card or a permission card that’s no longer open (one that
 * expired can’t be answered, #721), or a block that asks and no longer waits on the person.
 * @param {any} it
 */
function settledAsk(it) {
  if (it?.kind === 'hop' || it?.kind === 'permission') return it.status !== 'open';
  if (it?.kind === 'block' && ASKING.has(it.block?.type)) return !blockWaits(it);
  return false;
}

export const ASK_CHECKS = [
  { id: 'ask-dropped', inputs: ['state', 'threads', 'events', 'transcripts'], issue: 439, requirements: ['AT-1'], run: droppedAsks },
  { id: 'needs-mismatch', inputs: ['state', 'threads'], issue: 508, requirements: ['AT-4'], run: needsMismatches },
];
