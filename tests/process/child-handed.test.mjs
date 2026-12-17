// A message that waits for an agent, handed to a temporary one (#2417, server/child-handed.mjs): it takes no turn of the
// agent’s, and its answer goes to who wrote it. The agent is woken only when there’s something for it to do.

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { git, sessionOf, setup, turnsOf, until } from './child-room.mjs';

/** @critic writes to @planner while it works, and @planner then hands the message over. @param {(c: any, r: any) => any} child @param {{ stop?: boolean }} [o] */
async function handed(child) {
  const r = setup();
  /** @type {any} */
  let said;
  let go = () => {};
  let began = false;
  r.play.planner.push(async (/** @type {any} */ c) => {
    began = true;
    await new Promise((done) => {
      go = () => done(undefined);
    });
    const [e] = r.rt.delivery.waiting(sessionOf(r, 'planner').id);
    said = await c.tools.start_agent({ task: 'Answer it from the code.', message: e.itemId });
    c.text('Handed over.');
  });
  r.play.critic.push(async (/** @type {any} */ c) => c.text('@planner which index does the search use?'));
  r.play.child.push((/** @type {any} */ c) => child(c, r));
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  await until(() => began, 'its turn');
  r.rt.sendMessage(r.t.id, { text: '@critic ask away' });
  await until(() => r.rt.delivery.waiting(sessionOf(r, 'planner').id).length, 'the question to wait');
  go();
  await until(() => said, 'the start');
  return { r, said, read: (/** @type {string} */ who) => turnsOf(r, who).map((x) => JSON.stringify(x.m)) };
}

test('#2417 a message handed over takes no turn of its agent’s: the answer goes to who wrote it, and its agent has a note', async () => {
  const { r, said, read } = await handed(async (c) => c.text('It uses the BM25 index.'));
  assert.equal(said.ok, true, said.message);
  assert.match(said.message, /Its answer goes to critic, not to you, unless it changes files or fails\./);
  await r.gone();
  await until(() => read('critic').some((m) => /BM25/.test(m)), 'the answer');
  assert.match(read('child')[0], /Answer it from the code\..*critic wrote.*which index does the search use\?/);
  assert.match(read('critic').at(-1) ?? '', /answered for planner what you wrote to it/);
  assert.equal(read('planner').length, 1, 'no turn for the question, nor for the answer');
  r.rt.sendMessage(r.t.id, { text: '@planner and now?' });
  await until(() => read('planner').length === 2, 'its next turn');
  assert.match(read('planner')[1], /answered critic for you.*BM25/);
});

test('#2426 files it left outside a branch are named to who asked, whose answer may speak of them, and to its agent', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  let brain = '';
  const { r, read } = await handed(async (c, room) => {
    brain = join(room.rt.home, '.gemini', 'antigravity-cli', 'brain', id);
    mkdirSync(join(brain, 'scratch'), { recursive: true });
    writeFileSync(join(brain, 'scratch', 'report.md'), 'x');
    c.saveState({ agySessionId: id });
    c.text('The report is in scratch/report.md.');
  });
  await r.gone();
  await until(() => read('critic').some((m) => /answered for planner/.test(m)), 'the answer');
  assert.ok(read('critic').at(-1)?.includes(`which Postbox keeps: ${brain}.`), read('critic').at(-1));
  assert.equal(read('planner').length, 1, 'its agent isn’t woken for it');
  r.rt.sendMessage(r.t.id, { text: '@planner and now?' });
  await until(() => read('planner').length === 2, 'its next turn');
  assert.ok(read('planner')[1].includes(`which Postbox keeps: ${brain}.`));
});

test('#2417 one that changes files, or fails, wakes its agent as any does, and who wrote hears from no one else', async () => {
  for (const child of [
    async (/** @type {any} */ c) => {
      writeFileSync(join(c.persona.folder, 'a.txt'), 'fixed\n');
      c.text('Fixed it.');
    },
    async () => {
      throw new Error('No such model.');
    },
  ]) {
    const { r, read } = await handed(child);
    await r.gone();
    await until(() => r.results().length === 1, 'its agent to hear');
    assert.match(r.results()[0], /critic hasn’t heard this, and still waits for an answer to the message you handed over \[it_[^\]]+\]/);
    assert.ok(!read('critic').some((m) => /answered for planner/.test(m)));
  }
});

/** What each start answers, as @planner hands over what waits for it. @param {any} r @param {(r: any) => Promise<any>} write @param {(ids: string[]) => string[]} which */
async function starts(r, write, which) {
  /** @type {any[]} */
  const said = [];
  let go = () => {};
  let began = false;
  r.play.planner.push(async (/** @type {any} */ c) => {
    began = true;
    await new Promise((done) => {
      go = () => done(undefined);
    });
    const waiting = r.rt.delivery.waiting(sessionOf(r, 'planner').id).map((/** @type {any} */ e) => e.itemId);
    said.push(...(await Promise.all(which(waiting).map((message) => c.tools.start_agent({ task: 'Answer it.', message })))));
    c.text('So.');
  });
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  await until(() => began, 'its turn');
  await write(r);
  await until(() => r.rt.delivery.waiting(sessionOf(r, 'planner').id).length, 'it to wait');
  go();
  await until(() => said.length, 'the answers');
  return said;
}

test('#2417 the person’s message, and one that doesn’t wait, can’t be handed over', async () => {
  const r = setup();
  const said = await starts(
    r,
    async () => r.rt.sendMessage(r.t.id, { text: '@planner and this' }),
    ([id]) => [id, 'it_none'],
  );
  assert.match(said[0].message, /The person wrote that to you, so answer it yourself/);
  assert.match(said[1].message, /No message it_none waits for you/);
  assert.equal(r.child(), undefined);
  assert.equal(r.rt.delivery.inbox(sessionOf(r, 'planner').id).at(-1).source, 'person');
});

test('#2417 nor can a temporary agent’s question: it would leave before the answer', async () => {
  const r = setup();
  let asked = false;
  r.play.critic.push(async (/** @type {any} */ c) => {
    await c.tools.start_agent({ task: 'Ask planner.' });
    c.text('On it.');
  });
  r.play.child.push(async (/** @type {any} */ c) => {
    asked = true;
    c.text('@planner which index?');
  });
  const said = await starts(
    r,
    async () => {
      r.rt.sendMessage(r.t.id, { text: '@critic start one' });
      await until(() => asked, 'its question');
    },
    ([id]) => [id],
  );
  assert.equal(said[0].ok, false);
  assert.match(said[0].message, /is a temporary agent that waits for your own answer/);
});

test('#2417 a message handed over twice at once starts one agent, and the other is told why not', async () => {
  const r = setup();
  r.play.critic.push(async (/** @type {any} */ c) => c.text('@planner which index?'));
  const said = await starts(
    r,
    async () => r.rt.sendMessage(r.t.id, { text: '@critic ask' }),
    ([id]) => [id, id],
  );
  assert.deepEqual(said.map((x) => x.ok).sort(), [false, true]);
  assert.match(said.find((x) => !x.ok).message, /No message it_[^ ]+ waits for you/);
  await r.gone();
  assert.equal(turnsOf(r, 'child').length, 1);
  assert.equal(git(r.folder, 'worktree', 'list').trim().split('\n').length, 1, 'and its folder went');
});
