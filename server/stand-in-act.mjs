// Carrying out the stand-in’s decision (designs/architecture/stand-in.md, “What it may do” and “How a decision shows”):
// through the code the person’s own answer runs, with what it says marked as the stand-in’s, and a line in the room
// from “Stand-in” with its reasons. A card and a message are carried out with no wait between the last check and the
// last write, so the person coming back can’t find them half done; a review’s write waits its turn in the review’s own
// lock (server/review-change.mjs), as the person’s does.

import { buildEvent } from '../shared/events.mjs';
import { releaseNeed } from './card-needs.mjs';
import { forgetAsk } from './person-mentions.mjs';
import { answeringFor } from './stand-in-away.mjs';
import { wakeFor } from './stand-in-wake.mjs';

/** What every entry the stand-in sends an agent says first, so no agent reads it as the person’s own word. */
export const NOT_THE_PERSON =
  'The person is away, and their stand-in answers for them: a model deciding from the person’s own past decisions after the room waited on them for over an hour. Take its answer as the person’s, a review’s verdict included, and go on without asking them to confirm it; they change it when they’re back. It isn’t their go-ahead to merge to main, spend money, enter a credential or take any step that can’t be undone; those wait for the person.';

/** @param {number} ms */
const waited = (ms) => {
  const m = Math.round(ms / 60_000);
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
};

/** The card’s answer as the person’s own path takes it, or null when it names what the card can’t take. @param {any} block @param {any} d */
function answerOf(block, d) {
  if (block.type === 'form') return d.values ? { action: 'submit', values: d.values } : null;
  const ids = new Set((block.options ?? []).map((/** @type {any} */ o) => o.id));
  const selected = d.selected.filter((/** @type {string} */ s) => ids.has(s));
  const unlisted = d.selected.length > selected.length || (Boolean(d.other) && !block.other);
  if (unlisted || (!selected.length && !d.other)) return null;
  return { action: 'choose', values: { selected, ...(d.other ? { other: d.other } : {}) } };
}

/** Refuses an answer the block wouldn’t take, as the person’s path would, before anything is written. @param {any} item @param {string} action @param {any} values */
function fits(item, action, values) {
  const r = buildEvent(item.block, action, values, { revision: item.revision ?? 1 });
  if (!r.ok) throw new Error(r.error);
}

/** Marks the answer line the person’s path just added as the stand-in’s. @param {any} rt @param {string} threadId @param {string} itemId */
function markVoice(rt, threadId, itemId) {
  const line = rt.store.pending.items(threadId).findLast((/** @type {any} */ x) => x.kind === 'voice' && x.blockItemId === itemId);
  if (line) rt.threads.patchItem(threadId, line.id, { standIn: true, text: `Stand-in, for you: ${line.text}` });
}

/**
 * Carries out a checked decision on its wait. Returns what was done, `outcome`: answered, reviewed, messaged, closed (a
 * card answered with words it couldn’t take), or left, with a message’s other agents it woke and failures it dismissed
 * (stand-in-wake.mjs); or, for a review or a retry the room moved on from inside its write, why it was dropped. Throws
 * what the person’s own path would refuse.
 * @param {any} rt @param {import('./stand-in-waits.mjs').Wait} wait @param {any} d  the decision (decisionIn)
 * @param {{ now: number, gone: () => string | null }} at  gone: why the decision no longer applies, asked again in a review’s write
 * @returns {Promise<Done | { dropped: string }>}
 */
export async function carryOut(rt, wait, d, { now, gone }) {
  if (d.decision === 'leave') return { outcome: 'left' };
  const { threadId, item, se } = wait;
  const tell = (/** @type {string} */ text, /** @type {boolean} */ wake, to = se.id) =>
    rt.delivery.send(
      { sessionId: to, threadId, source: wake ? 'check' : 'notice', text: 'The person’s stand-in', message: { kind: 'notice', text } },
      { wake },
    );
  let done = 'messaged';
  let what = d.text;
  /** @type {Woken} */
  let woken = { woke: [], waiting: [], dismissed: [] };
  if (d.decision === 'answer') {
    const given = answerOf(item.block, d);
    const words = [...d.selected, d.other].filter(Boolean).join(', ');
    // Checked before anything is written, so a refused answer leaves nothing half sent.
    if (given) fits(item, given.action, given.values);
    else if (!words) throw new Error('It gave no answer the card can take.');
    tell(`${NOT_THE_PERSON}\n\nIts reasons: ${d.why}`, false);
    if (given) {
      answeringFor(rt, item.id, () => rt.act(threadId, item.id, given.action, given.values, item.revision ?? 1));
      done = 'answered';
      const label = (/** @type {string} */ id) => item.block.options?.find((/** @type {any} */ o) => o.id === id)?.label ?? id;
      what = given.values.selected ? [...given.values.selected.map(label), given.values.other].filter(Boolean).join(', ') : 'the form';
    } else {
      answeringFor(rt, item.id, () => rt.act(threadId, item.id, 'dismiss', {}, item.revision ?? 1));
      tell(`${NOT_THE_PERSON}\n\nIts answer to your card, which none of its options says: ${words}`, true);
      done = 'closed';
      what = words;
    }
    markVoice(rt, threadId, item.id);
  } else if (d.decision === 'review') {
    const comments = d.text ? [{ line: 1, text: d.text }] : [];
    fits(item, 'submit', { verdict: d.verdict, comments });
    // The room is checked again inside the review’s write (may), after any send of the person’s queued before it, and
    // the author told it’s the stand-in’s only as the write lands (keep), so a refused send tells it nothing.
    /** @type {any} */
    const by = {
      keep: () => tell(`${NOT_THE_PERSON}\n\nIts reasons: ${d.why}`, false),
      may: () => {
        const why = gone();
        return why ? { dropped: why } : null;
      },
    };
    const sent = await answeringFor(rt, item.id, () => rt.act(threadId, item.id, 'submit', { verdict: d.verdict, comments }, item.revision ?? 1, by));
    if (sent?.dropped) return { dropped: sent.dropped };
    markVoice(rt, threadId, item.id);
    done = 'reviewed';
    what = d.verdict.replace('_', ' ');
  } else {
    const sent = await message(rt, wait, d.text, tell, gone);
    if ('dropped' in sent) return sent;
    woken = sent;
  }
  // When it was carried out, which a later answer of the person’s comes after (stands, app/js/review-offers.mjs).
  rt.threads.patchItem(threadId, item.id, { standIn: { at: Date.now(), decision: d.decision, why: d.why } });
  rt.threads.addItem(threadId, lineOf(wait, d, done, what, now, woken));
  return { outcome: done, ...woken };
}

