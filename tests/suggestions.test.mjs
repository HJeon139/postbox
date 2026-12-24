// #2604 (designs/architecture/stand-in.md, “Suggesting the person’s next reply”): a conversation whose newest item an
// agent or the stand-in wrote, quiet a minute, gets one suggested reply for the person, kept on the conversation; never
// again for the same leaf, never sooner than the gap, never while a turn runs, and none when the person turned it off.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { saveSettings } from '../server/settings-route.mjs';
import { checkSuggestions, clearSuggestion, follows, SUGGEST_GAP_MS, SUGGEST_RECENT_MS, suggestionIn } from '../server/suggestions.mjs';
import * as arrange from './arrange.mjs';
import { setup } from './side-threads-fixture.mjs';

const MIN = 60_000;

/**
 * A conversation where @alpha just replied, and a model that answers `say` as JSON, counting its asks; or, with `raw`,
 * gives what `raw` gives: its words, or why it failed. @param {(prompt: string) => any} [say]
 * @param {(prompt: string) => { text?: string, why?: string }} [raw]
 */
function room(say = () => ({ suggestion: 'Go with SQLite.' }), raw) {
  const f = setup();
  f.adapter.tryModel = async () => ''; // a harness that answers one turn on its own, as the real ones do (withTry)
  const prompts = /** @type {string[]} */ ([]);
  f.rt.adapters.models = /** @type {any} */ ({
    list: async () => ({ models: [] }),
    tries: {
      ask: async (/** @type {any[]} */ ...a) => {
        prompts.push(a[3].prompt);
        return raw ? raw(a[3].prompt) : { text: JSON.stringify(say(a[3].prompt)) };
      },
    },
  });
  arrange.post(f.rt, f.t.id, { kind: 'user', text: 'Pick a store for the export.' });
  const reply = arrange.post(f.rt, f.t.id, { kind: 'agent', sessionId: f.alpha.id, handle: 'alpha', text: 'Postgres or SQLite?' });
  const suggestion = () => f.rt.store.pending.thread(f.t.id).suggestion;
  return { ...f, reply, prompts, suggestion, at: reply.at };
}

/** @param {any} rt @param {number} now */
const look = (rt, now) => Promise.all(checkSuggestions(rt, now));

test('an agent’s reply, quiet a minute, gets one suggestion, kept on the conversation, and never again for that leaf', async () => {
  const r = room();
  await look(r.rt, r.at + 30_000);
  assert.equal(r.prompts.length, 0, 'not before a minute of quiet');
  await look(r.rt, r.at + MIN + 1);
  assert.equal(r.prompts.length, 1);
  assert.match(r.prompts[0], /Postgres or SQLite\?/, 'it read the conversation');
  assert.match(r.prompts[0], /Pick a store for the export\./, 'and the person’s own words');
  assert.deepEqual({ text: r.suggestion().text, leafId: r.suggestion().leafId }, { text: 'Go with SQLite.', leafId: r.reply.id });
  await look(r.rt, r.at + 2 * SUGGEST_GAP_MS);
  assert.equal(r.prompts.length, 1, 'once per leaf, however long it waits');
});

test('a newer leaf waits out the gap since the last suggestion, so suggestions are never made again and again', async () => {
  const r = room();
  await look(r.rt, r.at + MIN + 1);
  const next = arrange.post(r.rt, r.t.id, { kind: 'agent', sessionId: r.alpha.id, handle: 'alpha', text: 'Done. Anything else?' });
  await look(r.rt, next.at + MIN + 1);
  assert.equal(r.prompts.length, 1, 'within the gap');
  await look(r.rt, Date.now() + SUGGEST_GAP_MS + 1);
  assert.equal(r.prompts.length, 2);
  assert.equal(r.suggestion().leafId, next.id);
});

test('nothing is suggested while a turn runs, after the person’s own message, or with suggestions off or hosted', async () => {
  const running = room();
  arrange.setSession(running.rt, running.beta.id, { state: 'gen' });
  await look(running.rt, running.at + MIN + 1);
  assert.equal(running.prompts.length, 0, 'a turn is running');
  const theirs = room();
  const said = arrange.post(theirs.rt, theirs.t.id, { kind: 'user', text: 'Thinking.' });
  await look(theirs.rt, said.at + MIN + 1);
  assert.equal(theirs.prompts.length, 0, 'the person spoke last');
  const off = room();
  saveSettings(off.rt.store, { suggestions: false });
  await look(off.rt, off.at + MIN + 1);
  assert.equal(off.prompts.length, 0, 'turned off');
  const hosted = room();
  hosted.rt.config.hosted = true;
  await look(hosted.rt, hosted.at + MIN + 1);
  assert.equal(hosted.prompts.length, 0, 'hosted');
});

