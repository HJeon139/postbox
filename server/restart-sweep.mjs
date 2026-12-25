// What a restart does with the turns that were running when the server stopped (server/index.mjs).

import { replacedReply } from '../shared/marked-items.mjs';
import { waitsOnPerson } from '../shared/review-states.mjs';
import { liveDetail } from '../shared/step-fold.mjs';
import { fixEnded } from './apps.mjs';
import { challengerWins, nextNeed, RANK, releaseNeed, stateFor } from './card-needs.mjs';
import { shutdownStopped } from './entry-resend.mjs';
import { endLiveProcess } from './live-stop.mjs';
import { wakeAfterCrash } from './live-wakes.mjs';
import { forgetAsk } from './person-mentions.mjs';
import { pendingDropped } from './review-picture-asks.mjs';
import { heldOfCutOff } from './turn-held.mjs';
import { foldSteps } from './turn-steps.mjs';

/**
 * Whether the need's card still waits for you after the restart. A failed turn waits for Retry. A permission waits only
 * when its host keeps the prompt: the laptop's own expire right after this sweep (permission-cards.mjs
 * expireStalePermissions). @param {any} rt @param {any} se @param {any} need
 */
function stillWaits(rt, se, need) {
  // A kind Postbox no longer raises (a refused call, since intent.md's principle 8 was applied to it) waits for nothing.
  if (!Object.hasOwn(RANK, need.kind)) return false;
  const card = cardOf(rt, se, need);
  if (!card) return false;
  // A failed reply the person dismissed (#883) waits for nothing, as needOf says.
  if (need.kind === 'failed') return card.status === 'failed' && !card.dismissed;
  if (need.kind === 'permission') return card.status === 'open' && rt.remote.keepsCard(card);
  if (need.kind === 'block' || need.kind === 'review') return waitsOnPerson(card);
  if (need.kind === 'mention') return Boolean(card.asks) && !card.asksSeen;
  return card.status === 'open';
}

/**
 * Turns that were running when the server stopped can't resume: mark them so nothing looks stuck. The agent keeps the
 * need it had while its card still waits, as main does, unless a card that ranks ahead now waits: the interrupted turn's
 * own asks (it recorded itself as the last turn at its start), or the block it kept if it didn't move on.
 * @param {any} rt
 */
export function settleInterrupted(rt) {
  // First, while each session still says whether it waited on a process that outlived its turn (#1975, live-wakes.mjs):
  // settling its state below ends that wait.
  wakeAfterCrash(rt);
  dropReplacedAsks(rt);
  // No process outlives a restart: a change it waited for applies now (shared/agent-facts.mjs).
  for (const se of Object.values(rt.store.pending.sessions())) endLiveProcess(rt, se.id);
  for (const se of Object.values(rt.s.sessions)) {
    // A turn was running: its state says so, or a permission it was blocked on is the need, which only a running turn has.
    if (!RUNNING.includes(se.state) && se.needs?.kind !== 'permission') continue;
    // Its turn ended with the restart, so a progress step it left running reads as stalled (#1715).
    rt.sessions.update(se.id, { ...settledNeed(rt, se), subagents: [], currentStep: 'Interrupted by a restart', stopAsk: null, finishedAt: Date.now() });
  }
  settleDeadNeeds(rt);
  // The review pictures a cut-off turn carried may never have reached its agent: they go again (#2581).
  pendingDropped(rt);
  dropUnlabeled(rt);
  foldCutOff(rt);
  settleFixing(rt);
}

/**
 * An app left fixing with no app-check turn still to come shows with its note, or crashed, as the end of its turn
 * would have (#1664): the turn was stopped before Postbox let go of it then, or its entry is gone. One whose entry
 * waits, or was taken by a turn the restart cut off, stays fixing: the inbox gives it again (Delivery’s start), unless
 * it was a resend a loss cut off, which fails instead. One a clean shutdown stopped isn’t lost (#2644). @param {any} rt
 */
function settleFixing(rt) {
  for (const app of Object.values(rt.store.pending.apps())) {
    if (app.check?.status !== 'fixing') continue;
    const comes = rt.delivery
      .inbox(app.sessionId)
      .some(
        (e) =>
          e.message?.kind === 'app-check' &&
          e.message.appId === app.id &&
          (e.state === 'waiting' || (e.state === 'taken' && (!e.resend || shutdownStopped(e)))),
      );
    if (!comes) rt.store.emit('app', { ...app, check: { ...app.check, status: fixEnded(app) } });
  }
}

/**
 * A stored step with no label is only the fields of a patch that reached the store before its step did, which a crash
 * left that way (#2091). It has nothing to show, and the page couldn’t draw the reply that held one, so each such reply
 * keeps its real steps and loses that one. Whatever its turn: one that goes on on its host stores each step again, whole.
 * @param {any} rt
 */
