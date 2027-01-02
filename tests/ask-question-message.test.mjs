// #1975: an agent waiting on its own AskUserQuestion card still hears a new message (designs/rooms-at-scale.md, “No
// card holds other messages”). In the person’s live room, “@ana please stop your job” sat waiting for minutes behind
// the card. A message that would start a turn ends the wait as a wait that ends first does: the block stays asking,
// the call hears STILL_OPEN, the turn ends, and the message goes. A permission card is another wait, and stays.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import { STILL_OPEN } from '../shared/question-words.mjs';
import * as arrange from './arrange.mjs';
import { promptFor } from './ask-prompt.mjs';
import { messageOf, rig, running, settled, starts } from './remote-turns-helpers.mjs';
import { callLine, questions as hostQuestions, ONE, pick, request } from './remote-turns-question-fixture.mjs';

const RECORDED = JSON.parse(readFileSync(new URL('fixtures/claude-code/ask-user-question-prompts.json', import.meta.url), 'utf8')).prompts;
const inputOf = (run) => structuredClone(RECORDED.find((p) => p.run === run).input);

const until = async (fn, what) => {
  for (let i = 0; i < 400; i++) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  if (fn()) return; // one more look after the last wait
  assert.fail(`Timed out waiting for ${what}`);
};
/** The call’s answer, once it has one, or a failure: a call nobody ends never settles. */
async function answerOf(asked, what) {
  let answer;
  void asked.then((a) => {
    answer = a;
  });
  await until(() => answer, what);
  return answer;
}
/** A few turns of the event loop, for a check that something did not happen. */
const quiet = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

/** developer asks with AskUserQuestion; reviewer is the other agent in the room. Each agent’s turns are scripted. */
function setup() {
  const store = new Store(null);
  /** @type {{ handle: string, message: any }[]} */
  const delivered = [];
  /** @type {Record<string, ((c: any) => Promise<void>)[]>} */
  const next = { developer: [], reviewer: [] };
  const adapter = {
    name: 'scripted',
    capabilities: { promptTool: false },
    async deliver(session, message, ctx) {
      delivered.push({ handle: session.handle, message });
      // An unscripted turn says nothing: an “ok” would go back to the agent that mentioned it, and on, with no end.
      await (next[session.handle].shift() ?? (async () => {}))(ctx);
    },
  };
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register(adapter),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const dev = rt.createPersona({ handle: 'developer', backend: 'scripted', tools: ['shell'] });
  const rev = rt.createPersona({ handle: 'reviewer', backend: 'scripted', tools: ['shell'] });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [dev.id, rev.id] });
  const se = () => arrange.sessionsIn(rt, t.id).find((x) => x.handle === 'developer');
  const items = () => store.items(t.id);
  const questions = () => items().filter((i) => i.kind === 'block' && i.question);
  const waiting = () => questions().some((q) => rt.permissionWaits.has(q.id));
  const heard = (text) => delivered.some((d) => d.handle === 'developer' && JSON.stringify(d.message).includes(text));
  /** developer’s turn asks, and may do more first (`before`); resolves with the call’s answer once it has one. */
  function ask(input = inputOf('one-auto'), before = async () => {}) {
    return new Promise((answer) => {
      next.developer.push(async (c) => {
        await before(c);
        answer(await promptFor(c, 'AskUserQuestion', input, 'toolu_ask_1975'));
        c.text('Done.');
      });
      rt.sendMessage(t.id, { text: '@developer ask me.' });
    });
  }
  return { rt, store, t, se, items, questions, waiting, heard, ask, next, delivered };
}

test('#1975 the person’s message to an agent waiting on its question ends the wait, and reaches the agent', async () => {
  const s = setup();
  const asked = s.ask();
  await until(s.waiting, 'the question, waiting');
  s.rt.sendMessage(s.t.id, { text: '@developer please stop your job.' });
  const answer = await answerOf(asked, 'the call to hear the message came');
  assert.equal(answer.behavior, 'deny');
  assert.ok(answer.message.includes(STILL_OPEN), `the question stays open: ${answer.message}`);
  assert.match(answer.message, /new message/, answer.message);
  await until(() => s.heard('please stop your job'), 'the message delivered in the next turn');
  const [q] = s.questions();
  assert.equal(s.store.item(s.t.id, q.id).answered, false, 'the block stays, still asking');
  assert.equal(s.store.item(s.t.id, q.id).status, undefined, 'and isn’t closed as an expired card');
  // Still answerable: the answer reaches the agent as a message, as a late answer does.
  s.rt.act(s.t.id, q.id, 'choose', { selected: [q.block.options[0].id] });
  await until(() => s.delivered.some((d) => d.message.kind === 'event' && d.message.blockItemId === q.id), 'the late answer as an event');
});

