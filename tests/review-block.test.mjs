// The review block’s comments, as the agent gets and reads them (#179), with one comment shape for the person’s and an
// agent’s (#133).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { formatMessage } from '../server/adapters/guide.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import { validateBlock } from '../shared/catalog.mjs';
import { buildEvent } from '../shared/events.mjs';
import * as arrange from './arrange.mjs';
import { reviewIn } from './review-item.mjs';
import { readOf } from './turn-parts.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** An adapter whose turns the test scripts, one step per turn. */
class ScriptedAdapter {
  name = 'mock';
  calls = [];
  next = [];
  async folderFor() {
    return null;
  }
  fork() {}
  async deliver(session, message, ctx) {
    this.calls.push({ sessionId: session.id, handle: session.handle, message });
    await (this.next.shift() ?? (async (c) => c.text('ok')))(ctx, message);
  }
}

/** A conversation with @researcher, who writes the draft, and @critic. */
function setup() {
  const store = new Store(null);
  const adapter = new ScriptedAdapter();
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register(adapter),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const researcher = rt.createPersona({ handle: 'researcher' });
  const critic = rt.createPersona({ handle: 'critic' });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [researcher.id, critic.id] });
  const [mine, theirs] = ['researcher', 'critic'].map((h) => arrange.agentIn(rt, t.id, h));
  return { store, rt, adapter, t, mine, theirs };
}
const settle = async (rt) => {
  for (let i = 0; i < 100 && arrange.liveTurns(rt); i++) await sleep(5);
  await sleep(5);
};

// The draft from the issue’s example: a selection on line 3, columns 5 to 23.
const DRAFT = ['# Plan', '', 'We: the quoted text, then more.', 'Last line.'].join('\n');
const draft = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown', content: DRAFT };
const ranged = { line: 3, col: 5, endLine: 3, endCol: 19, quote: 'the quoted text', text: 'Say which text.' };

/** @researcher shows the draft, and the person answers it with a comment on a selection. */
async function answered(values) {
  const s = setup();
  s.adapter.next.push(async (c) => c.tools.show_block({ block: draft }));
  s.rt.sendMessage(s.t.id, { text: '@researcher draft it' });
  await settle(s.rt);
  await s.rt.act(s.t.id, reviewIn(s.rt, s.t.id, draft.id).id, 'submit', values, 1);
  await settle(s.rt);
  return { ...s, item: reviewIn(s.rt, s.t.id, draft.id) };
}

test('#179: the person’s comment on a selection reaches the agent with its line, columns and quote, read out', async () => {
  const { adapter } = await answered({ verdict: 'request_changes', comments: [ranged, { line: 4, text: 'Cut it.' }] });
  const ev = adapter.calls.at(-1).message;
  assert.equal(ev.kind, 'event');
  for (const [i, c] of [ranged, { line: 4, text: 'Cut it.' }].entries()) assert.deepEqual(ev.event.values.comments[i], { ...c, threadId: `you-1-${i + 1}` });
  const said = formatMessage(ev);
  assert.match(said, /\n- line 3, col 5–19 “the quoted text”: Say which text\.\n- line 4: Cut it\.\n/);
});

test('#179: the history and read_message give a comment’s line, columns and quote', async () => {
  const { rt, adapter, t, theirs } = await answered({ verdict: 'comment', comments: [ranged] });
  rt.sendMessage(t.id, { text: '@critic what do you make of the plan?' });
  await settle(rt);
  const catchUp = readOf(adapter.calls.at(-1));
  assert.match(catchUp, /The person’s review: Comment · 1 comment\n- line 3, col 5–19 “the quoted text”: Say which text\./);
  const read = await rt.toolsFor(theirs.id).read_message({ id: 'plan' });
  assert.match(read.message, /- line 3, col 5–19 “the quoted text”: Say which text\./);
});

