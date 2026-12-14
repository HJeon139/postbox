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
import { reviewIn } from './review-item.mjs';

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
  const item = () => reviewIn(rt, t.id, 'plan');
  const events = () => heard.filter((h) => h.handle === 'researcher' && h.message.kind === 'event');
  const settle = async () => {
    for (let i = 0; i < 200 && arrange.liveTurns(rt); i++) await sleep(5);
    await sleep(5);
  };
  return { rt, t, mine, theirs, item, heard, events, settle };
}

test('#2215 after a verdict the review stays open: a reply in an agent’s thread and a new comment go, and the author hears them', async () => {
  const { rt, t, theirs, item, events, settle } = setup();
  await rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why first?' }] });
  await settle();
  await rt.act(t.id, item().id, 'submit', { verdict: 'request_changes', comments: [{ line: 4, text: 'Cut it.' }] }, 1);
  await settle();
  assert.equal(item().answered, true);

  const again = await rt.act(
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
  await rt.act(t.id, item().id, 'submit', { verdict: 'comment', comments: [{ threadId: own, text: 'On second thought, keep it.' }] }, 1);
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
  await rt.act(t.id, item().id, 'submit', { verdict: 'request_changes', comments: [{ line: 3, text: 'One.' }] }, 1);
  for (let i = 0; i < 100 && !events().length; i++) await sleep(5);
  // While the author’s turn on the first send runs, two more come.
  await rt.act(t.id, item().id, 'submit', { verdict: 'comment', comments: [{ line: 4, text: 'Two.' }] }, 1);
  await rt.act(t.id, item().id, 'submit', { verdict: 'approve', comments: [{ line: 4, text: 'Three.' }] }, 1);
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

// The owner’s ruling of 11 December 2026: the person’s resolve or reopen wakes no one. It rides the author’s next turn,
// whatever starts it, as a notice delivered then, never dropped or merged into anything else.
test('#2215 the person’s resolve and reopen wake no one, and ride the author’s next turn', async () => {
  const { rt, t, theirs, item, heard, settle } = setup();
  await rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why first?' }] });
  await settle();
  const turns = () => heard.filter((h) => h.handle === 'researcher').length;
  const before = turns();
  await rt.act(t.id, item().id, '@status', { threadId: 'critic-1', status: 'resolved' });
  await rt.act(t.id, item().id, '@status', { threadId: 'critic-1', status: 'open' });
  await rt.act(t.id, item().id, '@status', { threadId: 'critic-1', status: 'resolved' });
  await settle();
  assert.equal(item().block.threads[0].status, 'resolved', 'written at once');
  assert.equal(item().answered ?? false, false, 'it answers nothing: the review still waits on the person');
  assert.equal(turns(), before, 'and no turn starts');
  // The next turn, here the person’s message, carries all three, in order.
  rt.sendMessage(t.id, { text: '@researcher how is it going?' });
  await settle();
  const said = JSON.stringify(heard.filter((h) => h.handle === 'researcher').at(-1).message);
  const first = said.indexOf('The person resolved critic-1 on your review “plan”');
  const second = said.indexOf('The person reopened critic-1');
  assert.ok(first > -1 && second > first, `none dropped, in the order set: ${said}`);
  assert.equal(rt.delivery.waiting(item().sessionId).length, 0, 'and delivered with it');
});

test('#2215 the author’s update can’t silently undo a resolve it hasn’t read: the person’s status stays, and it’s told', async () => {
  const { rt, t, mine, theirs, item, settle } = setup();
  await rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why first?' }] });
  await settle();
  await rt.act(t.id, item().id, '@status', { threadId: 'critic-1', status: 'resolved' });
  const echoed = item().block.threads.map((th) => ({ ...th, status: 'open', comments: [...th.comments, { author: '@researcher', text: 'Looking.' }] }));
  const r = await rt.toolsFor(mine.id).update_block({ block: { ...draft, threads: echoed } });
  assert.equal(r.ok, true, r.message);
  assert.equal(item().block.threads[0].status, 'resolved', 'the person’s resolve stays');
  assert.equal(item().block.threads[0].comments.at(-1).text, 'Looking.', 'and the reply is written');
  assert.match(r.message, /The person resolved critic-1, which you haven’t read yet, so it stays resolved/);
});

test('#2215 a resolve or reopen is refused, saying why, on a thread or review it can’t change', async () => {
  const { rt, t, theirs, item, settle } = setup();
  await rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why first?' }] });
  await settle();
  const status = (values) => rt.act(t.id, item().id, '@status', values);
  await assert.rejects(async () => status({ threadId: 'nope', status: 'resolved' }), /isn’t a thread on this review/);
  await assert.rejects(async () => status({ threadId: 'critic-1', status: 'addressed' }), /“resolved” or “open”/);
  assert.deepEqual(await status({ threadId: 'critic-1', status: 'open' }), { ok: true, unchanged: true });
  await rt.act(t.id, item().id, 'dismiss', {}, 1);
  await assert.rejects(async () => status({ threadId: 'critic-1', status: 'resolved' }), /This review is closed/);
});

test('#2215 a send with no comments and the verdict already standing is refused, and wakes no one', async () => {
  const { rt, t, item, events, settle } = setup();
  await rt.act(t.id, item().id, 'submit', { verdict: 'approve', comments: [] }, 1);
  await settle();
  const before = events().length;
  await assert.rejects(async () => rt.act(t.id, item().id, 'submit', { verdict: 'approve', comments: [] }, 1), /Nothing new to send/);
  await settle();
  assert.equal(events().length, before);
  await rt.act(t.id, item().id, 'submit', { verdict: 'request_changes', comments: [{ line: 3, text: 'On second thought.' }] }, 1);
  await settle();
  assert.equal(events().length, before + 1, 'a new verdict with a comment goes');
});

test('#2215 sends on one block are taken together only when nothing arrived between them', async () => {
  /** @type {() => void} */
  let release = () => {};
  let held = true;
  const s = setup(async () => {
    if (held) await new Promise((r) => (release = r));
  });
  const { rt, t, item, heard } = s;
  rt.sendMessage(t.id, { text: '@researcher keep going' });
  for (let i = 0; i < 100 && !heard.length; i++) await sleep(5);
  await rt.act(t.id, item().id, 'submit', { verdict: 'request_changes', comments: [{ line: 3, text: 'A.' }] }, 1);
  rt.sendMessage(t.id, { text: '@researcher and this' });
  await rt.act(t.id, item().id, 'submit', { verdict: 'comment', comments: [{ line: 4, text: 'B.' }] }, 1);
  held = false;
  release();
  await s.settle();
  const order = heard.slice(1).map((h) => (h.message.kind === 'event' ? h.message.event.values.comments.map((c) => c.text).join('+') : 'message'));
  assert.deepEqual(order, ['A.', 'message', 'B.'], 'in the order they arrived');
});

test('#2215 only Dismiss closes the review: after it, a send is refused', async () => {
  const { rt, t, item, settle } = setup();
  await rt.act(t.id, item().id, 'submit', { verdict: 'approve', comments: [] }, 1);
  await settle();
  await rt.act(t.id, item().id, 'dismiss', {}, 1);
  await assert.rejects(async () => rt.act(t.id, item().id, 'submit', { verdict: 'comment', comments: [{ line: 3, text: 'Late.' }] }, 1), /dismissed/);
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
  await rt.act(t.id, item().id, 'submit', { verdict: 'request_changes', comments: [{ line: 3, text: 'First send.' }] }, 1);
  await rt.act(t.id, item().id, 'submit', { verdict: 'comment', comments: [{ line: 4, text: 'Second send.' }] }, 1);
  const r = await rt.toolsFor(mine.id).update_block({ block: { ...draft, content: `${draft.content}\nMore.`, previous: draft.content } });
  assert.equal(r.ok, false);
  assert.match(r.message, /First send\./);
  assert.match(r.message, /Second send\./);
  assert.match(r.message, /request_changes, 2 comments|2 comments/);
  release();
  await settle();
});

test('#2215 a held message with a send and a correction comes whole at the turn’s end: the refusal settles none of it', async () => {
  /** @type {() => void} */
  let release = () => {};
  const { rt, t, mine, item, heard, settle } = setup(async (m) => {
    if (m.kind !== 'event') await new Promise((r) => (release = r));
  });
  rt.sendMessage(t.id, { text: '@researcher keep going' });
  for (let i = 0; i < 100 && !heard.length; i++) await sleep(5);
  await rt.act(t.id, item().id, 'submit', { verdict: 'request_changes', comments: [{ line: 3, text: 'One.' }] }, 1);
  // As one turn takes the person’s sends on a block: here held behind the live turn, a correction after the send.
  const [entry] = rt.delivery.take(mine.id, 'turn_held');
  const send = entry.message.event;
  const correct = { ...send, action: 'correct', values: { threadId: 'you-1-1', replaces: 'One.', text: 'One, fixed.' } };
  rt.running.turnOf(mine.id).pending.push({ message: { kind: 'event', event: correct, earlier: [send], blockItemId: item().id } });
  const r = await rt.toolsFor(mine.id).update_block({ block: { ...draft, content: `${draft.content}\nMore.` } });
  assert.equal(r.ok, false);
  assert.match(r.message, /It reaches you when this turn ends/, 'not given here, so not given twice');
  assert.equal(rt.running.turnOf(mine.id).pending.length, 1, 'and it stays queued, the correction with it');
  release();
  await settle();
});
