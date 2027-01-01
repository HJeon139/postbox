// #2911: the stand-in finds the person’s words however many items followed them, at O(1) cost per look once indexed,
// ignores taken-back messages and stand-in answers, and works on rooms saved before the change with no upgrade step.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { Runtime } from '../server/runtime.mjs';
import { checkStandIn, setStandIn } from '../server/stand-in.mjs';
import { personAt } from '../server/stand-in-away.mjs';
import { newestWord } from '../server/stand-in-waits.mjs';
import { Store } from '../server/store.mjs';
import { isPersons, lastMarked, markedBelow } from '../shared/marked-items.mjs';
import { apply, emptyState } from '../shared/state.mjs';
import * as arrange from './arrange.mjs';
import { random } from './seeded-random.mjs';
import { ScriptedAdapter } from './side-threads-fixture.mjs';
import { HOUR, look, MIN, room } from './stand-in-fixture.mjs';
import { heldStore } from './stop-reply-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

/** Appends `count` agent replies to `threadId` through the store’s reducer, dated from `startAt`. */
function padReplies(rt, threadId, sessionId, count, startAt) {
  for (let i = 0; i < count; i++) {
    rt.store.emit('item.add', {
      threadId,
      item: { id: `it_pad_${threadId}_${i}_${startAt}`, kind: 'agent', sessionId, handle: 'alpha', text: `Reply ${i}.`, status: 'done', at: startAt + i },
    });
  }
}

/** A room with `count` agent replies between the person’s last word and a waiting choice card. */
function longRoom(count, opts = {}) {
  const r = room(opts);
  arrange.setItem(r.rt, r.t.id, r.card.id, { answered: true });
  const askedAt = r.at - 10 * MIN;
  padReplies(r.rt, r.t.id, r.alpha.id, count, askedAt + 1);
  const cardAt = askedAt + count + 1000;
  const waiting = r.another(r.alpha, 'Which store next?', cardAt);
  return { ...r, waiting, cardAt, askedAt };
}

/** Saves a long room to `dir` and closes its store, simulating a room from before this change. */
async function saveLongRoom(dir, base) {
  const store = await new Store(dir).load();
  try {
    const rt = new Runtime({
      store,
      adapters: new AdapterRegistry().register(new ScriptedAdapter()),
      config: { origin: 'http://127.0.0.1:1', imageOrigins: [] },
    });
    store.emit('project', { id: 'p1', name: 'P', folder: dir });
    const a = rt.createPersona({ handle: 'alpha' });
    const t = rt.createThread({ projectId: 'p1', title: 'Saved', personaIds: [a.id] });
    setStandIn(rt, t.id, true);
    const [alpha] = arrange.sessionsIn(rt, t.id);
    const asked = arrange.post(rt, t.id, { kind: 'user', text: 'Ship SQLite first.' });
    arrange.setItem(rt, t.id, asked.id, { at: base });
    padReplies(rt, t.id, alpha.id, 1500, base + 1);
    const card = arrange.post(rt, t.id, {
      kind: 'block',
      sessionId: alpha.id,
      handle: 'alpha',
      valid: true,
      block: { id: 'db', type: 'choice', version: 1, prompt: 'Store?', fallback: 'Store?', options: [{ id: 'b', label: 'SQLite' }] },
    });
    const cardAt = base + 2000;
    arrange.setItem(rt, t.id, card.id, { at: cardAt });
    arrange.setSession(rt, alpha.id, { needs: { kind: 'block', itemId: card.id, text: 'Store?' }, state: 'needs' });
    await store.flush();
    return { threadId: t.id, cardId: card.id, cardAt };
  } finally {
    await store.close();
  }
}

test('#2911 a waiting card thousands of items after the person’s last word is still answered with their newest words', async () => {
  const r = longRoom(2000, { said: 'Prefer SQLite for local state.' });
  await look(r.rt, r.cardAt + 2 * HOUR);
  assert.equal(r.prompts.length, 1, 'the stand-in asked the model');
  assert.match(r.prompts[0], /The person wrote: Prefer SQLite for local state\./, 'the model read the person’s newest words');
  assert.equal(r.records()[0]?.outcome, 'answered');
  assert.equal(r.rt.store.pending.item(r.t.id, r.waiting.id).answered, true);
});

