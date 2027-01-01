// Permission prompts of a remote turn (#120; designs/architecture/remote-hosts.md, “Permission prompts while nobody is
// connected”): the daemon’s `prompt` shows the laptop’s card (requestPermission), and the answer goes back as `answer`.
// Each prompt is an identity, (turn, id), and the daemon’s `entry` tells a resend from another prompt (#353): a resend
// gets its card’s answer. A prompt that ends unanswered (expired, canceled, or ended on the host) closes its open card
// with that status, and a card already answered keeps its answer; a question’s blocks stay asking, each marked
// remote.ended (endCard).

import { NOT_YOUR_PROMPT } from '../../shared/mcp-tools.mjs';
import { HOST_LIMIT } from '../../shared/question-words.mjs';
import { message as protocolMessage, REMOTE_LIMITS } from '../../shared/remote-protocol.mjs';
import { cutText } from '../../shared/text-parts.mjs';
import { describePermission } from '../adapters/claude-stream.mjs';
import { offerNeed } from '../card-needs.mjs';
import { closeCard, tellExpired } from '../permission-expiry.mjs';
import { asksByPrompt } from '../permission-prompt.mjs';
import { claimPrompt } from '../prompt-claim.mjs';
import { claimAhead } from '../turn-work.mjs';
import { linkOf } from './turns-need.mjs';
import { cardOf, isOpen, isQuestion, openCards, permissionCards, questionParts } from './turns-prompt-cards.mjs';
import { replayCeiling, replayed } from './turns-replay.mjs';
import { ENDED_TEXT, key, ON_HOST, remoteOf, send, sessionOfTurn, unowned, updateRemote } from './turns-shared.mjs';

/** @typedef {import('./turns.mjs').RemoteTurns} RemoteTurns */
/** @typedef {import('./turns-shared.mjs').Live} Live */

/**
 * A permission prompt waiting in the shim: the laptop’s card (requestPermission), answered with `answer`. A repeat
 * of one already answered gets the same answer again; one already showing waits on its card.
 * @param {RemoteTurns} rts @param {string} hostId @param {{ id: string, turn: string, entry?: string, request: Record<string, any> }} m
 */
export function onPrompt(rts, hostId, m) {
  const k = key(m.turn, m.id);
  if (rts.endedPrompts.has(k)) return;
  const link = linkOf(rts, hostId);
  // The card is this prompt’s only if the daemon’s entry says so: the same shim id under another entry is another
  // prompt, which claims as any does (#353), and never gets the card’s answer.
  const shown = cardOf(rts, m.turn, m.id);
  const card = shown && sameEntry(shown.it, m) ? shown : null;
  if (card && !isOpen(card.it)) {
    if (card.it.remote?.answer) send(link, 'answer', { turn: m.turn, prompt: m.id, result: card.it.remote.answer });
    return;
  }
  const live = rts.byTurn.get(m.turn);
  if (!live || live.rt.closed) {
    // One of a turn Postbox doesn’t know isn’t denied: it may wait for another Postbox to take the host back (#612).
    if (!card && !unowned(rts, sessionOfTurn(rts, m.turn), m.turn))
      send(link, 'answer', { turn: m.turn, prompt: m.id, result: { behavior: 'deny', message: 'The turn has ended.' } });
    return;
  }
  // As on the laptop (server/mcp.mjs), a backend that asks another way gets no card. Its shim, started with
  // --no-prompt, refuses the call itself; this is for one that wasn’t.
  if (!card && !asksByPrompt(rts.rt, live.sessionId))
    return void send(link, 'answer', { turn: m.turn, prompt: m.id, result: { behavior: 'deny', message: NOT_YOUR_PROMPT.content[0].text } });
  // Shown already: after a restart nothing waits on it here yet, so its answer is waited for again. A question carries
  // on from the blocks it showed (#1059).
  if (card) {
    if (waiting(rts, card)) return;
    if (isQuestion(card.it)) askAgain(rts, live, m);
    else waitOn(rts, live, card, m);
    return;
  }
  // As on the laptop, only a prompt for a call the turn’s stream showed counts, once (#353). The daemon’s repeat of one
  // still waiting for its call is that prompt, not a second: the first answers. While the stream is still being read
  // up to where the host has it (a replay after a restart), the wait for the call’s line starts once it has, or the
  // prompt is refused at its ceiling, from when it first came.
  const by = byOf(m.turn, m.entry);
  const ready = replayed(live);
  const ceiling = ready ? replayCeiling(live, by) : null;
  void claimPrompt(rts.rt, live.sessionId, m.request, { by, ready, readyEnd: ceiling?.at ?? null }).then((claim) => {
    ceiling?.release();
    // The wait can outlast the prompt: the daemon ended it meanwhile (its permissionWaitMax, or the harness gave up),
    // so nobody takes its answer and it gets no card. A turn that ended meanwhile is the claim’s own refusal (ended):
    // Stop and a turn’s end close it, drop it from rt.turns and forget its host turns in one step, which the claim
    // reads after its wait.
    if (rts.endedPrompts.has(k)) return;
    if (claim.ok) cardFor(rts, hostId, live, m, claim);
    else if (claim.why !== 'repeat') answered(rts, hostId, m, { allow: false, message: claim.message }, {});
  });
}