test('#1975 another agent’s mention of an agent waiting on its question ends the wait, and reaches it', async () => {
  const s = setup();
  const asked = s.ask();
  await until(s.waiting, 'the question, waiting');
  s.next.reviewer.push(async (c) => c.text('@developer the checks failed; please look.'));
  s.rt.sendMessage(s.t.id, { text: '@reviewer watch the checks.' });
  const answer = await answerOf(asked, 'the call to hear a mention came');
  assert.equal(answer.behavior, 'deny');
  assert.ok(answer.message.includes(STILL_OPEN), answer.message);
  await until(() => s.heard('the checks failed'), 'the mention delivered in the next turn');
  assert.equal(s.store.item(s.t.id, s.questions()[0].id).answered, false, 'the block stays asking');
});

// A wait that starts while such a message already waits raises no entry.held of its own, so it asks as it starts.
test('#1975 a message that came before the question ends its wait as soon as it starts', async () => {
  const s = setup();
  // The person writes while the turn works; then the turn asks, with the message already waiting for it.
  const asked = s.ask(inputOf('one-auto'), async () => {
    s.rt.sendMessage(s.t.id, { text: '@developer please stop your job.' });
    await quiet();
  });
  const answer = await answerOf(asked, 'the call to hear of the message that waited');
  assert.equal(answer.behavior, 'deny');
  assert.ok(answer.message.includes(STILL_OPEN), answer.message);
  assert.match(answer.message, /new message/, answer.message);
  await until(() => s.heard('please stop your job'), 'the message delivered in the next turn');
  assert.equal(s.questions()[0].answered, false, 'the block stays asking');
});

test('#1975 a second question in the same turn doesn’t hold the message the first one ended for', async () => {
  const s = setup();
  /** @type {any[]} */
  const answers = [];
  s.next.developer.push(async (c) => {
    answers.push(await promptFor(c, 'AskUserQuestion', inputOf('one-auto'), 'toolu_ask_first'));
    // The agent asks again instead of ending its turn, as the first call told it to.
    answers.push(await promptFor(c, 'AskUserQuestion', inputOf('one-auto'), 'toolu_ask_second'));
    c.text('Done.');
  });
  s.rt.sendMessage(s.t.id, { text: '@developer ask me.' });
  await until(s.waiting, 'the first question, waiting');
  s.rt.sendMessage(s.t.id, { text: '@developer please stop your job.' });
  await until(() => answers.length === 2, 'both calls to hear of the message');
  for (const a of answers) assert.match(a.message, /new message/, a.message);
  await until(() => s.heard('please stop your job'), 'the message delivered in the next turn');
  assert.deepEqual(
    s.questions().map((q) => q.answered),
    [false, false],
    'both blocks stay asking',
  );
});

test('#1975 a message to one agent leaves another agent’s question waiting', async () => {
  const s = setup();
  let theirs;
  s.next.reviewer.push(async (c) => {
    theirs = await promptFor(c, 'AskUserQuestion', inputOf('one-auto'), 'toolu_ask_reviewer');
    c.text('Done.');
  });
  s.rt.sendMessage(s.t.id, { text: '@reviewer ask me too.' });
  const asked = s.ask();
  const of = (handle) => s.questions().find((q) => q.handle === handle);
  await until(() => of('reviewer') && of('developer') && s.questions().every((q) => s.rt.permissionWaits.has(q.id)), 'both questions, waiting');
  s.rt.sendMessage(s.t.id, { text: '@developer please stop your job.' });
  assert.match((await answerOf(asked, 'developer’s call to hear the message')).message, /new message/);
  await quiet();
  assert.ok(s.rt.permissionWaits.has(of('reviewer').id), 'reviewer’s question still waits for the person');
  s.rt.act(s.t.id, of('reviewer').id, 'choose', { selected: [of('reviewer').block.options[0].id] });
  await until(() => theirs, 'reviewer’s answer');
  assert.equal(theirs.behavior, 'allow', 'and their answer is reviewer’s call’s');
});

test('#1975 a permission card is another wait: a new message leaves it open, and goes once the turn ends', async () => {
  const s = setup();
  let allowed;
  s.next.developer.push(async (c) => {
    allowed = await c.askPermission({ tool: 'Bash', summary: 'run a command', input: { command: 'rm -rf build' } });
    c.text('Done.');
  });
  s.rt.sendMessage(s.t.id, { text: '@developer clean the build.' });
  const card = () => s.items().find((i) => i.kind === 'permission');
  await until(() => card()?.status === 'open', 'the card');
  s.rt.sendMessage(s.t.id, { text: '@developer and then stop.' });
  await quiet();
  assert.equal(card().status, 'open', 'the card still asks');
  assert.ok(s.rt.permissionWaits.has(card().id), 'and its call still waits');
  assert.equal(s.heard('and then stop'), false, 'the message waits for the turn, as before');
  s.rt.act(s.t.id, card().id, 'allow', {});
  await until(() => allowed, 'the answer');
  assert.equal(allowed.allow, true);
  await until(() => s.heard('and then stop'), 'the message after the turn');
});

