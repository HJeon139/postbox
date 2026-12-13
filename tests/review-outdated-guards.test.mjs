// #2213's guards, each held by a test: only Postbox writes an outdated thread’s record, and no update changes one; a new
// thread sent as outdated is open; an excerpt never ends on half a character; an agent reads an outdated thread's place
// on its revision; and the advertised schema leaves the outdated status out.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import { TOOL_DEFS } from '../shared/mcp-tools.mjs';
import { excerptOf } from '../shared/review-diff.mjs';
import * as arrange from './arrange.mjs';

const draft = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown', content: 'One.\nCut “this”.\nTwo.' };

function room() {
  const store = new Store(null);
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register({ name: 'mock', async folderFor() {}, fork() {}, async deliver() {} }),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: ['researcher', 'critic'].map((handle) => rt.createPersona({ handle }).id) });
  const [mine, theirs] = ['researcher', 'critic'].map((h) => arrange.agentIn(rt, t.id, h));
  const item = () => store.items(t.id).find((i) => i.block?.id === 'plan');
  return { rt, t, mine, theirs, item };
}

const FORGED = { revision: 99, excerpt: 'never said' };

test('#2213 an outdated record an agent sends is never stored, on either tool: a new thread sent as outdated is open', () => {
  const { rt, mine, item } = room();
  const own = { id: 'x', status: 'outdated', outdated: FORGED, line: 1, comments: [{ author: '@researcher', text: 'Hm.' }] };
  // A record of any shape is dropped, not refused: an echo is never the agent’s mistake to fix.
  const odd = { ...own, id: 'y', status: 'open', outdated: 'what' };
  for (const tool of /** @type {const} */ (['show_block', 'update_block'])) {
    const r = rt.toolsFor(mine.id)[tool]({ block: { ...draft, threads: [own, odd] } });
    assert.equal(r.ok, true, r.message);
    assert.deepEqual(
      item().block.threads.map((/** @type {any} */ t) => [t.id, t.status, t.outdated]),
      [
        ['x', 'open', undefined],
        ['y', 'open', undefined],
      ],
      tool,
    );
  }
});

test('#2213 a thread stored outdated without its record, as by hand, is open again once its agent sends it back', () => {
  const { rt, t, mine, item } = room();
  assert.equal(rt.toolsFor(mine.id).show_block({ block: draft }).ok, true);
  const bare = { id: 'x', status: 'outdated', line: 1, comments: [{ author: '@researcher', text: 'Hm.' }] };
  arrange.setItem(rt, t.id, item().id, { block: { ...item().block, threads: [bare] } });
  const r = rt.toolsFor(mine.id).update_block({ block: { ...draft, content: 'One.\nTwo.', threads: [bare] } });
  assert.equal(r.ok, true, r.message);
  assert.equal(item().block.threads[0].status, 'open');
});

test('#2213 no update its author can send changes an outdated thread’s place, status or record, whoever started it', () => {
  const says = (/** @type {string} */ author, /** @type {string} */ text) => ({ author, text });
  for (const starter of ['researcher', 'critic']) {
    const { rt, t, mine, theirs, item } = room();
    const threads = starter === 'researcher' ? [{ id: 'th', status: 'open', line: 2, comments: [says('@researcher', 'Cut this.')] }] : [];
    assert.equal(rt.toolsFor(mine.id).show_block({ block: { ...draft, threads } }).ok, true);
    const reply = starter === 'researcher' ? { threadId: 'th', text: 'Agreed.' } : { line: 2, text: 'Why?' };
    assert.equal(rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [reply] }).ok, true);
    // The revision that removes line 2 leaves the thread out.
    assert.equal(rt.toolsFor(mine.id).update_block({ block: { ...draft, content: 'One.\nTwo.', previous: draft.content } }).ok, true);
    const gone = item().block.threads[0];
    assert.equal(gone.status, 'outdated', starter);
    assert.match(gone.outdated.excerpt, /Cut “this”/);
    let content = 'One.\nTwo.';
    for (const status of ['open', 'resolved', 'outdated'])
      for (const outdated of [undefined, FORGED, gone.outdated])
        for (const place of [{ line: 2 }, { line: 1, col: 1, endLine: 1, endCol: 3, quote: 'One' }, {}])
          for (const revises of [false, true]) {
            if (revises) content += '\nMore.';
            const sent = { id: gone.id, status, ...place, ...(outdated ? { outdated } : {}), comments: gone.comments };
            const r = rt.toolsFor(mine.id).update_block({ block: { ...draft, content, threads: [sent] } });
            assert.equal(r.ok, true, r.message);
            assert.deepEqual(item().block.threads, [gone], `${starter}: ${JSON.stringify(sent)}`);
            // A resolve that changes nothing is said, so the author doesn’t send it again.
            if (status === 'resolved') assert.match(r.message, new RegExp(`${gone.id} is outdated: its text is gone from the draft, so it wasn’t resolved`));
            else assert.doesNotMatch(r.message, /is outdated/);
          }
    assert.ok(t);
  }
});

