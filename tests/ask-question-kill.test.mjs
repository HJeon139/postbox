// An answer to a live question is its call’s result, held in memory until the call takes it (server/ask-question.mjs). A
// kill before then mustn’t lose it: the next start gives it to the agent as a message, as any answer’s is.

import assert from 'node:assert/strict';
import { cp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { formatMessage } from '../server/adapters/guide.mjs';
import { tellCutOffAnswers } from '../server/ask-question.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { promptFor } from './ask-prompt.mjs';
import { tempDir } from './temp-dirs.mjs';

const question = (/** @type {string} */ header, /** @type {string[]} */ labels) => ({
  header,
  question: `Which ${header}?`,
  multiSelect: false,
  options: labels.map((label) => ({ label, description: `${label}, then` })),
});
const COLOR = question('color', ['Blue', 'Green']);
const SIZE = question('size', ['Small', 'Large']);

const until = async (/** @type {() => any} */ fn, /** @type {string} */ what) => {
  for (let i = 0; i < 400 && !fn(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(fn(), `waited for ${what}`);
};

/** Each store a test opened: closed after it, whether it passed or not. @type {Store[]} */
const stores = [];
afterEach(async () => {
  for (const store of stores.splice(0)) await store.close();
});

/** Postbox on a folder, whose agent’s turns hear what they’re given and then run `next`. @param {string} dir */
async function postbox(dir) {
  const store = await new Store(dir).load();
  stores.push(store);
  /** @type {string[]} */
  const heard = [];
  /** @type {((ctx: any) => Promise<void>)[]} */
  const next = [];
  const deliver = async (/** @type {any} */ _se, /** @type {any} */ message, /** @type {any} */ ctx) => {
    heard.push(formatMessage(message));
    await (next.shift() ?? (async (/** @type {any} */ c) => c.text('ok')))(ctx);
  };
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register(/** @type {any} */ ({ name: 'scripted', capabilities: { promptTool: false }, deliver })),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0, home: dir },
  });
  return { store, rt, heard, next };
}

/** A copy of the folder as it is now, as a kill leaves it: nothing closed. @param {any} a @param {string} dir */
async function killed(a, dir) {
  await a.store.flush();
  const copy = join(tempDir('pb-ask-kill-'), 'data');
  await cp(dir, copy, { recursive: true });
  await rm(join(copy, 'store.lock'), { force: true });
  return copy;
}

/**
 * A turn asks these questions, the person answers the first, and Postbox is killed: the folder it leaves.
 * @param {any[]} questions @param {{ taken?: boolean, late?: boolean, next?: string }} [how]  taken: the call had its result and
 * the turn had ended; late: the call had stopped waiting, and its turn went on; next: a message, after the answer, that waits
 * for the turn’s end
 */
async function cutOff(questions, { taken = false, late = false, next = '' } = {}) {
  const dir = tempDir('pb-ask-kill-');
  const a = await postbox(dir);
  a.store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const p = a.rt.createPersona({ handle: 'developer', backend: 'scripted' });
  const t = a.rt.createThread({ projectId: 'p1', title: 'T', personaIds: [p.id] });
  let hears = () => {};
  const heard = new Promise((ok) => (hears = () => ok(undefined)));
  a.next.push(async (ctx) => {
    const got = promptFor(ctx, 'AskUserQuestion', { questions }, 'toolu_1');
    if (!taken) await heard; // killed before its CLI takes the result
    await got;
    await ctx.text('Thanks.');
  });
  a.rt.sendMessage(t.id, { text: 'Ask me.' });
  const asked = () => a.store.items(t.id).filter((i) => i.kind === 'block');
  await until(() => asked().length === 1, 'the question');
  if (late) a.rt.settlePermission(asked()[0].id, 'expired', 'Nobody answered.');
  await a.rt.act(t.id, asked()[0].id, 'choose', { selected: ['o1'] });
  // After the answer, while the turn runs on: one before it would end the question’s wait (#1975), as `late` does.
  if (next) a.rt.sendMessage(t.id, { text: next });
  if (taken) await until(() => !arrange.liveTurns(a.rt), 'the turn’s end');
  const copy = await killed(a, dir);
  hears();
  return { dir: copy, threadId: t.id };
}

/** The next start on a folder a kill left: what each of its turns hears. @param {{ dir: string, threadId: string }} at */
async function nextStart({ dir, threadId }) {
  const b = await postbox(dir);
  b.rt.drainAll();
  const waits = () =>
    Object.values(b.store.state.inbox)
      .flat()
      .some((/** @type {any} */ e) => e.state === 'waiting');
  await until(() => !arrange.liveTurns(b.rt) && !waits(), 'quiet');
  const item = b.store.items(threadId).find((i) => i.kind === 'block');
  return { heard: b.heard, item };
}
const times = (/** @type {string[]} */ heard) => heard.join('\n').split('Blue').length - 1;

test('an answer to the first of two questions reaches the agent though Postbox is killed before the second is answered', async () => {
  const { heard, item } = await nextStart(await cutOff([COLOR, SIZE]));
  assert.equal(item.answered, true);
  assert.equal(heard.length, 1, 'in the turn that’s sent again, so it doesn’t ask first');
  assert.match(heard[0], /Ask me\./);
  assert.match(heard[0], /you asked “Which color\?”, and the person chose “Blue”\. Go on from that/);
});

test('an answer to a question reaches the agent though Postbox is killed before its call takes it', async () => {
  const { heard } = await nextStart(await cutOff([COLOR]));
  assert.match(heard.join(), /the person chose “Blue”/);
});

test('an answer its call took isn’t given again at the next start', async () => {
  const { heard } = await nextStart(await cutOff([COLOR], { taken: true }));
  assert.deepEqual(heard, []);
});

test('an answer that came after its call had stopped waiting is already a message, and is told once', async () => {
  const { heard } = await nextStart(await cutOff([COLOR], { late: true }));
  assert.equal(times(heard), 1, heard.join('\n---\n'));
});

test('an answer is told once though Postbox is killed again as it starts, with the notice of it stored', async () => {
  const cut = await cutOff([COLOR]);
  const b = await postbox(cut.dir);
  tellCutOffAnswers(b.rt);
  const again = await killed(b, cut.dir);
  const { heard } = await nextStart({ ...cut, dir: again });
  assert.equal(times(heard), 1, heard.join('\n---\n'));
});

test('an answer comes with the turn it was cut from, not with a message that waited behind it', async () => {
  const { heard } = await nextStart(await cutOff([COLOR], { next: 'And then this.' }));
  assert.match(heard[0], /Ask me\./);
  assert.match(heard[0], /Blue/);
  assert.equal(times(heard), 1);
});

test('an agent whose turn on a host goes on isn’t told: it asks for the answer itself', async () => {
  const cut = await cutOff([COLOR]);
  const b = await postbox(cut.dir);
  const [sessionId] = b.rt.delivery.sessionIds();
  b.rt.running.awaitAttach(sessionId, 'h1');
  tellCutOffAnswers(b.rt);
  assert.deepEqual(
    b.rt.delivery.inbox(sessionId).map((/** @type {any} */ e) => e.source),
    ['person'],
  );
});
