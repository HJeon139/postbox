// #2215: the person takes part in a review like any reviewer. After a verdict the review stays open: a further send
// (a reply in any thread, a new comment, a new verdict) is an answer event to the author, and the sends its author
// hasn’t read are taken by one turn. The person resolves and reopens any thread, and the author hears it. Only Dismiss
// closes the review (designs/review-experience.md, “The person takes part like any reviewer”, decisions 3 and 7).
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

test('#2215 after a verdict the review stays open: a reply in an agent’s thread and a new comment go, and the author hears them', async () => {
  const { rt, t, theirs, item, events, settle } = setup();
  rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why first?' }] });
  await settle();
  rt.act(t.id, item().id, 'submit', { verdict: 'request_changes', comments: [{ line: 4, text: 'Cut it.' }] }, 1);
  await settle();
  assert.equal(item().answered, true);

  const again = rt.act(
    t.id,
    item().id,
    'submit',
    {
      verdict: 'comment',
      comments: [
        { threadId: 'critic-1', text: 'Agreed with critic.' },
        { line: 3, text: 'And this.' },
      ],
    },
    1,
  );
  assert.equal(again.ok, true);
  await settle();
  assert.deepEqual(
    item()
      .block.threads.find((th) => th.id === 'critic-1')
      .comments.map((c) => [c.author, c.text]),
    [
      ['@critic', 'Why first?'],
      ['you', 'Agreed with critic.'],
    ],
    'the reply is in the agent’s thread',
  );
  assert.equal(item().answered, true, 'it stays answered, and so out of needs you');
  assert.equal(item().answer.values.comments.length, 2, 'the newest send is the answer on screen');
  assert.equal(item().revision ?? 1, 1, 'and it is no revision');
  const last = events().at(-1).message;
  assert.equal(last.event.action, 'submit');
  assert.deepEqual(
    last.event.values.comments.map((c) => c.text),
    ['Agreed with critic.', 'And this.'],
  );
  // A reply to the person’s own thread goes too.
  const own = item().block.threads.find((th) => th.comments[0].author === 'you').id;
  rt.act(t.id, item().id, 'submit', { verdict: 'comment', comments: [{ threadId: own, text: 'On second thought, keep it.' }] }, 1);
  await settle();
  assert.equal(
    item()
      .block.threads.find((th) => th.id === own)
      .comments.at(-1).text,
    'On second thought, keep it.',
  );
  assert.equal(events().filter((e) => !e.message.event.from).length, 3, 'each send is an event');
});

test('#2215 sends the author hasn’t read are taken by one turn, the newest with the earlier ones', async () => {
  /** @type {() => void} */
  let release = () => {};
  let held = true;
  const s = setup(async () => {
    if (held) await new Promise((r) => (release = r));
  });
  const { rt, t, item, events } = s;
  rt.act(t.id, item().id, 'submit', { verdict: 'request_changes', comments: [{ line: 3, text: 'One.' }] }, 1);
  for (let i = 0; i < 100 && !events().length; i++) await sleep(5);
  // While the author’s turn on the first send runs, two more come.
  rt.act(t.id, item().id, 'submit', { verdict: 'comment', comments: [{ line: 4, text: 'Two.' }] }, 1);
  rt.act(t.id, item().id, 'submit', { verdict: 'approve', comments: [{ line: 4, text: 'Three.' }] }, 1);
  held = false;
  release();
  await s.settle();
  assert.equal(events().length, 2, 'the first turn, then one for both later sends');
  const m = events()[1].message;
  assert.equal(m.event.values.verdict, 'approve', 'the newest send leads');
  assert.deepEqual(
    (m.earlier ?? []).map((e) => e.values.comments[0].text),
    ['Two.'],
  );
  const said = formatMessage(m);
  assert.ok(said.indexOf('Two.') > -1 && said.indexOf('Two.') < said.indexOf('Three.'), 'and it reads both, in the order sent');
});

test('#2215 the person resolves and reopens a thread in place, and the author hears each', async () => {
  const { rt, t, theirs, item, events, settle } = setup();
  rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why first?' }] });
  await settle();
  const before = events().length;
  rt.act(t.id, item().id, '@status', { threadId: 'critic-1', status: 'resolved' });
  await settle();
  assert.equal(item().block.threads[0].status, 'resolved');
  assert.equal(item().answered ?? false, false, 'it answers nothing: the review still waits on the person');
  assert.equal(events().length, before + 1);
  assert.deepEqual(events().at(-1).message.event, { blockId: 'plan', revision: 1, action: 'resolve', values: { threadId: 'critic-1' } });
  rt.act(t.id, item().id, '@status', { threadId: 'critic-1', status: 'open' });
  await settle();
  assert.equal(item().block.threads[0].status, 'open');
  assert.equal(events().at(-1).message.event.action, 'reopen');
  assert.throws(() => rt.act(t.id, item().id, '@status', { threadId: 'nope', status: 'resolved' }), /isn’t a thread on this review/);
});

test('#2215 only Dismiss closes the review: after it, a send is refused', async () => {
  const { rt, t, item, settle } = setup();
  rt.act(t.id, item().id, 'submit', { verdict: 'approve', comments: [] }, 1);
  await settle();
  rt.act(t.id, item().id, 'dismiss', {}, 1);
  assert.throws(() => rt.act(t.id, item().id, 'submit', { verdict: 'comment', comments: [{ line: 3, text: 'Late.' }] }, 1), /dismissed/);
});

test('#2215 an update over sends the author hasn’t read gives it every one of them', async () => {
  /** @type {() => void} */
  let release = () => {};
  const { rt, t, mine, item, heard, settle } = setup(async (m) => {
    if (m.kind !== 'event') await new Promise((r) => (release = r));
  });
  // The author is busy with the person’s message, so both sends wait in its inbox.
  rt.sendMessage(t.id, { text: '@researcher keep going' });
  for (let i = 0; i < 100 && !heard.length; i++) await sleep(5);
  rt.act(t.id, item().id, 'submit', { verdict: 'request_changes', comments: [{ line: 3, text: 'First send.' }] }, 1);
  rt.act(t.id, item().id, 'submit', { verdict: 'comment', comments: [{ line: 4, text: 'Second send.' }] }, 1);
  const r = rt.toolsFor(mine.id).update_block({ block: { ...draft, content: `${draft.content}\nMore.`, previous: draft.content } });
  assert.equal(r.ok, false);
  assert.match(r.message, /First send\./);
  assert.match(r.message, /Second send\./);
  assert.match(r.message, /request_changes, 2 comments|2 comments/);
  release();
  await settle();
});
