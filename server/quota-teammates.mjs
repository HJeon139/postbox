// What an agent’s teammates hear when its quota runs out with work under way, and when it’s back (#2653): a state on its
// row isn’t a hand-off (designs/architecture/adapters.md, “Quota out: the teammates hear it”). An agent a refusal marks
// out gets one line in its room, with teammates who can work to read it. Nothing waits on the person, who can’t add quota.

import { quotaOut } from '../shared/agent-state.mjs';
import { cutText } from '../shared/text-parts.mjs';
import { children } from './child-grants.mjs';
import { mentionedIn } from './room-mentions.mjs';

/** The most messages the line quotes, and how much of each. */
const QUOTED_MAX = 3;
const QUOTED_CHARS = 200;
/** How far back the conversation is read for the messages that asked the agent for work: a bounded tail, and recent asks only. */
const LOOKBACK = 200;
const ASK_WINDOW_MS = 6 * 3_600_000;

/** When a quota resets, as a sender is told an agent waits for it (entry-starts.mjs): 2030-01-02 19:25 UTC. @param {number} until */
const utc = (until) => `${new Date(until).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/** Who sent an entry, in the line’s words. @param {string} from */
const sender = (from) => (from === 'you' ? 'the person' : `@${from}`);

/**
 * What the agent had under way: the messages its refused turn took, or else those that asked it for work, in their
 * senders’ words, and the helpers it started that are still open. Not the calls its turn had started, whose labels may
 * name paths or commands: those go only to the agent itself (quota-again.mjs). @param {any} rt @param {any} se @param {any[]} took
 */
function underWay(rt, se, took) {
  const asked = took.slice(0, QUOTED_MAX).map((/** @type {any} */ e) => {
    const text = String((e.itemId && rt.store.pending.item(e.threadId, e.itemId)?.text) ?? e.text ?? '');
    return `- from ${sender(e.from)}: ${JSON.stringify(cutText(text, QUOTED_CHARS))}`;
  });
  const helpers = children(rt)
    .filter(({ persona }) => persona.child.by === se.id)
    .map(({ se: child }) => `@${child.handle}${quotaOut(child) ? ' (out too)' : ''}`);
  return [...asked, ...(helpers.length ? [`- its helpers: ${helpers.join(', ')}`] : [])];
}

/**
 * What asked the agent for work and is still open: the agents’ messages in the conversation that @-mention it, newest
 * first, since its last finished reply or block, or the last message it reacted to, as a turn guide’s ending reaction
 * closes an exchange. At most LOOKBACK items back, and ASK_WINDOW_MS. They’re its work when its refused turn took none of
 * theirs, as when a check, a scheduled wake or the person started that turn.
 * @param {any} rt @param {any} se @param {string} conv @param {number} now @returns {{ from: string, text: string }[]}
 */
function askedSince(rt, se, conv, now) {
  const items = rt.store.pending.items(conv);
  const asked = [];
  for (let i = items.length - 1, n = 0; i >= 0 && n < LOOKBACK; i--, n++) {
    const it = items[i];
    if ((it.at ?? now) < now - ASK_WINDOW_MS) break;
    if ((it.reactions ?? []).some((/** @type {any} */ r) => r.by === se.id)) break;
    if (it.sessionId === se.id) {
      if (it.status !== 'failed' && it.status !== 'working') break;
      continue;
    }
    if (it.kind !== 'agent') continue;
    const named = mentionedIn(rt, conv, String(it.text ?? '')).handles;
    if (named.some((h) => h.toLowerCase() === se.handle.toLowerCase())) asked.push({ from: it.handle, text: String(it.text ?? '') });
  }
  return asked;
}

/**
 * Whom the line wakes, of the other agents here who can work (`can`): those whose messages the refused turn took; else
 * those who asked it for work (askedSince); else all of them, once, unless the person started the turn, who is here to
 * read the line and say who takes what. @param {any[]} can @param {Set<string>} senders @param {Set<string>} askers
 * @param {boolean} person  whether the person’s message started the refused turn
 */
function toWake(can, senders, askers, person) {
  const by = (/** @type {Set<string>} */ who) => can.filter((x) => who.has(x.handle));
  if (by(senders).length) return by(senders);
  if (by(askers).length) return by(askers);
  return person ? [] : can;
}

/**
 * A turn was refused for quota: each agent the refusal marked out (turn-quota.mjs, outOfQuota) that isn’t a temporary
 * agent, whose parent hears of its failure (child-waits.mjs), is said once in its own room (tellOne). In #2630’s room the
 * refused turn was a Codex helper’s, and its parent, marked out with it, held the work.
 * @param {any} rt @param {any} se  the refused agent @param {any} turn @param {{ until: number | null, from: string }} quota
 * @param {number} [now]
 */
export function tellOut(rt, se, turn, quota, now = Date.now()) {
  const marked = Object.values(rt.store.pending.sessions()).filter(
    (/** @type {any} */ x) => !x.retiredFork && !x.quotaTold && x.quota?.from === quota.from && x.quota?.until === quota.until,
  );
  for (const x of marked) if (!rt.store.pending.persona(x.personaId)?.child) tellOne(rt, x, x.id === se.id ? turn : null, quota, now);
}

/**
 * One agent out of quota: its room hears who is out, until when, and what it had under way, and teammates are woken with
 * it (toWake). One the refusal of another marked is said only with work under way, as an idle agent’s row says enough.
 * Not where no other agent here can work, as in a room on one quota: nobody could act on it.
 * @param {any} rt @param {any} se @param {any} turn  its refused turn, or null @param {{ until: number | null }} quota
 * @param {number} now
 */
function tellOne(rt, se, turn, quota, now) {
  const where = turn?.threadId ?? se.threadId;
  const conv = rt.threads.conversationToWrite(where);
  const can = rt.sessions.pendingIn(conv).filter((/** @type {any} */ x) => x.id !== se.id && !x.retiredFork && !quotaOut(x, now));
  if (!can.length) return;
  const took = turn ? rt.delivery.takenBy(se.id, turn.id).filter((/** @type {any} */ e) => e.from && e.from !== se.handle) : [];
  const fromAgents = took.filter((/** @type {any} */ e) => e.from !== 'you');
  const asked = fromAgents.length ? [] : askedSince(rt, se, conv, now);
  const had = underWay(rt, se, [...took, ...asked]);
  if (!turn && !had.length) return;
  const when = quota.until ? ` until ${utc(quota.until)}` : ', and its harness didn’t say until when';
  const what = had.length ? ` What it had under way:\n${had.join('\n')}` : '';
  const text = `@${se.handle} is out of quota${when}.${what}\n\nWhoever can, take it over and say here which part you took, or say why it waits for @${se.handle}.`;
  const line = rt.threads.addItem(where, { kind: 'system', variant: 'quota-out', handle: se.handle, text });
  rt.sessions.update(se.id, { quotaTold: { threadId: where } });
  const senders = new Set(fromAgents.map((/** @type {any} */ e) => e.from));
  const person = took.some((/** @type {any} */ e) => e.from === 'you');
  for (const x of toWake(can, senders, new Set(asked.map((a) => a.from)), person))
    rt.delivery.send({ sessionId: x.id, threadId: where, source: 'mention', itemId: line.id });
}

/**
 * The agent’s quota is back, or it no longer runs on that quota: if its teammates heard it was out, one line says it can
 * work again, and its next turn is told they may have taken its work. Called before what was cut off goes again
 * (quota-again.mjs), so the turn that redoes it reads that first. Its own run-out is said again next time.
 * @param {any} rt @param {any} se  as written
 */
export function tellBack(rt, se) {
  const told = se.quotaTold;
  if (!told) return;
  rt.sessions.update(se.id, { quotaTold: null });
  if (!rt.store.pending.thread(told.threadId)) return;
  rt.threads.addItem(told.threadId, {
    kind: 'system',
    variant: 'quota-back',
    handle: se.handle,
    text: `@${se.handle} can work again: its quota is back.`,
  });
  rt.sessions.tell(
    se.id,
    'While you were out of quota, Postbox told your teammates what you had under way, so one of them may have taken it over. Read what they said here since, and do only what is still yours.',
  );
}
