// An open request and a rejection stay in every turn, however much the person says after them: a reader marks what
// still stands, and the turn carries it (#2310, designs/architecture/walk-away-uat.md, “What stays in front of agents”).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as asked from '../server/standing-ask.mjs';
import { noteMarked } from '../shared/marked-items.mjs';

// Until the reader is built its module is missing: the test then fails at the assertion that names it, not here.
const reader = await import('../server/standing-reader.mjs').catch((/** @type {any} */ e) => {
  if (e?.code === 'ERR_MODULE_NOT_FOUND') return null;
  throw e;
});

/**
 * A conversation th with these items, newest last, whose agents all answered each message (a turn given it ended
 * well), and whose reader (rt.standing) answers as claudeOnce does, with `answer` as its text.
 * @param {any[]} items @param {any} answer
 */
function room(items, answer) {
  /** @type {string[]} */
  const prompts = [];
  const inbox = (/** @type {string} */ id) =>
    items.filter((it) => it.to?.includes(id)).map((it) => ({ itemId: it.id, at: it.at, state: 'delivered', takenBy: `turn_${it.id}` }));
  const thread = { id: 'th', kind: 'thread' };
  return {
    prompts,
    standing: async (/** @type {string} */ prompt) => {
      prompts.push(prompt);
      return { text: JSON.stringify(answer), costUsd: 0.001 };
    },
    store: { items: () => items, writable: true, epoch: 1, state: { threads: { th: thread } } },
    threads: {
      lineage: () => ['th'],
      patch: (/** @type {string} */ _id, /** @type {any} */ patch) => Object.assign(thread, patch),
      patchItem(/** @type {string} */ _th, /** @type {string} */ id, /** @type {any} */ patch) {
        const p = items.findIndex((it) => it.id === id);
        Object.assign(items[p], patch);
        noteMarked(items, p, patch);
      },
    },
    sessions: { in: () => ['lead', 'builder'].map((handle) => ({ id: handle, handle, state: 'idle' })) },
    delivery: { inbox },
    ledger: { convOf: () => 'th', add: (/** @type {string} */ _c, /** @type {any} */ e) => e, entry: () => null, patch() {} },
  };
}
/** Appends items, each with its place. @param {any[]} items @param {any[]} more */
const add = (items, more) => {
  for (const it of more) items.push({ ...it, at: items.length });
};
const said = (/** @type {string} */ id, /** @type {string} */ text, to = ['lead']) => ({ id, kind: 'user', text, to });
const byTeammate = { asked: { message: { kind: 'input', entries: [{ from: 'builder', source: 'mention', itemId: 'it_m' }] } }, threadId: 'th' };
/** The ids a section names, in its order. @param {string} text */
const idsIn = (text) => [...text.matchAll(/^\[(\w+)\] To /gm)].map((m) => m[1]);

const ASK = 'Once the benchmark ends, record a normal build with the progress bar filling, and put that recording on the page.';
const PROPOSAL = 'Here are two drafts of the recording: the benchmark run and the empty-room run. Shall I post one?';
const NO = 'No, neither of those two drafts. Don’t post the benchmark clip or the empty-room clip, now or later.';
/** The sentence of each that matters, word for word, as the reader returns it. */
const NO_SENTENCE = 'Don’t post the benchmark clip or the empty-room clip, now or later.';

test('#2310 an open request and a rejection from early on are still in the turn after 40 later messages', async () => {
  const items = /** @type {any[]} */ ([]);
  add(items, [said('it_ask', ASK), { id: 'it_p', kind: 'agent', handle: 'lead', text: PROPOSAL }, said('it_no', NO)]);
  const rt = room(items, {
    keep: [
      { id: 'it_ask', as: 'request', sentence: ASK },
      { id: 'it_no', as: 'rejection', sentence: NO_SENTENCE },
    ],
  });
  // Before the fix there is no reader, so the list alone must keep them, which it doesn’t.
  await reader?.readStanding?.(rt, 'th');
  // Each about 110 characters, as in the integrator’s check: short notes, none of which answers the request.
  add(
    items,
    Array.from({ length: 40 }, (_, i) =>
      said(`it_n${i}`, `Note ${i}: the benchmark is still running on the Linux box, so keep going with the other issues meanwhile.`),
    ),
  );
  const text = asked.askedText(asked.askedFor(rt, byTeammate));
  const ids = idsIn(text);
  assert.ok(ids.includes('it_ask'), 'the request is listed, though its agent “answered” it by saying it would wait');
  assert.ok(ids.includes('it_no'), 'the rejection is listed');
  assert.match(text, /^\[it_ask\] To lead[^:]*: Once the benchmark ends, record a normal build/m);
  assert.match(text, /^\[it_no\] To lead, rejection: Don’t post the benchmark clip or the empty-room clip, now or later\./m);
  assert.equal(typeof reader?.readStanding, 'function', 'a reader marks what still stands (server/standing-reader.mjs, readStanding)');
  assert.ok(rt.prompts.length > 0, 'the reader was asked');
  const most = /** @type {any} */ (asked).SECTION_CHARS;
  assert.equal(typeof most, 'number', 'the section’s bound, kept part included, is exported (SECTION_CHARS)');
  assert.ok(text.length <= most, `${text.length} characters: what keeps them stays within the section’s bound`);
});