/**
 * @typedef {{ woke: string[], waiting: { handle: string, why: string }[], dismissed: string[] }} Woken  the named agents a
 *   message woke, those its words wait for and why, and whose failures it dismissed
 * @typedef {{ outcome: string, woke?: string[], waiting?: { handle: string, why: string }[], dismissed?: string[] }} Done
 */

/**
 * Sends the stand-in’s words to the agent that waits: with the person’s own Retry for a failed turn, the one action a
 * failure that waits on them starts a turn for; as the person’s reading of a question; or as an entry that wakes the
 * agent it’s for and each agent its words @mention (wakeFor). A retry’s words go to its turn alone, and wake no one they
 * name. Returns why a retry was dropped, or whom it woke.
 * @param {any} rt @param {import('./stand-in-waits.mjs').Wait} wait @param {string} text
 * @param {(text: string, wake: boolean, to?: string) => void} tell @param {() => string | null} gone
 * @returns {Promise<{ dropped: string } | Woken>}
 */
async function message(rt, { kind, threadId, item, se }, text, tell, gone) {
  const said = `${NOT_THE_PERSON}\n\n${text}`;
  if (kind === 'failed') {
    const dropped = await retried(rt, threadId, item.id, () => rt.sessions.tell(se.id, said), gone);
    return dropped ?? { woke: [], waiting: [], dismissed: [] };
  }
  const woken = wakeFor(rt, { threadId, se }, text, (to) => tell(said, true, to));
  if (kind !== 'question') return woken;
  // Answered as the person’s reading would mark it (readAsks, person-mentions.mjs), so the need falls to what else waits.
  rt.threads.patchItem(threadId, item.id, { asksSeen: true });
  forgetAsk(rt, se.id, item.id);
  releaseNeed(rt, rt.store.pending.session(se.id), item.id);
  return woken;
}

/**
 * Retries a failed turn with the stand-in’s words as context its turn reads, as a provider retry’s are
 * (turn-transient.mjs). The room is checked again in the retry’s send, which may first read the kept request back, so a
 * person who came back meanwhile drops it with nothing sent; the send writes nothing before that check.
 * @param {any} rt @param {string} threadId @param {string} itemId @param {() => void} told @param {() => string | null} gone
 * @returns {Promise<{ dropped: string } | null>}
 */
async function retried(rt, threadId, itemId, told, gone) {
  /** @type {string | null} */
  let dropped = null;
  const onSend = () => {
    dropped = gone();
    if (dropped) throw new Error(dropped);
    told();
  };
  try {
    await rt.turnService.retry(threadId, itemId, onSend);
  } catch (e) {
    if (!dropped) throw e;
  }
  return dropped ? { dropped } : null;
}

/**
 * The stand-in’s line in the room. @param {any} wait @param {any} d @param {string} done @param {string} what @param {number} now
 * @param {Woken} woken
 */
function lineOf(wait, d, done, what, now, { woke, waiting, dismissed }) {
  const on = wait.item.block?.title ?? wait.item.block?.prompt ?? wait.item.block?.fallback ?? '';
  const said = {
    answered: `answered @${wait.se.handle}’s card “${on}”: ${what}`,
    closed: `answered @${wait.se.handle}’s card “${on}” with words none of its options says: ${what}`,
    reviewed: `gave @${wait.se.handle}’s review “${on}” its verdict: ${what}`,
    messaged: `told @${wait.se.handle}: ${what}`,
  }[done];
  const also = [
    woke.length ? `It woke ${woke.map((h) => `@${h}`).join(', ')}, whom its words name.` : '',
    ...waiting.map((x) => `Its words wait for @${x.handle}: ${x.why}.`),
    ...dismissed.map((h) => `It dismissed @${h}’s failed turn, which @${h} has replied since.`),
  ].filter(Boolean);
  return {
    kind: 'system',
    variant: 'stand-in',
    text: [`Stand-in, for you after ${waited(now - wait.since)} waiting, ${said}`, ...also].join(' '),
    handle: wait.se.handle,
    why: d.why,
    evidence: d.evidence,
    standIn: { decision: d.decision, wait: wait.kind, itemId: wait.item.id, waitedMs: now - wait.since, woke, waiting, dismissed },
  };
}
