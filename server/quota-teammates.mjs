// What an agent’s teammates hear when its quota runs out with work under way, and when it’s back (#2653): a state on its
// row isn’t a hand-off (designs/architecture/adapters.md, “Quota out: the teammates hear it”). The room gets one line,
// and the agents whose messages its turn took are woken with it, as in turn-transient.mjs’s tellWaiting. Nothing waits on
// the person, who can’t add quota.

import { quotaOut } from '../shared/agent-state.mjs';
import { cutText } from '../shared/text-parts.mjs';
import { children } from './child-grants.mjs';
import { mentionedIn } from './room-mentions.mjs';
import { startedLabels } from './turn-transient.mjs';

/** The most messages the line quotes, and how much of each. */
const QUOTED_MAX = 3;
const QUOTED_CHARS = 200;
/** How far back the conversation is read for the messages that asked the agent for work, so a run-out reads a bounded tail. */
const LOOKBACK = 200;

/** When a quota resets, as the agents area writes it (entry-starts.mjs): 2030-01-02 19:25 UTC. @param {number} until */
const utc = (until) => `${new Date(until).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/** Who sent an entry, in the line’s words. @param {string} from */
const sender = (from) => (from === 'you' ? 'the person' : `@${from}`);

/**
 * What the agent had under way: the messages its refused turn took, or else those that asked it for work, in their senders’ words; what that turn had
 * started; and the helpers it started that are still open. @param {any} rt @param {any} se @param {any} turn @param {any[]} took
 */
function underWay(rt, se, turn, took) {
  const asked = took.slice(0, QUOTED_MAX).map((/** @type {any} */ e) => {
    const text = String((e.itemId && rt.store.pending.item(e.threadId, e.itemId)?.text) ?? e.text ?? '');
    return `- from ${sender(e.from)}: ${JSON.stringify(cutText(text, QUOTED_CHARS))}`;
  });
  const started = startedLabels(turn);
  const helpers = children(rt)
    .filter(({ persona }) => persona.child.by === se.id)
    .map(({ se: child }) => `@${child.handle}${quotaOut(child) ? ' (out too)' : ''}`);
  return [
    ...asked,
    ...(started.length ? [`- it had started: ${started.join('; ')}`] : []),
    ...(helpers.length ? [`- its helpers: ${helpers.join(', ')}`] : []),
  ];
}

/**
 * What asked the agent for work since its last reply that finished: the agents’ messages in the conversation that
 * @-mention it, newest first, at most LOOKBACK items back. They’re its work when its refused turn took none of theirs,
 * as when a check, a scheduled wake or the person started that turn. @param {any} rt @param {any} se @param {string} conv
 * @returns {{ from: string, text: string }[]}
 */
function askedSince(rt, se, conv) {
  const items = rt.store.pending.items(conv);
  const asked = [];
  for (let i = items.length - 1, n = 0; i >= 0 && n < LOOKBACK; i--, n++) {
    const it = items[i];
    if (it.kind !== 'agent') continue;
    if (it.sessionId === se.id) {
      if (it.status === 'done') break;
      continue;
    }
    const named = mentionedIn(rt, conv, String(it.text ?? '')).handles;
    if (named.some((h) => h.toLowerCase() === se.handle.toLowerCase())) asked.push({ from: it.handle, text: String(it.text ?? '') });
  }
  return asked;
}

/**
 * Whom the line wakes, of the other agents here who can work: those whose messages the refused turn took; else those
 * who asked it for work since its last finished reply (askedSince); else all of them, once, so the line never waits on
 * which entry the refused turn happened to take. @param {any[]} others @param {Set<string>} senders @param {Set<string>} askers
 */
function toWake(others, senders, askers) {
  const can = others.filter((x) => !quotaOut(x));
  const by = (/** @type {Set<string>} */ who) => can.filter((x) => who.has(x.handle));
  if (by(senders).length) return by(senders);
  if (by(askers).length) return by(askers);
  return can;
}

/**
 * The agent’s turn was refused for quota: once until it’s back, the room hears who is out, until when, and what it had
 * under way, and teammates are woken with it (toWake). Not for a temporary agent, whose parent hears of its failure
 * (child-waits.mjs), nor in a conversation with no other agent.
 * @param {any} rt @param {any} se @param {any} turn @param {{ until: number | null }} quota
 */
export function tellOut(rt, se, turn, quota) {
  if (rt.store.pending.session(se.id)?.quotaTold || rt.store.pending.persona(se.personaId)?.child) return;
  const conv = rt.threads.conversationToWrite(turn.threadId);
  const others = rt.sessions.pendingIn(conv).filter((/** @type {any} */ x) => x.id !== se.id && !x.retiredFork);
  if (!others.length) return;
  const took = rt.delivery.takenBy(se.id, turn.id).filter((/** @type {any} */ e) => e.from && e.from !== se.handle);
  const fromAgents = took.filter((/** @type {any} */ e) => e.from !== 'you');
  const asked = fromAgents.length ? [] : askedSince(rt, se, conv);
  const when = quota.until ? ` until ${utc(quota.until)}` : ', and its harness didn’t say until when';
  const had = underWay(rt, se, turn, [...took, ...asked]);
  const what = had.length ? ` What it had under way:\n${had.join('\n')}` : '';
  const text = `@${se.handle} is out of quota${when}.${what}\n\nWhoever can, take it over and say here which part you took, or say why it waits for @${se.handle}.`;
  const line = rt.threads.addItem(turn.threadId, { kind: 'system', variant: 'quota-out', handle: se.handle, text });
  rt.sessions.update(se.id, { quotaTold: { threadId: turn.threadId } });
  const senders = new Set(fromAgents.map((/** @type {any} */ e) => e.from));
  for (const x of toWake(others, senders, new Set(asked.map((a) => a.from))))
    rt.delivery.send({ sessionId: x.id, threadId: turn.threadId, source: 'mention', itemId: line.id });
}

/**
 * The agent’s quota is back: if its teammates heard it was out, one line says it can work again, and it is told they may
 * have taken its work. Its own run-out is said again next time. @param {any} rt @param {any} se  as written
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