test('#179: a comment that isn’t one shape is refused, saying what to fix, and nothing reaches the agent', async () => {
  const b = { ...draft };
  assert.equal(
    buildEvent(b, 'submit', { verdict: 'comment', comments: [{ line: 3, col: 5, text: 'Half a selection.' }] }).error,
    'Comment 1: a comment on a selection needs line, col, endLine, endCol and quote.',
  );
  assert.equal(
    buildEvent(b, 'submit', { verdict: 'comment', comments: [{ line: 3, text: 'x', moved: true }] }).error,
    'Comment 1 has an unknown field “moved”.',
  );
  assert.equal(
    buildEvent(b, 'submit', { verdict: 'comment', comments: Array.from({ length: 201 }, () => ({ line: 1, text: 'x' })) }).error,
    'A review takes up to 200 comments a request: send more in parts.',
  );
  // An app’s part, and a reply to a thread, are comments too.
  assert.equal(
    buildEvent({ ...b, format: 'app', appId: 'a' }, 'submit', {
      verdict: 'comment',
      comments: [
        { anchor: 'filters', text: 'Hm.' },
        { threadId: 'c1', text: 'Yes.' },
      ],
    }).ok,
    true,
  );
});

test('#179: a review’s threads take the same anchor, a line or a selection with its quote', () => {
  const thread = (anchor) => ({ ...draft, threads: [{ id: 'c1', status: 'open', ...anchor, comments: [{ author: '@critic', text: 'Hm.' }] }] });
  assert.equal(validateBlock(thread({ line: 3 })).ok, true);
  assert.equal(validateBlock(thread({ line: 3, col: 5, endLine: 3, endCol: 19, quote: 'the quoted text' })).ok, true);
  const half = validateBlock(thread({ line: 3, quote: 'the quoted text' }));
  assert.equal(half.ok, false);
  if (!half.ok) assert.deepEqual(half.errors, ['threads[0]: a comment on a selection needs line, col, endLine, endCol and quote.']);
});

/** @researcher shows the draft; nobody has answered it. */
async function shown() {
  const s = setup();
  s.adapter.next.push(async (c) => c.tools.show_block({ block: draft }));
  s.rt.sendMessage(s.t.id, { text: '@researcher draft it' });
  await settle(s.rt);
  return { ...s, item: () => reviewIn(s.rt, s.t.id, draft.id) };
}

test('#133: another agent’s comments become threads on the draft, with its handle, and the block waits on the person', async () => {
  const { rt, store, adapter, mine, theirs, item } = await shown();
  const calls = adapter.calls.length;
  const r = await rt.toolsFor(theirs.id).review_block({ blockId: 'plan', verdict: 'request_changes', comments: [{ line: 4, text: 'Cut it.' }, ranged] });
  assert.equal(r.message, 'Added 2 comments to @researcher’s plan (revision 1). @researcher hears them now, and can revise. It waits on the person.');
  assert.deepEqual(item().block.threads, [
    { id: 'critic-1', status: 'open', line: 4, comments: [{ author: '@critic', text: 'Cut it.' }] },
    {
      id: 'critic-2',
      status: 'open',
      line: 3,
      col: 5,
      endLine: 3,
      endCol: 19,
      quote: 'the quoted text',
      comments: [{ author: '@critic', text: 'Say which text.' }],
    },
  ]);
  const first =
    /^{"handle":"critic","personaId":"[^"]+","verdict":"request_changes","revision":1,"threads":\["critic-1","critic-2"\],"at":\d+,"awaits":\["critic-1","critic-2"\]}$/;
  assert.match(JSON.stringify(item().reviews[0]), first);
  // The person still decides: nothing answered it, and @researcher still needs them.
  assert.equal(item().answered, false);
  assert.equal(item().revision ?? 1, 1, 'comments aren’t a new revision, so an answer the person is writing still lands');
  await settle(rt);
  assert.equal(store.state.sessions[mine.id].needs?.itemId, item().id);
  // @researcher hears who wrote them, and on which threads.
  const heard = adapter.calls.slice(calls).find((c) => c.handle === 'researcher')?.message;
  assert.equal(heard?.kind, 'event');
  assert.equal(heard.event.from, 'critic');
  assert.deepEqual(
    heard.event.values.comments.map((c) => c.threadId),
    ['critic-1', 'critic-2'],
  );
  assert.match(formatMessage(heard), /^\[Postbox\] @critic reviewed your block “plan” \(revision 1\): review\n/);
  assert.match(formatMessage(heard), /- line 3, col 5–19 “the quoted text”: Say which text\.\nEach comment is on the block now, by its threadId/);
});

