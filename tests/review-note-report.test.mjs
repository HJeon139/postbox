// #2824: once the private note goes out, the author owes the person a report. In two paid rooms the reviewer answered
// “ready to merge”, the author reacted ✅ to it with `end` and then wrote its report, which was dropped: the person saw
// only the report from before the fix. A reaction doesn’t end the turn until the report is written.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../server/store.mjs';
import { ready, room, verdict } from './review-note-fixture.mjs';
import { settle } from './side-threads-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const REPORT = 'Final commit abcdef1: beta reran the review’s cases on it and they pass. Ready to merge.';
const HELD = /haven’t reported to the person/;
const ENDS = /Your turn ends here/;

const from = (f, handle) => f.store.items(f.t.id).filter((x) => x.kind === 'agent' && x.handle === handle && x.text);
const lastFrom = (f, handle) => from(f, handle).at(-1);

/** The author reacts ✅ with `end` to beta’s answer, then writes its report. @param {string[]} told */
const reactThenReport = (f, told) => async (/** @type {any} */ c) => {
  told.push(c.tools.react({ id: lastFrom(f, 'beta').id, emoji: '✅', end: true }).message);
  c.text(REPORT);
};

const noteOf = (f) => f.rt.delivery.inbox(f.alpha.id).find((e) => e.source === 'check');

/** The note goes out, alpha asks beta, and beta answers “ready to merge”; then alpha’s turn runs `last`. */
async function toReady(f, last) {
  f.adapter.next.push(
    ready,
    async (c) => c.text('@beta please rerun your cases on abcdef1.'),
    async (c) => c.text('Reran the cases on abcdef1, the final commit: ready to merge.'),
    last,
  );
  f.send();
  await settle(f.rt);
  assert.equal(f.asks.length, 1, 'the note went out once');
}

async function run(f, ...steps) {
  f.adapter.next.push(...steps);
  await settle(f.rt);
}

test('the order from the rooms: note, ask beta, beta answers, ✅ with end, then the report, which is posted', async () => {
  const f = room();
  const told = [];
  await toReady(f, reactThenReport(f, told));
  assert.match(told[0], HELD);
  assert.equal(lastFrom(f, 'alpha').text, REPORT);
  assert.ok(noteOf(f).reported);
  // Reported, so the next ending reaction ends the turn as before.
  await run(f, async (c) => c.text('@alpha thanks, merging it.'), reactThenReport(f, told));
  f.rt.sendMessage(f.t.id, { text: '@beta anything left?' });
  await settle(f.rt);
  assert.match(told[1], ENDS);
});

test('a restart between the note and the ✅ still holds the turn for the report', async () => {
  const dir = tempDir('note-report-');
  const f = room({ store: await new Store(dir).load() });
  f.adapter.next.push(ready, async (c) => c.text('@beta please rerun your cases on abcdef1.'));
  f.send();
  await settle(f.rt);
  assert.equal(f.asks.length, 1);
  await f.store.close();
  const again = room({ store: await new Store(dir).load() });
  try {
    const told = [];
    await run(again, async (c) => c.text('@alpha reran the cases on abcdef1, the final commit: ready to merge.'), reactThenReport(again, told));
    again.rt.sendMessage(again.t.id, { text: '@beta did the check finish?' });
    await settle(again.rt);
    assert.match(told[0], HELD);
    assert.equal(lastFrom(again, 'alpha').text, REPORT);
    assert.ok(noteOf(again).reported, 'a report that also goes back to beta still reached the person');
  } finally {
    await again.store.close();
  }
});

test('an agent that got no note still ends its turn on a reaction', async () => {
  const f = room({ answer: async () => verdict({ otherChecked: true }) });
  await f.finish();
  assert.equal(f.asks.length, 1);
  const told = [];
  f.adapter.next.push(async (c) => c.text('@alpha reran the cases on abcdef1: ready to merge.'), reactThenReport(f, told));
  f.rt.sendMessage(f.t.id, { text: '@beta check alpha’s commit, please.' });
  await settle(f.rt);
  assert.match(told[0], ENDS);
  assert.notEqual(lastFrom(f, 'alpha').text, REPORT);
});

test('a report written before the ending reaction is the report: the reaction ends the turn', async () => {
  const f = room();
  const told = [];
  await toReady(f, async (c) => {
    c.text(REPORT);
    told.push(c.tools.react({ id: lastFrom(f, 'beta').id, emoji: '✅', end: true }).message);
    c.text('I reacted and am not replying.');
  });
  assert.match(told[0], ENDS);
  assert.equal(lastFrom(f, 'alpha').text, REPORT);
  assert.ok(noteOf(f).reported);
});

test('a line before a look isn’t the report: the reaction after the look is held', async () => {
  const f = room();
  const told = [];
  await toReady(f, async (c) => {
    c.text('Let me read what beta found.');
    c.tools.read_message({ id: lastFrom(f, 'beta').id });
    told.push(c.tools.react({ id: lastFrom(f, 'beta').id, emoji: '✅', end: true }).message);
    c.text(REPORT);
  });
  assert.match(told[0], HELD);
  assert.ok(lastFrom(f, 'alpha').text.endsWith(REPORT), 'the report after the held reaction is posted');
});