/** A review with the author’s own thread, on line 2 or quoting it, and what revises it. @param {any} place @param {{ replied: boolean }} how */
function ownThread(place, { replied }) {
  const { rt, mine, theirs, item } = room();
  const own = { id: 'own-1', status: 'open', ...place, comments: [{ author: '@researcher', text: 'Keep?' }] };
  assert.equal(rt.toolsFor(mine.id).show_block({ block: { ...draft, content: 'One.\nTwo.\nThree.', threads: [own] } }).ok, true);
  if (replied) assert.equal(rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [{ threadId: 'own-1', text: 'Yes.' }] }).ok, true);
  const revise = (/** @type {string} */ content, /** @type {any} */ sent) => {
    const r = rt.toolsFor(mine.id).update_block({ block: { ...draft, content, threads: [sent ?? item().block.threads[0]] } });
    assert.equal(r.ok, true, r.message);
    return item().block.threads[0];
  };
  return { revise, read: () => structuredClone(item().block.threads[0]) };
}
const ON_LINE = { line: 2 };
const ON_WORDS = { line: 2, col: 1, endLine: 2, endCol: 3, quote: 'Two' };

for (const place of [ON_LINE, ON_WORDS])
  test(`#2213 an author’s own thread ${place.quote ? 'quoting words' : 'on a line'} follows its text, wherever a copy read before puts it`, () => {
    for (const replied of [false, true]) {
      const { revise } = ownThread(place, { replied });
      assert.equal(revise('New.\nOne.\nTwo.\nThree.').line, 3, 'sent back as read, it follows');
      const gone = revise('New.\nOne.\nThree.');
      assert.deepEqual([gone.status, gone.line, gone.outdated.revision], ['outdated', 3, 2], `replied: ${replied}`);
    }
    // A copy read two revisions ago: its line is another by now.
    for (const replied of [false, true]) {
      const { revise, read } = ownThread(place, { replied });
      const stale = read();
      revise('New.\nOne.\nTwo.\nThree.');
      assert.equal(revise('Newer.\nNew.\nOne.\nTwo.\nThree.', stale).line, 4, `replied: ${replied}`);
    }
  });

test('#2213 an author that rewords a thread only it has spoken in doesn’t move it, from a copy read before or an older wording', () => {
  for (const place of [ON_LINE, ON_WORDS]) {
    const { revise, read } = ownThread(place, { replied: false });
    const first = read();
    const says = (/** @type {string} */ text) => ({ ...first, comments: [{ author: '@researcher', text }] });
    const at = (/** @type {any} */ t) => [t.line, t.quote, t.comments[0].text];
    const now = 'New.\nOne.\nTwo.\nThree.';
    assert.deepEqual(at(revise(now, says('Keep this?'))), [3, first.quote, 'Keep this?'], 'reworded on a copy with its old line');
    assert.deepEqual(at(revise(`${now}\nFour.`, first)), [3, first.quote, 'Keep?'], 'and its first wording sent again');
    // Nor where it names another line: to comment there, its author deletes it and starts another.
    assert.equal(revise(`${now}\nFour.\nFive.`, { id: 'own-1', status: 'open', line: 1, comments: [{ author: '@researcher', text: 'This one.' }] }).line, 3);
  }
});

