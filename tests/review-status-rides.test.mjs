// The owner’s ruling of 11 December 2026 (#2215): the person’s resolve or reopen of a review’s thread wakes no one, and
// rides the author’s next turn, whatever starts it: a message, an event, a command or a scheduled wake.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { formatMessage } from '../server/adapters/guide.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';

const draft = {
  id: 'plan',
  type: 'review',
  version: 1,
  title: 'plan.md',
  fallback: 'The plan',
  format: 'markdown',
  content: '# Plan\n\nWe index first.\nLast line.',
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** @param {(m: any) => any} [onDeliver] */
function setup(onDeliver = () => {}) {
  const store = new Store(null);
  /** @type {{ handle: string, message: any }[]} */
  const heard = [];
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register({
      name: 'mock',
      async folderFor() {},
      fork() {},
      async deliver(s, m) {
        heard.push({ handle: s.handle, message: m });
        await onDeliver(m);
      },
    }),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const personas = ['researcher', 'critic'].map((handle) => rt.createPersona({ handle }).id);
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: personas });
  const [mine, theirs] = ['researcher', 'critic'].map((h) => arrange.agentIn(rt, t.id, h));
  assert.equal(rt.toolsFor(mine.id).show_block({ block: draft }).ok, true);
  const item = () => store.items(t.id).find((i) => i.kind === 'block' && i.block.id === 'plan');
  const events = () => heard.filter((h) => h.handle === 'researcher' && h.message.kind === 'event');
  const settle = async () => {
    for (let i = 0; i < 200 && arrange.liveTurns(rt); i++) await sleep(5);
    await sleep(5);
  };
  return { rt, t, mine, theirs, item, heard, events, settle };
}

// The owner’s ruling: the person’s resolve or reopen rides the author’s next turn, whatever starts it.
for (const [starter, start] of /** @type {[string, (s: any) => void][]} */ ([
  ['the person’s message', (s) => s.rt.sendMessage(s.t.id, { text: '@researcher how is it going?' })],
  ['the person’s answer, an event', (s) => s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'comment', comments: [{ line: 3, text: 'And this.' }] }, 1)],
  [
    'a command, the request for a summary',
    (s) =>
      s.rt.delivery.send({
        sessionId: s.mine.id,
        threadId: s.t.id,
        source: 'command',
        text: 'Summarize',
        message: { kind: 'notice', text: 'Summarize this.', summary: true },
      }),
  ],
  [
    'a scheduled wake',
    (s) =>
      s.rt.delivery.send({ sessionId: s.mine.id, threadId: s.t.id, source: 'scheduled', text: 'Check back.', message: { kind: 'wake', note: 'Check back.' } }),
  ],
]))
  test(`#2215 the person’s resolve rides the author’s next turn when ${starter} starts it`, async () => {
    const s = setup();
    s.rt.toolsFor(s.theirs.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why first?' }] });
    await s.settle();
    s.rt.act(s.t.id, s.item().id, '@status', { threadId: 'critic-1', status: 'resolved' });
    await s.settle();
    const before = s.heard.length;
    start(s);
    await s.settle();
    const turn = s.heard.slice(before).find((h) => h.handle === 'researcher');
    assert.ok(turn, 'a turn started');
    assert.match(formatMessage(turn.message), /The person resolved critic-1 on your review “plan”/);
    assert.equal(s.rt.delivery.waiting(s.mine.id).length, 0, 'and it was delivered with it');
  });