/**
 * The card for a host prompt that claimed its call, drawn from the call as the stream showed it.
 * @param {RemoteTurns} rts @param {string} hostId @param {Live} live @param {{ id: string, turn: string, entry?: string, request: Record<string, any> }} m
 * @param {{ tool: string, input: any, agentId?: string | null }} call
 */
function cardFor(rts, hostId, live, m, { tool, input, agentId }) {
  // Only the call’s id is the prompt’s, as on the laptop (server/permission-prompt.mjs): who asks is the stream’s, and
  // its permission_suggestions never reach the card, which a copy that claimed first could otherwise fill.
  const { tool_use_id } = m.request ?? {};
  const { summary, detail } = describePermission(String(tool ?? 'a tool'), input);
  const asked = ask(rts, live.rt, {
    tool: String(tool ?? ''),
    summary,
    detail,
    toolUseId: tool_use_id ?? null,
    input,
    agentId: agentId ?? null,
    // null: a prompt that came without the daemon’s entry, which no other prompt is.
    hostPrompt: { hostId, turn: m.turn, id: m.id, entry: typeof m.entry === 'string' ? m.entry : null },
  });
  asked.then((answer) => answered(rts, hostId, m, answer, input));
}

/**
 * Which prompt a host prompt is, for its claim: the daemon’s own entry for its record, the same in every resend
 * (server/remote/host/broker-prompts.mjs), never the shim’s id or anything in the request, which a shim chooses. One
 * without an entry is a prompt of its own each time it comes.
 * @param {string} turn @param {unknown} entry
 */
const byOf = (turn, entry) => (typeof entry === 'string' ? key(turn, entry) : Symbol('prompt'));

/**
 * Whether a card answers this prompt: the daemon’s same entry, or a card from before entries (no `entry` at all), which
 * a resend of its prompt still finds. A card whose prompt came without one (null) is no other prompt’s.
 * @param {any} it @param {any} m
 */
const sameEntry = (it, m) => it.remote?.entry === undefined || (typeof m.entry === 'string' && it.remote.entry === m.entry);

/**
 * After a restart, each card shown for the host turn before it holds its call (#353): the call counts as claimed by the
 * card’s prompt once the replayed stream shows it, so a copy of the prompt under another id gets no second card. That
 * holds for a card already answered too, whose call may still be running.
 * @param {RemoteTurns} rts @param {Live} live @param {string} turn
 */
export function claimShown(rts, live, turn) {
  for (const { it } of permissionCards(rts, turn))
    if (typeof it.toolUseId === 'string' && it.toolUseId) claimAhead(live.rt, it.toolUseId, byOf(turn, it.remote?.entry));
}

/** A card shown before a restart, waited on again. @param {RemoteTurns} rts @param {Live} live @param {{ threadId: string, it: any }} card @param {any} m */
function waitOn(rts, live, card, m) {
  const rt = rts.rt;
  const se = remoteOf(rts, live.sessionId);
  const p = new Promise((resolve) => rt.permissionWaits.set(card.it.id, { resolve, threadId: card.threadId, sessionId: live.sessionId }));
  offerNeed(
    rt,
    se,
    { kind: 'permission', itemId: card.it.id, text: `@${se.handle} asks to ${card.it.summary}`, ...rt.sessions.awayFrom(se, card.threadId) },
    'needs',
  );
  setWaiting(rts, live, true);
  void p.then((answer) => {
    setWaiting(rts, live, false);
    answered(rts, live.hostId, m, /** @type {any} */ (answer), card.it.input ?? m.request?.input ?? {});
  });
}

/** Whether anything here waits on a prompt’s card, or on any of a question’s blocks. @param {RemoteTurns} rts @param {{ it: any }} card */
const waiting = (rts, card) =>
  isQuestion(card.it)
    ? questionParts(rts, card.it.remote.turn, card.it.remote.prompt).some((p) => rts.rt.permissionWaits.has(p.it.id))
    : rts.rt.permissionWaits.has(card.it.id);