test('#2213 a review that changes format outdates every thread on what it no longer has, and back again moves none onto the new text', () => {
  const { rt, mine, theirs, item } = room();
  const tools = rt.toolsFor(mine.id);
  assert.equal(tools.show_app({ id: 'one', title: 'One', code: '<p>1</p>', permissions: [] }).ok, true);
  assert.equal(tools.show_block({ block: draft }).ok, true);
  assert.equal(rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [{ line: 2, text: 'Why?' }] }).ok, true);
  const { content: _c, format: _f, ...rest } = draft;
  assert.equal(tools.update_block({ block: { ...rest, format: 'app', appId: 'one' } }).ok, true);
  const [gone] = item().block.threads;
  assert.deepEqual([gone.status, gone.outdated.excerpt], ['outdated', draft.content]);
  assert.equal(rt.toolsFor(theirs.id).review_block({ blockId: 'plan', revision: 2, comments: [{ anchor: 'title', text: 'Bigger.' }] }).ok, true);
  const r = tools.update_block({ block: { ...draft, content: 'Other.\nText.\nHere.' } });
  assert.equal(r.ok, true, r.message);
  const [first, part] = item().block.threads;
  assert.deepEqual(first, gone);
  assert.deepEqual(
    [part.status, part.anchor, part.outdated],
    ['outdated', 'title', { revision: 2, excerpt: 'title', row: 0 }],
    'a comment on the app’s part is kept too',
  );
});

test('#2213 a quote that isn’t at its stored place is looked for, even on a line the revision keeps', () => {
  const { rt, t, mine, theirs, item } = room();
  assert.equal(rt.toolsFor(mine.id).show_block({ block: draft }).ok, true);
  assert.equal(
    rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [{ line: 1, col: 1, endLine: 1, endCol: 4, quote: 'One.', text: 'Hm.' }] }).ok,
    true,
  );
  // As a version before this one could leave it: on the next line, quoting words that line doesn’t have.
  const threads = item().block.threads.map((/** @type {any} */ th) => ({ ...th, line: 3, endLine: 3 }));
  arrange.setItem(rt, t.id, item().id, { block: { ...item().block, threads } });
  assert.equal(rt.toolsFor(mine.id).update_block({ block: { ...draft, content: `${draft.content}\nMore.` } }).ok, true);
  assert.equal(item().block.threads[0].line, 1);
});

test('#2213 a resolved thread whose text is gone, sent back resolved, needs no word to its author', () => {
  const { rt, mine, theirs, item } = room();
  assert.equal(rt.toolsFor(mine.id).show_block({ block: draft }).ok, true);
  assert.equal(rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [{ line: 2, text: 'Why?' }] }).ok, true);
  const send = (/** @type {string} */ content) =>
    rt
      .toolsFor(mine.id)
      .update_block({ block: { ...draft, content, threads: item().block.threads.map((/** @type {any} */ th) => ({ ...th, status: 'resolved' })) } });
  // Its starter resolves it (#2216): resolved by the author, it would be addressed.
  assert.equal(rt.toolsFor(theirs.id).review_block({ blockId: 'plan', resolve: ['critic-1'] }).ok, true);
  const r = send('One.\nTwo.');
  assert.deepEqual([item().block.threads[0].status, Boolean(item().block.threads[0].outdated)], ['resolved', true]);
  assert.doesNotMatch(r.message, /outdated/);
  assert.doesNotMatch(send('One.\nTwo.\nMore.').message, /outdated/);
});

test('#2213 an excerpt around a line of odd length never leaves half a character at either edge', () => {
  const wide = '😀'.repeat(600);
  for (const own of ['S', 'Sh', 'Sho', 'Shor', 'Short']) {
    const x = excerptOf([wide, wide, own, wide, wide], 3, 3).excerpt;
    assert.doesNotMatch(x, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/, own);
  }
});

