// #2531, the owner’s ruling “Quiet, but tell the sender”: a turn only other agents’ @-mentions woke, that does no work
// and writes nothing, ends quietly for the person (empty-reply-silent.test.mjs), and each agent whose mention woke it
// hears so at its own next turn, so a task handed by @-mention and dropped still reaches an agent that can act on it.
// Hearing so wakes no one, and the sender’s answer to it wakes the quiet agent only if it @-mentions it again.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tellSenders } from '../server/empty-reply.mjs';
import * as arrange from './arrange.mjs';
import { settle, setup } from './blocks-fixture.mjs';

const TOLD = /@critic ended its turn without a reply to your mention \(“@critic please check the numbers and report\.”\)/;

/** critic asks researcher; researcher hands critic a task by @-mention; critic ends its turn with only a thought. */
async function droppedTask() {
  const f = setup();
  const other = f.rt.createPersona({ handle: 'researcher' });
  f.rt.ensureSession(f.t.id, other.id);
  const critic = arrange.agentIn(f.rt, f.t.id, 'critic');
  const researcher = arrange.agentIn(f.rt, f.t.id, 'researcher');
  f.adapter.next.push(async (c) => c.text('Over to you. @researcher what changed?'));
  f.adapter.next.push(async (c) => c.text('@critic please check the numbers and report.'));
  f.adapter.next.push(async (c) => c.activity({ id: 'th1', label: 'Nothing to do', state: 'done', kind: 'thought' }));
  f.rt.sendMessage(f.t.id, { text: '@critic review the figure update' });
  await settle(f.rt);
  const turns = (/** @type {any} */ se) => f.adapter.calls.filter((x) => x.sessionId === se.id);
  return { ...f, critic, researcher, turns };
}

test('#2531: the agent whose @-mention woke a turn that ended quietly is told at its next turn', async () => {
  const f = await droppedTask();
  assert.match((f.store.state.sessions[f.researcher.id].context ?? []).join(' | '), TOLD, 'it waits for researcher’s next turn');
  f.adapter.next.push(async (c) => c.text('Done for today.'));
  f.rt.sendMessage(f.t.id, { text: '@researcher anything left?' });
  await settle(f.rt);
  const next = f.turns(f.researcher).at(-1);
  assert.match((next.message.context ?? []).join(' | '), TOLD, 'researcher’s next turn reads it');
  assert.ok(!(f.store.state.sessions[f.researcher.id].context ?? []).some((c) => TOLD.test(c)), 'once');
});

test('#2531: telling the sender wakes no one, and the person sees no failure', async () => {
  const f = await droppedTask();
  assert.equal(f.turns(f.researcher).length, 1, 'researcher isn’t woken to hear it');
  assert.equal(f.turns(f.critic).length, 2, 'nor critic again');
  assert.deepEqual(
    f.store.items(f.t.id).filter((i) => i.status === 'failed'),
    [],
    'no failed reply',
  );
  for (const se of [f.critic, f.researcher]) assert.equal(f.store.state.sessions[se.id].needs ?? null, null, `${se.handle} doesn’t need the person`);
  assert.ok(!(f.store.state.sessions[f.critic.id].context ?? []).some((c) => /ended .*without a reply/.test(c)), 'critic isn’t told its reply was lost');
});

test('#2531: the sender’s answer to the notice wakes the quiet agent only if it @-mentions it again', async () => {
  const f = await droppedTask();
  f.adapter.next.push(async (c) => c.text('Noted, critic had nothing to add.'));
  f.rt.sendMessage(f.t.id, { text: '@researcher anything left?' });
  await settle(f.rt);
  assert.equal(f.turns(f.critic).length, 2, 'words that don’t name critic don’t wake it');
  f.adapter.next.push(async (c) => c.text('@critic you missed my ask: please check the numbers.'));
  f.adapter.next.push(async (c) => c.text('Checked: they hold.'));
  f.rt.sendMessage(f.t.id, { text: '@researcher follow up with critic' });
  await settle(f.rt);
  const woke = f.turns(f.critic)[2];
  assert.ok(woke && JSON.stringify(woke.parts).includes('you missed my ask'), 'a new @-mention wakes it, as every mention does');
});

test('#2531: a turn the person’s @-mention woke that ends with nothing still fails, and no agent is told', async () => {
  const f = setup();
  f.adapter.next.push(async (c) => c.activity({ id: 'th1', label: 'Nothing to do', state: 'done', kind: 'thought' }));
  f.rt.sendMessage(f.t.id, { text: '@critic review the figure update' });
  await settle(f.rt);
  const critic = arrange.agentIn(f.rt, f.t.id, 'critic');
  assert.equal(f.store.state.sessions[critic.id].needs?.kind, 'failed', 'the person asked, so silence is a dropped reply');
  assert.ok(!Object.values(f.store.state.sessions).some((se) => (se.context ?? []).some((c) => /without a reply to your mention/.test(c))));
});

test('#2531: only agents in the room whose own @-mention woke the turn are told, each once: not a reply that came back, nor itself', () => {
  const room = ['researcher', 'gamma', 'critic'].map((handle) => ({ id: `se-${handle}`, handle }));
  room.push({ id: 'se-old', handle: 'old', retiredFork: true });
  const { rt, told } = parts(room);
  const mention = (from, extra = {}) => ({ source: 'mention', from, threadId: 't', itemId: 'i', ...extra });
  const entries = [
    mention('researcher', { bounce: true }),
    mention('gamma'),
    mention('gamma'),
    mention('critic'),
    mention('old'),
    mention('gone'),
    { source: 'notice' },
  ];
  tellSenders(rt, room[2], { threadId: 't', asked: { message: { entries } } });
  assert.deepEqual(
    told.map(([id]) => id),
    ['se-gamma'],
  );
});