test('the model suggesting nothing is kept too, so the leaf isn’t asked again; one too long is no suggestion', async () => {
  for (const say of [() => ({ suggestion: null }), () => ({ suggestion: 'x'.repeat(81) })]) {
    const r = room(say);
    await look(r.rt, r.at + MIN + 1);
    assert.equal(r.suggestion().text, null);
    assert.equal(r.suggestion().leafId, r.reply.id);
    await look(r.rt, r.at + 2 * SUGGEST_GAP_MS);
    assert.equal(r.prompts.length, 1);
  }
});

test('a suggestion follows the stand-in’s line too, asked of the agent it acted for', async () => {
  const r = room();
  arrange.post(r.rt, r.t.id, {
    kind: 'system',
    variant: 'stand-in',
    handle: 'alpha',
    text: 'Stand-in, for you after 1 h waiting, answered @alpha’s card: SQLite',
  });
  await look(r.rt, Date.now() + MIN + 1);
  assert.equal(r.prompts.length, 1);
  assert.match(r.prompts[0], /Stand-in, for you after 1 h waiting/);
});

test('a suggestion for a leaf the room moved on from is dropped; anything new clears the one shown', async () => {
  /** @type {any} */
  let r;
  r = room(() => {
    arrange.post(r.rt, r.t.id, { kind: 'agent', sessionId: r.beta.id, handle: 'beta', text: 'Also, the tests pass.' });
    return { suggestion: 'Go with SQLite.' };
  });
  await look(r.rt, r.at + MIN + 1);
  assert.equal(r.suggestion(), undefined, 'not kept for a leaf that isn’t the newest');
  const kept = room();
  await look(kept.rt, kept.at + MIN + 1);
  arrange.post(kept.rt, kept.t.id, { kind: 'user', text: 'Go with SQLite.' });
  clearSuggestion(kept.rt, kept.t.id);
  assert.equal(kept.suggestion().text, null);
  assert.equal(kept.suggestion().leafId, kept.reply.id, 'its leaf stays asked');
});

test('a suggestion is one line of at most 80 characters, from the model’s JSON; anything else is none', () => {
  assert.equal(suggestionIn('{"suggestion": "Go  with\\nSQLite."}'), 'Go with SQLite.');
  assert.equal(suggestionIn(`{"suggestion": "${'y'.repeat(80)}"}`), 'y'.repeat(80));
  assert.equal(suggestionIn(`{"suggestion": "${'y'.repeat(81)}"}`), null);
  assert.equal(suggestionIn('{"suggestion": null}'), null);
  assert.equal(suggestionIn('Sure! Go with SQLite.'), null);
});

test('the setting is true or false, and a refused one saves nothing', () => {
  const r = room();
  assert.throws(() => saveSettings(r.rt.store, { suggestions: 'no' }), /true or false/);
  assert.equal(r.rt.store.state.settings.suggestions, undefined);
  assert.equal(saveSettings(r.rt.store, { suggestions: false }).suggestions, false);
});

test('a failed or unreadable ask is logged and kept apart from the model’s own none, and isn’t asked again', async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  for (const [raw, why] of /** @type {[() => any, RegExp][]} */ ([
    [() => ({ why: 'Codex turn failed: unsupported effort' }), /mock with its own model said nothing: Codex turn failed: unsupported effort/],
    [() => ({ text: 'Sure! Go with SQLite.' }), /answered with no JSON suggestion: “Sure! Go with SQLite\.”/],
    [() => ({ text: `{"suggestion": "${'y'.repeat(81)}"}` }), /answered with a suggestion longer than 80 characters/],
    [() => ({ text: '{"suggestion": 42}' }), /with a suggestion that isn’t text/],
  ])) {
    const r = room(undefined, raw);
    await look(r.rt, r.at + MIN + 1);
    assert.equal(r.suggestion().text, null);
    assert.match(r.suggestion().failed, why);
    await look(r.rt, r.at + 2 * SUGGEST_GAP_MS);
    assert.equal(r.prompts.length, 1, 'once per leaf, failed or not');
  }
  assert.equal(logged.mock.callCount(), 4, 'each said once');
  assert.match(String(logged.mock.calls[0].arguments[0]), /couldn’t suggest a reply in “T”: mock with its own model said nothing/);
  const none = room(() => ({ suggestion: null }));
  await look(none.rt, none.at + MIN + 1);
  assert.equal(none.suggestion().failed, undefined, 'the model’s own none isn’t a failure');
  assert.equal(logged.mock.callCount(), 4);
  const nowhere = room();
  nowhere.rt.adapters.models = null;
  await look(nowhere.rt, nowhere.at + MIN + 1);
  assert.match(nowhere.suggestion().failed, /can’t ask a model here/);
});