test('#2911 a long room with many person words sends the newest 40, including topic threads and other conversations', async () => {
  const r = room({ said: 'Initial word 0.' });
  arrange.setItem(r.rt, r.t.id, r.card.id, { answered: true });
  const base = r.at - 20 * MIN;
  arrange.setItem(r.rt, r.t.id, r.asked.id, { at: base });
  for (let i = 1; i <= 45; i++) {
    const it = arrange.post(r.rt, r.t.id, { kind: 'user', text: `Decision ${i}.` });
    arrange.setItem(r.rt, r.t.id, it.id, { at: base + i * 100 });
    padReplies(r.rt, r.t.id, r.alpha.id, 15, base + i * 100 + 1);
  }
  const topic = arrange.putThread(r.rt, {
    id: 'th_topic_2911',
    projectId: 'p1',
    title: 'Topic',
    kind: 'topic',
    parentId: r.t.id,
    members: [],
    queue: [],
    hops: 0,
    createdAt: base,
  });
  const topicWord = arrange.post(r.rt, topic.id, { kind: 'user', text: 'Topic rule: keep it minimal.' });
  arrange.setItem(r.rt, topic.id, topicWord.id, { at: base + 5000 });
  padReplies(r.rt, topic.id, r.alpha.id, 700, base + 5001);
  padReplies(r.rt, r.t.id, r.alpha.id, 1500, base + 6000);
  const cardAt = base + 9000;
  r.another(r.alpha, 'Which format?', cardAt);

  await look(r.rt, cardAt + 2 * HOUR);
  assert.equal(r.prompts.length, 1);
  assert.match(r.prompts[0], /Topic rule: keep it minimal\./, 'found the topic thread’s word past 700 replies');
  assert.match(r.prompts[0], /Decision 45\./, 'kept the newest word past 1,500 replies');
  assert.match(r.prompts[0], /Decision 7\./, 'kept the 40th newest word across the room');
  assert.doesNotMatch(r.prompts[0], /Initial word 0\./, 'older words past the newest 40 are left out');
  assert.doesNotMatch(r.prompts[0], /Decision 6\./, 'capped at 40 examples');

  const room2 = longRoom(1200, { said: 'Only one word here.' });
  const other = room2.rt.createThread({ projectId: 'p1', title: 'Sibling', personaIds: [room2.a.id] });
  const sibWord = arrange.post(room2.rt, other.id, { kind: 'user', text: 'Sibling rule: zero deps.' });
  arrange.setItem(room2.rt, other.id, sibWord.id, { at: room2.askedAt - 5000 });
  padReplies(room2.rt, other.id, room2.alpha.id, 700, room2.askedAt - 4999);
  await look(room2.rt, room2.cardAt + 2 * HOUR);
  assert.match(room2.prompts[0], /Sibling rule: zero deps\./, 'read sibling conversation’s word past 700 replies');
});