/** A runtime of the parts tellSenders reads: the room’s sessions, their personas, and the mention’s item, if any. */
function parts(room, personas = {}, item = { text: 'check it' }) {
  const told = [];
  const rt = {
    threads: { conversationToWrite: (/** @type {string} */ id) => id },
    sessions: { pendingIn: () => room, tell: (/** @type {string} */ id, /** @type {string} */ text) => told.push([id, text]) },
    store: {
      pending: {
        item: (/** @type {string} */ _t, /** @type {string} */ id) => (id ? item : undefined),
        persona: (/** @type {string} */ id) => personas[id],
        session: (/** @type {string} */ id) => room.find((x) => x.id === id),
      },
    },
  };
  return { rt, told };
}

test('#2531: a temporary agent’s mention tells its parent, naming it, since the child closes as its turn ends', () => {
  // A child that sent the mention ends its own turn and closes as done (child-close.mjs, settleChild), so a line in its
  // context would never be read. Its parent hears, at the turn the child’s result brings.
  const room = [
    { id: 'se-lead', handle: 'lead', personaId: 'p-lead' },
    { id: 'se-kid', handle: 'scout-1', personaId: 'p-kid' },
    { id: 'se-critic', handle: 'critic', personaId: 'p-critic' },
  ];
  const { rt, told } = parts(room, { 'p-kid': { child: { by: 'se-lead' } } });
  const entries = [{ source: 'mention', from: 'scout-1', threadId: 't', itemId: 'i' }];
  tellSenders(rt, room[2], { threadId: 't', asked: { message: { entries } } });
  assert.deepEqual(told, [
    ['se-lead', '@critic ended its turn without a reply to @scout-1’s mention (“check it”). If it asked for something, mention @critic again.'],
  ]);
});

test('#2531: a mention queued as text, with no item, is quoted from its text', () => {
  const room = [
    { id: 'se-lead', handle: 'lead' },
    { id: 'se-critic', handle: 'critic' },
  ];
  const { rt, told } = parts(room, {}, null);
  const entries = [{ source: 'mention', from: 'lead', threadId: 't', text: 'please check the numbers' }];
  tellSenders(rt, room[1], { threadId: 't', asked: { message: { entries } } });
  assert.match(told[0]?.[1] ?? '', /your mention \(“please check the numbers”\)/);
});

test('#2531: an @all whose agents all end quietly tells no one, and an earlier notice survives', async () => {
  // @all is a broadcast, not a task, and its line already asks each agent to react with end: true if it only tells
  // (room-mentions.mjs, toEveryAgent). 21 quiet answers would fill the sender’s 20 notices and push out the rest.
  const f = setup();
  const critic = arrange.agentIn(f.rt, f.t.id, 'critic');
  for (let i = 0; i < 21; i++) f.rt.ensureSession(f.t.id, f.rt.createPersona({ handle: `w${i}` }).id);
  f.adapter.next.push(async (c) => {
    f.rt.sessions.tell(critic.id, 'An earlier notice.');
    c.text('@all the build is green.');
  });
  for (let i = 0; i < 21; i++) f.adapter.next.push(async (c) => c.activity({ id: 'th1', label: 'Nothing to do', state: 'done', kind: 'thought' }));
  f.rt.sendMessage(f.t.id, { text: '@critic tell everyone the build is green' });
  await settle(f.rt);
  assert.equal(f.adapter.calls.length, 22, 'every agent was woken');
  const context = f.store.state.sessions[critic.id].context ?? [];
  assert.ok(!context.some((c) => /without a reply/.test(c)), context.join(' | '));
  assert.ok(
    context.some((c) => c.includes('An earlier notice.')),
    'the earlier notice is still there',
  );
});

test('#2531: a turn an agent’s mention woke that fails with an error tells its sender nothing', async () => {
  const f = setup();
  const other = f.rt.createPersona({ handle: 'researcher' });
  f.rt.ensureSession(f.t.id, other.id);
  const researcher = arrange.agentIn(f.rt, f.t.id, 'researcher');
  f.adapter.next.push(async (c) => c.text('Over to you. @researcher what changed?'));
  f.adapter.next.push(async (c) => c.text('@critic please check the numbers and report.'));
  f.adapter.next.push(async () => {
    throw new Error('The backend crashed.');
  });
  f.rt.sendMessage(f.t.id, { text: '@critic review the figure update' });
  await settle(f.rt);
  const critic = arrange.agentIn(f.rt, f.t.id, 'critic');
  assert.equal(f.store.state.sessions[critic.id].needs?.kind, 'failed', 'the failure is the person’s, as before');
  assert.ok(!(f.store.state.sessions[researcher.id].context ?? []).some((c) => /without a reply to your mention/.test(c)));
});

test('#2531: a temporary agent’s mention of its own parent, which ends quietly, tells no one', () => {
  const room = [
    { id: 'se-lead', handle: 'lead', personaId: 'p-lead' },
    { id: 'se-kid', handle: 'scout-1', personaId: 'p-kid' },
  ];
  const { rt, told } = parts(room, { 'p-kid': { child: { by: 'se-lead' } } });
  const entries = [{ source: 'mention', from: 'scout-1', threadId: 't', itemId: 'i' }];
  tellSenders(rt, room[0], { threadId: 't', asked: { message: { entries } } });
  assert.deepEqual(told, []);
});