function dropUnlabeled(rt) {
  const labeled = (/** @type {any} */ s) => typeof s.label === 'string';
  for (const [threadId, list] of Object.entries(rt.s.items))
    for (const it of list) {
      if (it.kind !== 'agent' || !it.activity?.steps || it.activity.steps.every(labeled)) continue;
      rt.threads.patchItem(threadId, it.id, { activity: { ...it.activity, steps: it.activity.steps.filter(labeled) } });
    }
}

/**
 * A turn a restart cut off never ended, so its steps never folded to what its record keeps: they fold now
 * (turn-steps.mjs). A turn that goes on on its host (#120) keeps its live detail until it ends there.
 * @param {any} rt
 */
function foldCutOff(rt) {
  const onHost = new Set(
    Object.values(rt.s.sessions)
      .filter((se) => se.remoteTurn && se.remoteTurn.state !== 'done' && se.remoteTurn.state !== 'lost')
      .map((se) => se.remoteTurn.rtTurn),
  );
  for (const [threadId, list] of Object.entries(rt.s.items))
    for (const it of list) if (it.kind === 'agent' && it.activity?.steps?.some(liveDetail) && !onHost.has(it.turnId)) foldSteps(rt, threadId, it.id);
}

/**
 * A reply still streaming when the server stopped never ended: it reads as stopped, and one with no words of its own
 * says what its turn held (turn-held.mjs). Moved from server/index.mjs. @param {any} rt
 */
export function stopStreaming(rt) {
  for (const [threadId, list] of Object.entries(rt.store.state.items))
    for (const it of list) if (it.status === 'streaming') rt.threads.patchItem(threadId, it.id, { status: 'stopped', ...heldOfCutOff(rt, it) });
}

const RUNNING = ['think', 'gen', 'tool', 'stopping'];

/**
 * A replaced reply asks no one. A Postbox from before #2294 left its mark of asking the person, which made it the need
 * again whenever nothing else was. First, so whatever settles a need below passes it by. @param {any} rt
 */
function dropReplacedAsks(rt) {
  for (const [threadId, list] of Object.entries(rt.s.items))
    for (const it of list) {
      if (!replacedReply(it) || !it.asks) continue;
      rt.threads.patchItem(threadId, it.id, { asks: null });
      forgetAsk(rt, it.sessionId, it.id);
    }
}

/**
 * A need saved with nothing to act on goes to whatever else waits, as when a card is answered, so a ring doesn’t pulse
 * for nothing: one of a kind Postbox no longer raises (a refused call, intent.md’s principle 8), one whose item is gone
 * or was replaced by its replay, as a Postbox from before #2294 left it, or a block that no longer waits on the person,
 * as a review whose request for changes was answered in place did before #2573. @param {any} rt
 */
function settleDeadNeeds(rt) {
  for (const id of Object.keys(rt.s.sessions)) {
    const se = rt.store.pending.session(id);
    if (!se?.needs) continue;
    const card = cardOf(rt, se, se.needs);
    const asks = se.needs.kind === 'block' || se.needs.kind === 'review';
    if (!card || replacedReply(card) || !Object.hasOwn(RANK, se.needs.kind) || (asks && !waitsOnPerson(card))) releaseNeed(rt, se, se.needs.itemId);
  }
}

/**
 * The need and state of an agent whose turn was cut off, by a restart or by a Retry that finds it mid-turn with no
 * turn running (store-outage.mjs settleOrphanTurns): the one rule both go through. It keeps the need while its card
 * still waits, unless a card that ranks ahead now waits; on a tie the newer card, as nextNeed and the turn's end choose.
 * @param {any} rt @param {any} se @returns {{ needs: any, state: string }}
 */
export function settledNeed(rt, se) {
  const needs = keptOrNext(rt, se, nextNeed(rt, se, { keep: se.keptId ?? null }));
  return { needs, state: stateFor(needs) };
}

/** The card a need names, read from pending, as nextNeed reads. @param {any} rt @param {any} se @param {any} need */
function cardOf(rt, se, need) {
  return rt.store.pending.item(need.threadId ?? se.threadId, need.itemId) ?? null;
}

/**
 * The agent’s current need, if its card still waits, or `next`, whichever comes first by `challengerWins`, as nextNeed
 * chooses: `next` is the challenger, so it wins a tie. The restart sweep and a Retry’s reset go through it
 * (settledNeed), so a need nextNeed doesn't count, such as a block from an older turn, isn't dropped while its card
 * waits. @param {any} rt @param {any} se @param {any} next @returns {any}
 */
function keptOrNext(rt, se, next) {
  const cur = se.needs && stillWaits(rt, se, se.needs) ? se.needs : null;
  if (!cur || cur.itemId === next?.itemId) return next ?? cur;
  if (!next) return cur;
  const challenger = { kind: next.kind, at: cardOf(rt, se, next)?.at ?? 0 };
  const incumbent = { kind: cur.kind, at: cardOf(rt, se, cur)?.at ?? 0 };
  if (challengerWins(challenger, incumbent)) return next;
  return cur;
}