test('with the person’s message and beta’s answer in one turn, a reaction to beta’s is held for the report', async () => {
  const f = room();
  f.adapter.next.push(
    ready,
    async (c) => c.text('@beta please rerun your cases on abcdef1.'),
    async (c) => c.text('ok'),
    async () => {},
  );
  f.send();
  await settle(f.rt);
  const asked = f.rt.sendMessage(f.t.id, { text: '@beta anything else?' });
  await settle(f.rt);
  const answer = f.store.items(f.t.id).findLast((x) => x.kind === 'agent' && x.handle === 'beta');
  const person = f.store.items(f.t.id).findLast((x) => x.kind === 'user');
  assert.ok(asked && answer && person);
  const send = (e) => f.rt.delivery.send({ sessionId: f.alpha.id, threadId: f.t.id, ...e }, { wake: false });
  send({ source: 'person', itemId: person.id, from: 'you' });
  send({ source: 'mention', itemId: answer.id, from: 'beta' });
  const told = [];
  f.adapter.next.push(async (c) => {
    told.push(c.tools.react({ id: answer.id, emoji: '✅', end: true }).message);
    c.text(REPORT);
  });
  f.rt.delivery.wake(f.alpha.id);
  await settle(f.rt);
  assert.match(told[0], HELD);
  assert.equal(lastFrom(f, 'alpha').text, REPORT);
});

test('a line before a step and a progress block isn’t the report: the reaction after them is held', async () => {
  const f = room();
  const told = [];
  await toReady(f, async (c) => {
    c.text('Let me rerun the tests.');
    c.activity({ id: 'run-1', label: 'npm test', state: 'running' });
    c.activity({ id: 'run-1', label: 'npm test', state: 'done' });
    const body = 'Tests rerun on abcdef1.';
    c.tools.show_block({ block: { version: 1, id: 'p1', type: 'progress', steps: [{ id: 's', label: body, state: 'done' }], fallback: body } });
    told.push(c.tools.react({ id: lastFrom(f, 'beta').id, emoji: '✅', end: true }).message);
    c.text(REPORT);
  });
  assert.match(told[0], HELD);
  assert.ok(lastFrom(f, 'alpha').text.endsWith(REPORT));
  assert.ok(noteOf(f).reported);
});

test('a report that @-mentions the reviewer is held at the reaction and doesn’t settle the note; one without the @ does', async () => {
  const f = room();
  const told = [];
  await toReady(f, async (c) => {
    c.text('Final commit abcdef1: @beta reran the cases.');
    // A harness reports the call before Postbox answers it; the scripted adapter doesn’t on its own.
    c.toolUse({ id: 'react-1', name: 'mcp__postbox__react', input: {} });
    told.push(c.tools.react({ id: lastFrom(f, 'beta').id, emoji: '✅', end: true }).message);
    c.tools.read_message({ id: lastFrom(f, 'beta').id });
    c.text(REPORT);
  });
  assert.match(told[0], HELD);
  assert.match(told[0], /without @/);
  assert.ok(noteOf(f).reported, 'the report after it, naming no agent, settles the note');
});

test('a report before a reaction to the person’s own question settles the note', async () => {
  const f = room();
  const told = [];
  f.adapter.next.push(
    ready,
    async (c) => c.text('@beta please rerun your cases on abcdef1.'),
    async (c) => c.text('ok'),
    async () => {},
  );
  f.send();
  await settle(f.rt);
  assert.ok(!noteOf(f).reported);
  f.adapter.next.push(async (c) => {
    c.text(REPORT);
    const asked = f.store.items(f.t.id).findLast((x) => x.kind === 'user');
    told.push(c.tools.react({ id: asked.id, emoji: '✅', end: true }).message);
  });
  f.rt.sendMessage(f.t.id, { text: '@alpha where does it stand?' });
  await settle(f.rt);
  assert.match(told[0], ENDS);
  assert.ok(noteOf(f).reported);
});

// A Stop closes the turn before its end is raised; an abort the adapter ends with, as when Postbox can’t save
// (store-outage.mjs), reaches the end with the error, and a failed turn never does.
for (const [how, end] of [
  ['the person stopped', (f) => f.rt.stop(f.alpha.id, { by: 'you' })],
  [
    'ended on an abort',
    () => {
      throw Object.assign(new Error('Postbox couldn’t save.'), { name: 'AbortError' });
    },
  ],
  [
    'failed',
    () => {
      throw new Error('failed');
    },
  ],
]) {
  test(`a turn that ${how} isn’t the report, though its words were posted`, async () => {
    const f = room();
    await toReady(f, async (c) => {
      c.text(REPORT);
      end(f);
    });
    assert.ok(lastFrom(f, 'alpha').text.includes(REPORT));
    assert.ok(!noteOf(f).reported);
  });
}

test('a reaction to the person’s own question, answered by a card, isn’t held for the note', async () => {
  const f = room();
  const told = [];
  f.adapter.next.push(
    ready,
    async (c) => c.text('@beta please rerun your cases on abcdef1.'),
    async (c) => c.text('ok'),
    async () => {},
  );
  f.send();
  await settle(f.rt);
  f.adapter.next.push(async (c) => {
    const asked = f.store.items(f.t.id).findLast((x) => x.kind === 'user');
    c.tools.show_block({ block: { version: 1, id: 'where', type: 'card', title: 'Where it stands', body: REPORT, fallback: REPORT } });
    told.push(c.tools.react({ id: asked.id, emoji: '✅', end: true }).message);
  });
  f.rt.sendMessage(f.t.id, { text: '@alpha where does it stand?' });
  await settle(f.rt);
  assert.match(told[0], ENDS);
});