/**
 * A question shown before a restart, asked on from its blocks (#1059): an answered one counts, an open one is waited on,
 * and those never shown are shown now. @param {RemoteTurns} rts @param {Live} live @param {any} m
 */
function askAgain(rts, live, m) {
  const input = m.request?.input;
  const hostPrompt = { hostId: live.hostId, turn: m.turn, id: m.id, entry: typeof m.entry === 'string' ? m.entry : null };
  const shown = questionParts(rts, m.turn, m.id);
  setWaiting(rts, live, true);
  const tool = String(m.request?.tool_name ?? '');
  const asked = rts.rt.requestPermission(live.sessionId, { tool, input, toolUseId: m.request?.tool_use_id ?? null, hostPrompt, shown });
  void asked.then((/** @type {any} */ answer) => {
    setWaiting(rts, live, false);
    answered(rts, live.hostId, m, answer, input ?? {});
  });
}

/**
 * The person answered (or the turn ended first): the answer goes to the host, and onto the card for repeats,
 * unless the host ended the prompt meanwhile.
 * @param {RemoteTurns} rts @param {string} hostId @param {{ id: string, turn: string }} m @param {any} answer @param {any} input
 */
function answered(rts, hostId, m, answer, input) {
  if (rts.endedPrompts.has(key(m.turn, m.id))) return;
  let result = answer?.allow
    ? {
        behavior: 'allow',
        updatedInput: answer.updatedInput ?? input,
        ...(answer.updatedPermissions ? { updatedPermissions: answer.updatedPermissions } : {}),
      }
    : { behavior: 'deny', message: cutText(String(answer?.message || 'The person didn’t allow this.'), REMOTE_LIMITS.messageChars) };
  try {
    protocolMessage('postbox-to-daemon', 'answer', { turn: m.turn, prompt: m.id, result });
  } catch {
    result = { behavior: 'deny', message: 'Postbox couldn’t send this answer to the host, so it didn’t allow it.' };
  }
  for (const c of answerHolders(rts, m)) rts.rt.threads.patchItem(c.threadId, c.it.id, { remote: { ...c.it.remote, answer: result } });
  send(linkOf(rts, hostId), 'answer', { turn: m.turn, prompt: m.id, result });
}

/**
 * Where a prompt’s answer is kept for repeats: its card, or each of a question’s blocks, so none of them reads as still
 * waiting. @param {RemoteTurns} rts @param {{ id: string, turn: string }} m
 */
function answerHolders(rts, m) {
  const card = cardOf(rts, m.turn, m.id);
  if (!card) return [];
  return isQuestion(card.it) ? questionParts(rts, m.turn, m.id) : [card];
}

/**
 * A card for a remote turn: requestPermission, with the card marked as the host prompt it answers, and the turn
 * shown as waiting while it’s open. hostPrompt: { hostId, turn, id }, or a string ID the adapter knows it by (a
 * Codex request’s, codex:<id>), in the turn’s current host turn.
 * @param {RemoteTurns} rts @param {any} turn @param {any} req
 */
export function ask(rts, turn, req) {
  const live = /** @type {Live | undefined} */ (turn.remote);
  if (!live) return rts.rt.requestPermission(turn.sessionId, req);
  const hp = req.hostPrompt;
  const hostPrompt = typeof hp === 'string' ? (live.current ? { hostId: live.hostId, turn: live.current, id: hp } : null) : (hp ?? null);
  setWaiting(rts, live, true);
  const p = rts.rt.requestPermission(turn.sessionId, { ...req, hostPrompt });
  return p.then((/** @type {any} */ a) => {
    setWaiting(rts, live, false);
    return a;
  });
}

/** @param {RemoteTurns} rts @param {Live} live @param {boolean} on */
function setWaiting(rts, live, on) {
  const se = remoteOf(rts, live.sessionId); // as written: allocate’s remoteTurn may still be held behind a commit (#623)
  if (!se?.remoteTurn || live.rt.closed || !ON_HOST.has(se.remoteTurn.state)) return;
  const open = [...rts.rt.permissionWaits.values()].some((w) => w.sessionId === live.sessionId);
  const state = on || open ? 'waiting' : 'running';
  if (se.remoteTurn.state !== state) updateRemote(rts, se.id, { state });
}

/**
 * Nobody can answer a prompt any more: its card is marked expired (the host’s permissionWaitMax) or canceled (the
 * harness gave up on the call). A card the person already answered keeps its answer.
 * @param {RemoteTurns} rts @param {{ id: string, turn: string, at: number, reason?: 'expired' | 'canceled' }} m
 */