test('#2911 a taken-back message and stand-in answer don’t count; the person’s own answer still counts past 1,500 items', async () => {
  const r = longRoom(1500, { said: 'Original instruction.' });
  const takenBack = arrange.post(r.rt, r.t.id, { kind: 'user', text: 'Retracted note.' });
  arrange.setItem(r.rt, r.t.id, takenBack.id, { removed: true, at: r.cardAt + MIN });
  const standInVoice = arrange.post(r.rt, r.t.id, { kind: 'voice', text: 'Stand-in, for you: SQLite', standIn: true });
  arrange.setItem(r.rt, r.t.id, standInVoice.id, { at: r.cardAt + 2 * MIN });

  await look(r.rt, r.cardAt + 2 * HOUR);
  assert.equal(r.records()[0]?.outcome, 'answered', 'fell back to the original instruction past 1,500 items');
  assert.match(r.prompts[0], /Original instruction\./);
  assert.doesNotMatch(r.prompts[0], /Retracted note\./, 'taken-back message never enters examples');
  assert.doesNotMatch(r.prompts[0], /Stand-in, for you: SQLite/, 'stand-in answer never enters examples');

  // When the only person message is taken back, the wait is held.
  const empty = longRoom(1200, { said: 'Only word.' });
  arrange.setItem(empty.rt, empty.t.id, empty.asked.id, { removed: true });
  await look(empty.rt, empty.cardAt + 2 * HOUR);
  assert.equal(empty.prompts.length, 0);
  assert.equal(empty.records()[0]?.outcome, 'held');
  assert.match(empty.records()[0]?.why, /person’s words weren’t found/);
  assert.doesNotMatch(empty.records()[0]?.why, /500/);

  // The person’s own card answer (kind: 'voice', not standIn) still counts when 1,500 items follow it.
  const voiceOnly = room({ said: 'Removed.' });
  arrange.setItem(voiceOnly.rt, voiceOnly.t.id, voiceOnly.asked.id, { removed: true });
  arrange.setItem(voiceOnly.rt, voiceOnly.t.id, voiceOnly.card.id, { answered: true });
  const answer = arrange.post(voiceOnly.rt, voiceOnly.t.id, { kind: 'voice', text: 'Chose SQLite.' });
  arrange.setItem(voiceOnly.rt, voiceOnly.t.id, answer.id, { at: voiceOnly.at - 10 * MIN });
  padReplies(voiceOnly.rt, voiceOnly.t.id, voiceOnly.alpha.id, 1500, voiceOnly.at - 9 * MIN);
  const cardAt = voiceOnly.at;
  voiceOnly.another(voiceOnly.alpha, 'Next choice?', cardAt);
  await look(voiceOnly.rt, cardAt + 2 * HOUR);
  assert.equal(voiceOnly.records()[0]?.outcome, 'answered');
  assert.match(voiceOnly.prompts[0], /Chose SQLite\./);
});

test('#2911 a look costs the same number of item reads whether 1,000 or 10,000 items follow the person’s last word', async () => {
  const counts = [];
  for (const n of [1000, 10_000]) {
    const r = longRoom(n, { said: 'Keep going.', answer: () => ({ decision: 'leave', why: 'Check look cost.' }) });
    const reads = { n: 0 };
    r.rt.store.state.items[r.t.id] = new Proxy(r.rt.store.state.items[r.t.id], {
      get(list, key) {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads.n++;
        return Reflect.get(list, key);
      },
    });
    // First look builds the list’s indexes once, as a live room does; then measure a full look that reads and asks.
    await Promise.all(checkStandIn(r.rt, r.cardAt + 2 * HOUR, { after: HOUR }));
    assert.equal(r.records()[0]?.outcome, 'left', `warmed at ${n} items`);
    const nextAt = r.cardAt + 3 * HOUR;
    r.another(r.beta, 'Second card?', nextAt);
    reads.n = 0;
    await Promise.all(checkStandIn(r.rt, nextAt + 2 * HOUR, { after: HOUR }));
    assert.equal(r.records()[1]?.outcome, 'left', `asked second card at ${n} items`);
    assert.match(r.prompts[1], /Keep going\./);
    counts.push(reads.n);
  }
  assert.equal(counts[0], counts[1], `reads should not grow with room length: 1,000=${counts[0]}, 10,000=${counts[1]}`);
  assert.ok(counts[1] <= 80, `look read ${counts[1]} items out of 10,000`);
});

test('#2911 rooms saved before this change work after restart with no upgrade step, and personAt still finds their word', async () => {
  const dir = tempDir('pb-stand-in-upgrade-');
  const base = Date.now() - 4 * HOUR;
  const saved = await saveLongRoom(dir, base);

  const store = await new Store(dir).load();
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register(new ScriptedAdapter()),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [] },
  });
  try {
    const prompts = [];
    rt.adapters.models = /** @type {any} */ ({
      list: async () => ({ models: ['claude-opus-5-5'] }),
      tries: {
        ask: async (/** @type {any[]} */ ...args) => {
          prompts.push(args[3].prompt);
          return {
            text: JSON.stringify({
              decision: 'answer',
              selected: ['b'],
              why: 'They asked for SQLite.',
              evidence: ['Ship SQLite first.'],
              intent: { judgment: 'none', why: 'Nothing holds it.' },
            }),
          };
        },
      },
    });
    assert.equal(personAt(rt), base, 'away leaf finds the person’s word past 1,500 replies after restart');
    await Promise.all(checkStandIn(rt, base + 30 * MIN, { after: HOUR }));
    assert.equal(prompts.length, 0, 'not away within the hour');
    await look(rt, saved.cardAt + 2 * HOUR);
    assert.equal(prompts.length, 1);
    assert.match(prompts[0], /Ship SQLite first\./);
    assert.equal(rt.store.pending.item(saved.threadId, saved.cardId).answered, true);
  } finally {
    await store.close();
  }
});