test('a harness that can’t answer one turn on its own is never asked, and nothing is said of it', async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  const r = room();
  delete r.adapter.tryModel;
  await look(r.rt, r.at + MIN + 1);
  assert.equal(r.prompts.length, 0);
  assert.equal(r.suggestion().failed, undefined);
  assert.equal(logged.mock.callCount(), 0);
});

test('one ask at a time, for the newest leaf due; a leaf older than a day, or in a topic thread, isn’t asked about', async () => {
  const r = room();
  const second = r.rt.createThread({ projectId: 'p1', title: 'Second', personaIds: [r.a.id] });
  const [se] = arrange.sessionsIn(r.rt, second.id);
  const newer = arrange.post(r.rt, second.id, { kind: 'agent', sessionId: se.id, handle: 'alpha', text: 'Which port?' });
  arrange.setItem(r.rt, second.id, newer.id, { at: r.at + 1000 });
  const first = checkSuggestions(r.rt, r.at + MIN + 2000);
  assert.equal(first.length, 1, 'one ask');
  assert.equal(checkSuggestions(r.rt, r.at + MIN + 2000).length, 0, 'none while it is under way');
  await Promise.all(first);
  assert.equal(r.rt.store.pending.thread(second.id).suggestion?.leafId, newer.id, 'the newest leaf first');
  await look(r.rt, r.at + MIN + 3000);
  assert.equal(r.suggestion()?.leafId, r.reply.id, 'then the next, on a later look');
  const old = room();
  await look(old.rt, old.at + SUGGEST_RECENT_MS + 1);
  assert.equal(old.prompts.length, 0, 'older than a day');
  const topic = room();
  const t = arrange.putThread(topic.rt, {
    id: 'th_q',
    projectId: 'p1',
    title: 'Q',
    kind: 'topic',
    parentId: topic.t.id,
    members: [],
    queue: [],
    hops: 0,
    createdAt: Date.now(),
  });
  const asked = arrange.post(topic.rt, t.id, { kind: 'agent', sessionId: topic.alpha.id, handle: 'alpha', text: 'A question in the topic?' });
  arrange.setItem(topic.rt, t.id, asked.id, { at: topic.at + 1000 });
  await look(topic.rt, topic.at + MIN + 2000);
  assert.equal(topic.prompts.length, 0, 'a topic thread’s leaf isn’t the main composer’s');
});

test('an ask that throws is kept as failed; one cut off as Postbox closes is kept as nothing, to ask again', async (t) => {
  t.mock.method(console, 'error', () => {});
  const r = room(() => {
    throw new Error('the harness went away');
  });
  await look(r.rt, r.at + MIN + 1);
  assert.match(r.suggestion().failed, /the ask failed: the harness went away/);
  /** @type {any} */
  let closing;
  closing = room(undefined, () => {
    t.mock.getter(closing.rt, 'closing', () => true); // Postbox closes while the ask runs
    return { why: 'aborted' };
  });
  await look(closing.rt, closing.at + MIN + 1);
  assert.equal(closing.suggestion(), undefined);
});

test('a reply follows an agent’s finished message or valid block, or the stand-in’s line, and nothing else', () => {
  assert.equal(follows({ kind: 'agent' }), true);
  assert.equal(follows({ kind: 'agent', status: 'streaming' }), false);
  assert.equal(follows({ kind: 'block', valid: true }), true);
  assert.equal(follows({ kind: 'block', valid: false }), false);
  assert.equal(follows({ kind: 'system', variant: 'stand-in' }), true);
  assert.equal(follows({ kind: 'system', variant: 'wake' }), false);
  assert.equal(follows({ kind: 'user' }), false);
  assert.equal(follows({ kind: 'voice' }), false);
});

test('a throw past the ask, as keeping the suggestion fails, is said and handled, and the next look can ask again', async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  const r = room();
  t.mock.method(r.rt.threads, 'patch', () => {
    throw new Error('the store refused the write');
  });
  const [ask] = checkSuggestions(r.rt, r.at + MIN + 1);
  await ask; // resolves: nothing is left unhandled
  assert.match(String(logged.mock.calls.at(-1)?.arguments[0]), /couldn’t keep a suggestion for “T”: the store refused the write/);
  assert.equal(checkSuggestions(r.rt, r.at + MIN + 2).length, 1, 'the in-flight guard was let go');
});