export function onPromptExpired(rts, m) {
  const card = cardOf(rts, m.turn, m.id);
  if (card && !isOpen(card.it)) return;
  rts.endedPrompts.add(key(m.turn, m.id));
  if (!card) return;
  const canceled = m.reason === 'canceled';
  // noAnswer: the host’s permissionWaitMax ran out, which the card says, unlike an expiry when the turn ended.
  endCard(
    rts,
    card,
    canceled ? 'canceled' : 'expired',
    canceled ? 'The agent stopped waiting for this answer.' : 'Nobody answered in time, so the host didn’t allow it.',
    m.at,
    canceled ? {} : { noAnswer: true },
  );
}

/** @param {RemoteTurns} rts @param {any} m */
export function onError(rts, m) {
  // An allow that reached the host after it stopped waiting: the host denied the call, so the card, which read
  // Allowed, says it expired, and why.
  if (m.re === 'answer' && m.code === 'no-prompt' && typeof m.turn === 'string' && typeof m.id === 'string') {
    const card = cardOf(rts, m.turn, m.id);
    if (card && String(card.it.status).startsWith('allowed')) {
      rts.rt.threads.patchItem(card.threadId, card.it.id, { status: 'expired', lateAnswer: true, endedAt: rts.now() });
      // The call never ran, so the agent hears it expired, as from every other path (#721).
      tellExpired(rts.rt, card.threadId, card.it.id);
    }
    return;
  }
  // The daemon couldn’t write down that a prompt of this turn ended: it can’t be answered any more. The error names
  // the prompt (its id), so exactly that card is marked ended; one from a daemon that doesn’t name it marks a lone
  // open card only, since nothing says which when more than one is open. A card already answered keeps its answer.
  if (m.re === 'prompt-expired' && typeof m.turn === 'string') {
    if (typeof m.id === 'string') {
      const card = cardOf(rts, m.turn, m.id);
      if (card && !isOpen(card.it)) return;
      rts.endedPrompts.add(key(m.turn, m.id));
      if (card) endCard(rts, card, 'ended', ENDED_TEXT, rts.now());
      return;
    }
    const open = openCards(rts, m.turn);
    if (open.length === 1) {
      const card = open[0];
      rts.endedPrompts.add(key(m.turn, card.it.remote.prompt));
      endCard(rts, card, 'ended', ENDED_TEXT, rts.now());
    } else if (open.length > 1) console.error(`Postbox’s daemon couldn’t record a prompt’s end in turn ${m.turn}: ${m.message}`);
  }
  // no-prompt (an answer that came too late) and no-tool (a reply to one already settled) change nothing: the
  // prompt-expired or the turn’s end that follows says the rest.
}

/**
 * @param {RemoteTurns} rts @param {{ threadId: string, it: any }} card @param {string} status @param {string} message @param {number} at
 * @param {Record<string, unknown>} [extra]  more for the card, such as noAnswer
 */
export function endCard(rts, card, status, message, at, extra = {}) {
  const rt = rts.rt;
  // A question’s blocks stay asking: its call hears why it ended, and a later answer reaches the agent as an event.
  // The end goes on each block, so the host prompt no longer counts as open (isOpen).
  if (isQuestion(card.it)) {
    // The host’s own limit (noAnswer) says so, so the question hands over what it took (ask-question.mjs, handOver).
    const why = extra.noAnswer ? HOST_LIMIT : status;
    for (const p of questionParts(rts, card.it.remote.turn, card.it.remote.prompt)) {
      rt.settlePermission(p.it.id, why, message);
      rt.threads.patchItem(p.threadId, p.it.id, { remote: { ...p.it.remote, ended: at } });
    }
    return;
  }
  if (rt.permissionWaits.has(card.it.id)) rt.settlePermission(card.it.id, status, message, {}, { endedAt: at, ...extra });
  else {
    // A card kept open across a restart has no wait to settle: it closes here, and an expiry tells the agent (#721).
    closeCard(rt, card.threadId, card.it.id, card.it.sessionId, { status, answeredAt: rts.now(), endedAt: at, ...extra });
  }
}

/**
 * Postbox no longer follows these host turns (they ended, were stopped, or weren’t attached again after a restart):
 * each open card with no wait here can’t be answered any more, so it ends, expired, and its agent hears so (#721). A
 * card with a wait is answered through its wait (#800, #965).
 * @param {RemoteTurns} rts @param {Iterable<string>} hostTurns
 */
export function endOrphanCards(rts, hostTurns) {
  for (const t of hostTurns) {
    for (const card of openCards(rts, t)) {
      if (waiting(rts, card)) continue;
      endCard(rts, card, 'expired', '', rts.now());
    }
  }
}