test('#2911 behind a held commit, taking back or adding a person message updates newestWord immediately', async () => {
  const h = await heldStore();
  const store = h.store;
  try {
    store.emit('item.add', { threadId: 't1', item: { id: 'it_u1', kind: 'user', text: 'First.', at: 100 } });
    for (let i = 0; i < 600; i++) store.emit('item.add', { threadId: 't1', item: { id: `it_a${i}`, kind: 'agent', text: 'ok', at: 200 + i } });
    store.emit('item.add', { threadId: 't1', item: { id: 'it_u2', kind: 'user', text: 'Second.', at: 1000 } });
    await store.flush();
    assert.equal(newestWord(store.pending.items('t1')).at, 1000);

    h.hold();
    const commit = store.commit([{ type: 'settings', data: { theme: 'system' } }]);
    await h.atSync;
    store.emit('item.patch', { threadId: 't1', id: 'it_u2', patch: { removed: true } });
    assert.equal(newestWord(store.pending.items('t1')).at, 100, 'falls back past 600 replies behind a held commit');
    store.emit('item.add', { threadId: 't1', item: { id: 'it_u3', kind: 'user', text: 'Third.', at: 2000 } });
    assert.equal(newestWord(store.pending.items('t1')).at, 2000, 'sees new message behind a held commit');
    h.release();
    await commit;
    await store.flush();
    assert.equal(newestWord(store.pending.items('t1')).at, 2000);
  } finally {
    h.release();
    await store.close();
  }
});

/** Randomized reducer stream checking `lastMarked` and `markedBelow` for `persons` against a full scan. */
function checkStream(seed, steps) {
  const s = emptyState();
  const rand = random(seed);
  let next = 0;
  const verify = () => {
    const list = s.items.t1 ?? [];
    const expected = list.filter(isPersons);
    assert.equal(lastMarked(list, 'persons'), expected.at(-1), `seed ${seed} lastMarked`);
    const got = markedBelow(list, 'persons', list.length, 0, 40).at.map((p) => list[p]);
    assert.deepEqual(got, expected.slice(-40).reverse(), `seed ${seed} markedBelow`);
  };
  for (let k = 0; k < steps; k++) {
    const list = s.items.t1 ?? [];
    const pick = list[rand(Math.max(list.length, 1))]?.id;
    const op = list.length ? rand(7) : 0;
    if (op === 0 || op === 1) {
      const kind = ['user', 'voice', 'agent'][rand(3)];
      const extra = {};
      if (kind === 'voice' && rand(2)) extra.standIn = true;
      else if (rand(5) === 0) extra.removed = true;
      apply(s, 'item.add', { threadId: 't1', item: { id: `it_${next++}`, kind, at: next, ...extra } });
    } else if (op === 2) {
      const removed = [false, true, { at: k }][rand(3)];
      apply(s, 'item.patch', { threadId: 't1', id: pick, patch: { removed } });
    } else if (op === 3) apply(s, 'item.patch', { threadId: 't1', id: pick, patch: { standIn: Boolean(rand(2)) } });
    else if (op === 4) apply(s, 'item.patch', { threadId: 't1', id: pick, patch: { text: `t${k}` } });
    else if (op === 5) apply(s, 'item.move', { threadId: 't1', id: pick, stub: { id: `st_${next++}`, kind: 'moved', itemId: pick }, patch: {} });
    else s.items.t1 = [...list];
    if (rand(2)) verify();
  }
  verify();
}

test('#2911 persons index matches a full scan across adds, removed/standIn patches, moves and loads', () => {
  for (let seed = 1; seed <= 200; seed++) checkStream(seed, 80);
});