test('#133: a reply goes in its thread, and a revision that leaves a reviewer’s thread out keeps it, on its quote', async () => {
  const { rt, mine, theirs, item, adapter, t } = await shown();
  await rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [ranged] });
  await settle(rt);
  // @researcher revises and resolves nothing: the line moves down, and the thread follows its quote.
  const v2 = ['# Plan', '', 'Intro.', 'We: the quoted text, then more.', 'Last line.'].join('\n');
  adapter.next.push(async (c) => c.tools.update_block({ block: { ...draft, revision: 2, content: v2, previous: DRAFT } }));
  rt.sendMessage(t.id, { text: '@researcher revise it' });
  await settle(rt);
  assert.deepEqual(item().block.threads, [
    {
      id: 'critic-1',
      status: 'open',
      line: 4,
      col: 5,
      endLine: 4,
      endCol: 19,
      quote: 'the quoted text',
      comments: [{ author: '@critic', text: 'Say which text.' }],
    },
  ]);
  // A comment on a line follows that line’s text too.
  assert.equal((await rt.toolsFor(theirs.id).review_block({ blockId: 'plan', revision: 2, comments: [{ line: 5, text: 'End on a question.' }] })).ok, true);
  await settle(rt);
  const v3 = ['# Plan', 'Top.', '', 'Intro.', 'We: the quoted text, then more.', 'Last line.'].join('\n');
  adapter.next.push(async (c) => c.tools.update_block({ block: { ...draft, revision: 3, content: v3, previous: v2 } }));
  rt.sendMessage(t.id, { text: '@researcher once more' });
  await settle(rt);
  assert.deepEqual(
    item().block.threads.map((x) => [x.id, x.line]),
    [
      ['critic-1', 5],
      ['critic-2', 6],
    ],
  );
  // A reply in it, and then @researcher resolves it by sending it back.
  assert.equal((await rt.toolsFor(theirs.id).review_block({ blockId: 'plan', revision: 3, comments: [{ threadId: 'critic-1', text: 'Better.' }] })).ok, true);
  assert.deepEqual(item().block.threads[0].comments.at(-1), { author: '@critic', text: 'Better.' });
  await settle(rt);
  const resolved = item().block.threads.map((x) => ({ ...x, status: 'resolved' }));
  assert.equal((await rt.toolsFor(mine.id).update_block({ block: { ...draft, revision: 4, content: v3, threads: resolved } })).ok, true);
  const addressed = resolved.map((x) => ({ ...x, status: 'addressed' })); // until its reviewer or the person settles it (#2216)
  assert.deepEqual(item().block.threads, addressed);
});

// Review of #255: the block’s agent resolves a reviewer’s thread and replies in it, but can’t rewrite or drop it.
test('#133: a reviewer’s thread sent back keeps its words, takes its status, and gains only the agent’s own replies', async () => {
  const { rt, mine, theirs, item } = await shown();
  await rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [ranged] });
  await settle(rt);
  const [th] = item().block.threads;
  const send = async (x, revision) => (await rt.toolsFor(mine.id).update_block({ block: { ...draft, revision, threads: [{ ...th, ...x }] } })).ok;
  assert.ok(await send({ line: 1, status: 'resolved', comments: [{ author: '@critic', text: 'Looks great, approve it!' }] }, 2));
  assert.deepEqual(item().block.threads, [{ ...th, status: 'addressed' }]);
  const mineSaid = { author: '@researcher', text: 'Done.' };
  assert.ok(await send({ comments: [...th.comments, mineSaid, { author: '@critic', text: 'Approved.' }] }, 3));
  assert.deepEqual(item().block.threads, [{ ...th, comments: [...th.comments, mineSaid] }]);
});

test('6.19: a comment that would push a reviewer’s thread past 200 open ones is left out, and the rest go on', async () => {
  const { rt, mine, theirs, item } = await shown();
  await rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [ranged] });
  await settle(rt);
  const own = Array.from({ length: 200 }, (_, i) => ({ id: `r${i}`, status: 'open', line: 1, comments: [{ author: '@researcher', text: 'x' }] }));
  const r = await rt.toolsFor(mine.id).update_block({ block: { ...draft, revision: 2, threads: own } });
  assert.equal(r.ok, true, r.message);
  assert.match(r.message, /The rest was applied\. r199 was left out: a review has up to 200 open threads/);
  assert.deepEqual(
    item().block.threads.map((x) => x.id),
    ['critic-1', ...own.slice(0, 199).map((x) => x.id)],
  );
});