test('#1975 a confirm the turn showed stays asking when a new message ends its question’s wait', async () => {
  const s = setup();
  const confirm = {
    id: 'wipe',
    type: 'confirm',
    version: 1,
    fallback: 'Delete the build folder?',
    statement: 'Delete `build/` and everything in it?',
    confirmLabel: 'Delete build/',
  };
  const asked = s.ask(inputOf('one-auto'), (c) => c.tools.show_block({ block: confirm }));
  await until(s.waiting, 'the question, waiting');
  const shown = () => s.items().find((i) => i.kind === 'block' && i.block?.id === 'wipe');
  assert.ok(shown(), 'the confirm');
  s.rt.sendMessage(s.t.id, { text: '@developer please stop.' });
  assert.equal((await answerOf(asked, 'the call to end')).behavior, 'deny');
  await until(() => s.heard('please stop'), 'the message');
  assert.equal(shown().answered, false, 'the confirm still asks: only the person answers it');
  assert.equal(shown().withdrawn ?? null, null, 'and nothing withdrew it');
});

test('#1975 a question answered before a message comes keeps its answer, and the message goes after the turn', async () => {
  const s = setup();
  const input = inputOf('one-auto');
  const asked = s.ask(input);
  await until(s.waiting, 'the question, waiting');
  s.rt.act(s.t.id, s.questions()[0].id, 'choose', { selected: [s.questions()[0].block.options[1].id] });
  const answer = await answerOf(asked, 'the answer');
  assert.equal(answer.behavior, 'allow');
  assert.deepEqual(Object.keys(answer.updatedInput.answers), [input.questions[0].question]);
  s.rt.sendMessage(s.t.id, { text: '@developer thanks, go on.' });
  await until(() => s.heard('thanks, go on'), 'the message, delivered as today');
});

// A notice is an entry that starts no turn (entry-starts.mjs); a reaction makes no entry at all, and is read at the next turn.
test('#1975 what starts no turn leaves the question waiting: a notice, and a reaction to the agent’s reply', async () => {
  const s = setup();
  s.next.developer.push(async (c) => c.text('Started.'));
  s.rt.sendMessage(s.t.id, { text: '@developer start.' });
  await until(() => !s.rt.turns.size && s.items().some((i) => i.kind === 'agent' && i.text === 'Started.'), 'the first reply');
  const reply = s.items().find((i) => i.kind === 'agent' && i.text === 'Started.');
  const asked = s.ask();
  await until(s.waiting, 'the question, waiting');
  s.rt.delivery.send({ sessionId: s.se().id, threadId: s.t.id, source: 'notice', text: '[Postbox] A notice that rides the next turn.' });
  arrange.react(s.rt, s.t.id, reply.id, '👍', 'you');
  await quiet();
  assert.ok(s.waiting(), 'the question still waits for the person');
  s.rt.act(s.t.id, s.questions()[0].id, 'choose', { selected: [s.questions()[0].block.options[0].id] });
  assert.equal((await answerOf(asked, 'the answer')).behavior, 'allow', 'and their answer is the call’s');
});

test('#1975 on a host, a new message ends the question’s wait: the host prompt hears it stays open, and the message goes next', async () => {
  const r = rig();
  const turn = await running(r);
  r.d.append(turn, callLine(ONE));
  const id = r.d.prompt(turn, request(ONE));
  await until(() => hostQuestions(r).length === 1 && r.rt.permissionWaits.has(hostQuestions(r)[0].id), 'the question, waiting');
  r.rt.sendMessage(r.t.id, { text: 'Please stop your job.' });
  await until(() => r.d.answers.some((a) => a.id === id), 'the host prompt’s answer');
  const { result } = r.d.answers.find((a) => a.id === id);
  assert.equal(result.behavior, 'deny');
  assert.ok(result.message.includes(STILL_OPEN), result.message);
  assert.equal(hostQuestions(r)[0].answered, false, 'the block stays asking');
  const before = starts(r.d).length;
  r.d.end(turn);
  await until(() => starts(r.d).length > before, 'the next turn');
  assert.match(messageOf(starts(r.d).at(-1)), /Please stop your job\./);
  r.d.end(starts(r.d).at(-1).turn);
  await settled(r);
  // Still answerable: the answer comes as a message, as a late one does.
  const after = starts(r.d).length;
  pick(r, hostQuestions(r)[0], 'Green');
  await until(() => starts(r.d).length > after, 'the turn the answer starts');
  assert.match(messageOf(starts(r.d).at(-1)), /Which color[\s\S]*Green/);
  r.d.end(starts(r.d).at(-1).turn);
  await settled(r);
});