test('#2213 an agent reads an outdated quote by its quote, and a correction on it names its revision', async () => {
  const { rt, t, mine, theirs, item } = room();
  assert.equal(rt.toolsFor(mine.id).show_block({ block: draft }).ok, true);
  const quote = { line: 2, col: 5, endLine: 2, endCol: 10, quote: '“this”', text: 'Why?' };
  assert.equal(rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [quote] }).ok, true);
  rt.act(t.id, item().id, 'submit', { verdict: 'comment', comments: [{ line: 1, text: 'Hm.' }] }, 1);
  item().answer.read = true;
  assert.equal(rt.toolsFor(mine.id).update_block({ block: { ...draft, content: 'Two.', previous: draft.content } }).ok, true);
  const read = rt.toolsFor(theirs.id).read_message({ id: 'plan' });
  assert.match(read.message, /“this”” of revision 1, whose text is gone \(outdated/, 'its quote, with no “it was” line');
  /** @type {any[]} */
  const sent = [];
  const send = rt.delivery.send.bind(rt.delivery);
  rt.delivery.send = (/** @type {any} */ e) => {
    sent.push(e);
    return send(e);
  };
  const mineThread = item().block.threads.find((/** @type {any} */ x) => x.id.startsWith('you-'));
  assert.equal(mineThread.status, 'outdated');
  rt.act(t.id, item().id, '@correct', { threadId: mineThread.id, text: 'Hm, really.' });
  const ev = sent.find((e) => e.message?.event?.action === 'correct')?.message.event;
  assert.equal(ev?.values.onRevision, 1, 'the correction names the revision its place is on');
});

test('#2213 the advertised schema leaves the outdated status out: an agent sends back what it read', () => {
  const update = TOOL_DEFS.find((d) => d.name === 'update_block').inputSchema.properties.block;
  const review = (update.anyOf ?? []).find((s) => s.properties?.type?.enum?.[0] === 'review') ?? update;
  const status = review.properties.threads.items.properties.status;
  assert.equal(status.enum.includes('outdated'), false);
  assert.ok(status.enum.includes('open'));
});

test('#2213 an outdated quote’s excerpt holds every line it was on, and two on each side', () => {
  const { rt, mine, theirs, item } = room();
  const lines = ['Zero.', 'One.', 'Two.', 'Three.', 'Four.', 'Five.', 'Six.', 'Seven.'];
  const block = { ...draft, content: lines.join('\n') };
  assert.equal(rt.toolsFor(mine.id).show_block({ block }).ok, true);
  const quote = { line: 3, col: 1, endLine: 5, endCol: 5, quote: 'Two.\nThree.\nFour.', text: 'Why these?' };
  assert.equal(rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [quote] }).ok, true);
  const r = rt.toolsFor(mine.id).update_block({ block: { ...block, content: 'Zero.\nSeven.' } });
  assert.equal(r.ok, true, r.message);
  assert.equal(item().block.threads[0].outdated.excerpt, lines.slice(0, 7).join('\n'));
});

test('#2213 an agent reads the line its outdated comment was on, though a long line above it was cut', () => {
  const { rt, mine, theirs } = room();
  const block = { ...draft, content: [`${'long '.repeat(300)}`, `${'longer '.repeat(300)}`, 'The line.', 'Below.'].join('\n') };
  assert.equal(rt.toolsFor(mine.id).show_block({ block }).ok, true);
  assert.equal(rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why?' }] }).ok, true);
  assert.equal(rt.toolsFor(mine.id).update_block({ block: { ...block, content: 'Below.' } }).ok, true);
  assert.match(rt.toolsFor(theirs.id).read_message({ id: 'plan' }).message, /whose text is gone \(it was “The line\.”\)/);
});

test('#2213 an author’s own thread no one replied in goes when an update leaves it out', () => {
  const { rt, mine, item } = room();
  const own = { id: 'own-1', status: 'open', line: 2, comments: [{ author: '@researcher', text: 'Keep?' }] };
  assert.equal(rt.toolsFor(mine.id).show_block({ block: { ...draft, threads: [own] } }).ok, true);
  assert.equal(rt.toolsFor(mine.id).update_block({ block: { ...draft, content: `${draft.content}\nMore.` } }).ok, true);
  assert.deepEqual(item().block.threads ?? [], []);
});