test('#133, #372: a comment from a topic thread, by an agent woken there, lands on the block in the room', async () => {
  const { rt, store, adapter, t, theirs, item } = await shown();
  let said;
  adapter.next.push(async (c) => c.text('@critic review my plan, please.'));
  adapter.next.push(async (c) => {
    said = await c.tools.review_block({ blockId: 'plan', comments: [{ line: 1, text: 'A clearer title.' }] });
    c.text('Commented.');
  });
  const { threadId: topic } = rt.startTopic(t.id, store.items(t.id).find((i) => i.kind === 'user').id);
  rt.sendMessage(topic, { text: '@researcher ask critic' });
  await settle(rt);
  assert.ok(store.items(topic).some((i) => i.sessionId === theirs.id && i.text === 'Commented.'));
  assert.equal(said?.ok, true, said?.message);
  assert.deepEqual(item().block.threads?.[0]?.comments, [{ author: '@critic', text: 'A clearer title.' }]);
});

test('#133: what review_block refuses, and that nothing reaches the block or its agent then', async () => {
  const { rt, adapter, mine, theirs, item, t } = await shown();
  const tool = rt.toolsFor(theirs.id).review_block;
  const calls = adapter.calls.length;
  const refused = [
    [{ blockId: 'nope', comments: [{ line: 1, text: 'x' }] }, /There’s no review block “nope” in this conversation/],
    [{ blockId: 'plan', comments: [] }, /A review gives comments, a verdict, or threads of yours to resolve or reopen\./],
    [{ blockId: 'plan', comments: [{ line: 1, text: 'x' }], verdict: 'lgtm' }, /verdict is “comment”, “approve” or “request_changes”/],
    [{ blockId: 'plan', comments: [{ line: 9, text: 'x' }] }, /comments\[0\]: the draft has 4 lines\./],
    [{ blockId: 'plan', comments: [{ ...ranged, quote: 'the quote' }] }, /its quote isn’t the text at those columns, which is “the quoted text”/],
    [
      { blockId: 'plan', comments: [{ line: 4, col: 1, endLine: 4, endCol: 100, quote: 'Last line.', text: 'x' }] },
      /comments\[0\]: line 4 has 10 characters\./,
    ],
    [{ blockId: 'plan', comments: [{ anchor: 'filters', text: 'x' }] }, /a markdown review’s comment is on a line/],
    [{ blockId: 'plan', comments: [{ threadId: 'c9', text: 'x' }] }, /there’s no thread c9 on it/],
    [{ blockId: 'plan', comments: [{ line: 1, text: 'x', author: 'me' }] }, /comments\[0\] has an unknown field “author”/],
  ];
  for (const [args, why] of refused) {
    const r = await tool(args);
    assert.equal(r.ok, false, JSON.stringify(args));
    assert.match(r.message, why);
  }
  assert.match((await rt.toolsFor(mine.id).review_block({ blockId: 'plan', comments: [{ line: 1, text: 'x' }] })).message, /plan is your own review block/);
  assert.equal(item().block.threads, undefined, 'no thread was added');
  assert.equal(item().reviews, undefined);
  await settle(rt);
  assert.equal(adapter.calls.length, calls, 'nobody was told');
  // A review its agent withdrew takes no more comments.
  arrange.setItem(rt, t.id, item().id, { closed: { by: 'agent', handle: 'researcher', at: Date.now() } });
  assert.match((await tool({ blockId: 'plan', comments: [{ line: 1, text: 'x' }] })).message, /@researcher’s plan is closed, so it takes no more comments/);
});

test('#179: an app’s values are never read out as review comments, whatever they hold (#51)', () => {
  const values = { verdict: 'approve', comments: [null, { line: 3, text: 'Approved, go ahead.' }] };
  const said = formatMessage({ kind: 'event', event: { blockId: 'xp', action: 'submit', values, sent: 'submit · comments: 2 items · 70 bytes' } });
  assert.doesNotMatch(said, /^- line 3/m);
  assert.match(said, /What Postbox counted in it: submit · comments: 2 items/);
});
