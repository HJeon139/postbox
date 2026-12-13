// An answer to a live question is its call’s result, held in memory until the call takes it (server/ask-question.mjs). A
// kill before then mustn’t lose it: the next start gives it to the agent as a message, as any answer’s is.

import assert from 'node:assert/strict';
import { cp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { formatMessage } from '../server/adapters/guide.mjs';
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

/** Postbox on a folder, whose agent’s turns hear what they’re given and then run `next`. @param {string} dir */
async function postbox(dir) {
  const store = await new Store(dir).load();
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

/**
 * A turn asks these questions, the person answers the first, and Postbox is killed: what each turn of the next start hears.
 * @param {any[]} questions @param {boolean} taken  whether the call had its result, and the turn had ended
 */
async function killedAfterAnswer(questions, taken) {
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
  await a.rt.act(t.id, asked()[0].id, 'choose', { selected: ['o1'] });
  if (taken) await until(() => !arrange.liveTurns(a.rt), 'the turn’s end');
  await a.store.flush();
  const copy = join(tempDir('pb-ask-kill-'), 'data');
  await cp(dir, copy, { recursive: true });
  await rm(join(copy, 'store.lock'), { force: true });
  const b = await postbox(copy);
  b.rt.drainAll();
  await until(
    () =>
      !arrange.liveTurns(b.rt) &&
      !Object.values(b.store.state.inbox)
        .flat()
        .some((/** @type {any} */ e) => e.state === 'waiting'),
    'quiet',
  );
  const item = b.store.items(t.id).find((i) => i.kind === 'block');
  hears();
  await a.store.close();
  await b.store.close();
  return { heard: b.heard, item };
}

test('an answer to the first of two questions reaches the agent though Postbox is killed before the second is answered', async () => {
  const { heard, item } = await killedAfterAnswer([COLOR, SIZE], false);
  assert.equal(item.answered, true);
  assert.equal(heard.length, 1, 'in the turn that’s sent again, so it doesn’t ask first');
  assert.match(heard[0], /Ask me\./);
  assert.match(heard[0], /you asked “Which color\?”, and the person chose “Blue”\. Go on from that/);
});

test('an answer to a question reaches the agent though Postbox is killed before its call takes it', async () => {
  const { heard } = await killedAfterAnswer([COLOR], false);
  assert.match(heard.join(), /the person chose “Blue”/);
});

test('an answer its call took isn’t given again at the next start', async () => {
  const { heard } = await killedAfterAnswer([COLOR], true);
  assert.deepEqual(heard, []);
});
