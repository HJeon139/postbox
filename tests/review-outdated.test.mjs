// #2213: a sent review thread whose text is gone after a revision is outdated, never moved onto other text. A quote found
// exactly once in the new text follows it anywhere; found more than once, only a match within 20 lines of where it was.
// A line comment follows its line only where the diff keeps it, in place or moved with a block (the owner’s ruling of
// 11 December 2026). An outdated thread keeps its quote and place on the
// revision it was on, and an excerpt: its lines and two on each side, up to 1,000 characters
// (designs/review-experience.md, “Threads: states, collapse and the comment log”, and decision 9).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { keepReviewThreads } from '../server/review-comments.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import { validateBlock } from '../shared/catalog.mjs';
import { forgedOutdated, onDraft } from '../shared/review-comments.mjs';
import { EXCERPT_MAX, excerptOf, findQuote } from '../shared/review-diff.mjs';
import { followLines, keptLines } from '../shared/review-follow.mjs';
import * as arrange from './arrange.mjs';

/** n numbered filler lines, each its own text. @param {number} n @param {string} [tag] */
const filler = (n, tag = 'f') => Array.from({ length: n }, (_v, i) => `${tag}${i + 1}`);

test('#2213 a quote found once follows it anywhere; found more than once, only within 20 lines; else nowhere', () => {
  const text = [...filler(40), 'the budget rises', ...filler(5, 'g')].join('\n');
  assert.deepEqual(findQuote(text, 'budget', 1), { line: 41, col: 5, endLine: 41, endCol: 10 }, 'once: anywhere, 40 lines away');
  const twice = ['width one', ...filler(30), 'width two', ...filler(30, 'g'), 'width three'].join('\n');
  assert.equal(findQuote(twice, 'width', 40)?.line, 32, 'more than once: the nearest within 20 lines');
  assert.equal(findQuote(twice, 'width', 47)?.line, 32);
  const far = ['width one', ...filler(30), 'width two'].join('\n');
  assert.equal(findQuote(far, 'width', 60), null, 'more than once and none within 20 lines: nowhere');
  assert.equal(findQuote(far, 'gone', 1), null);
});

test('#2213 past the line diff’s budget, lines found once on each side still pair, in order', () => {
  // About 2,100 lines changed at both ends, so the changed middle is past the cells the line diff fills.
  const was = filler(2100, 'w');
  const now = ['Top.', ...was.slice(1, -1), 'Bottom.'];
  const kept = keptLines(was, now);
  assert.equal(kept.get(1000), 1000);
  assert.equal(kept.has(1), false, 'a changed line isn’t kept');
});

test('#2213 a person’s draft on a quote that’s there twice, far apart, says its text changed', () => {
  const v1 = ['a', 'the width', 'b'].join('\n');
  const v2 = ['a', 'b', ...filler(30), 'the width', ...filler(30, 'g'), 'the width'].join('\n');
  const [c] = followLines([{ line: 2, col: 5, endLine: 2, endCol: 9, quote: 'width', text: 'Why?' }], v1, v2);
  assert.equal(c.gone, 'width', 'it isn’t put on either');
});

/** A review item as it was, with a reviewer’s threads, at a revision. */
function item(content, threads, revision = 3) {
  return {
    handle: 'author',
    revision,
    block: { id: 'plan', type: 'review', format: 'markdown', content, threads },
    reviews: [{ handle: 'critic', revision, threads: threads.map((t) => t.id) }],
  };
}
const said = [{ author: '@critic', text: 'Why?' }];

test('#2213 a thread whose quote is gone is outdated, with its quote, its revision and an excerpt, on no other text', () => {
  const was = ['# Plan', '', 'One.', 'Two.', 'The width is fixed.', 'Four.', 'Five.', 'Six.', 'Also width here.'].join('\n');
  const now = ['# Plan', '', 'One.', 'Two.', 'Four.', 'Five.', 'Six.', 'Also width here.'].join('\n');
  const quoted = { id: 'critic-1', status: 'open', line: 5, col: 5, endLine: 5, endCol: 9, quote: 'width', comments: said };
  // “width” is still there once, on line 8 now, 3 lines away: a quote found once follows it, so pick a longer one.
  const gone = { ...quoted, id: 'critic-2', col: 5, endCol: 19, quote: 'width is fixed.' };
  const out = keepReviewThreads(item(was, [gone]), { content: now, threads: [] });
  const [t] = out.threads;
  assert.equal(t.status, 'outdated');
  assert.deepEqual(
    { line: t.line, col: t.col, endLine: t.endLine, endCol: t.endCol, quote: t.quote },
    { line: 5, col: 5, endLine: 5, endCol: 19, quote: 'width is fixed.' },
    'its place on the revision it was on',
  );
  assert.deepEqual(t.outdated, { revision: 3, excerpt: ['One.', 'Two.', 'The width is fixed.', 'Four.', 'Five.'].join('\n') });
  assert.deepEqual(onDraft(out), [], 'and it is off the draft');
  const v = validateBlock({ ...item(was, []).block, ...out, version: 1, title: 't', fallback: 'f' });
  assert.equal(v.ok, true, `the catalog takes it: ${v.errors?.join(' ')}`);
});

test('#2213 a line comment on a changed line is outdated; one on a line moved alone too; a resolved one keeps its status', () => {
  const was = ['# Plan', '', 'Keep me.', 'Change me.', 'Move me.', 'End.'].join('\n');
  const now = ['# Plan', '', 'Keep me.', 'Changed.', 'End.', ...filler(30), 'Move me.'].join('\n');
  const at = (id, line, status = 'open') => ({ id, status, line, comments: said });
  const out = keepReviewThreads(item(was, [at('a', 3), at('b', 4), at('c', 5), at('d', 4, 'resolved')]), { content: now, threads: [] });
  const by = Object.fromEntries(out.threads.map((t) => [t.id, t]));
  assert.equal(by.a.line, 3);
  assert.equal(by.b.status, 'outdated');
  assert.equal(by.b.outdated.excerpt, ['', 'Keep me.', 'Change me.', 'Move me.', 'End.'].join('\n'));
  // A line moved alone is no block the diff keeps (decision 9, 11 December 2026): its text found once isn’t enough.
  assert.equal(by.c.status, 'outdated', 'a line moved alone goes outdated');
  assert.equal(by.d.status, 'resolved', 'a resolved thread stays resolved');
  assert.equal(by.d.outdated?.revision, 3, 'and leaves the draft as outdated too');
  assert.deepEqual(
    onDraft(out).map((t) => t.id),
    ['a'],
  );
});

test('#2213 an outdated thread is never placed again, and the author can’t reopen it', () => {
  const was = ['a', 'Gone soon.', 'b'].join('\n');
  const v2 = ['a', 'b'].join('\n');
  const first = keepReviewThreads(item(was, [{ id: 'x', status: 'open', line: 2, comments: said }]), { content: v2, threads: [] });
  const v3 = ['a', 'Gone soon.', 'b'].join('\n');
  const again = keepReviewThreads(item(v2, first.threads, 4), { content: v3, threads: [{ ...first.threads[0], status: 'open' }] });
  assert.deepEqual(again.threads[0], first.threads[0], 'it stays as it was outdated, on revision 3');
});

test('#2213 an excerpt is cut to 1,000 characters', () => {
  const long = 'w'.repeat(900);
  const was = [long, long, 'The quoted line.', long, long].join('\n');
  const out = keepReviewThreads(item(was, [{ id: 'x', status: 'open', line: 3, comments: said }]), { content: 'Other.', threads: [] });
  assert.ok(out.threads[0].outdated.excerpt.length <= EXCERPT_MAX);
  assert.equal(EXCERPT_MAX, 1000);
  assert.match(out.threads[0].outdated.excerpt, /The quoted line\./, 'and keeps the thread’s own line');
});

/** A room where @critic comments on line 2 of @researcher’s review, and @researcher revises that line away. */
function roomWithOutdated() {
  const store = new Store(null);
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register({ name: 'mock', async folderFor() {}, fork() {}, async deliver() {} }),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const personas = ['researcher', 'critic'].map((handle) => rt.createPersona({ handle }).id);
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: personas });
  const [mine, theirs] = ['researcher', 'critic'].map((h) => arrange.agentIn(rt, t.id, h));
  const draft = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown', content: 'One.\nCut this.\nTwo.' };
  assert.equal(rt.toolsFor(mine.id).show_block({ block: draft }).ok, true);
  assert.equal(
    rt.toolsFor(theirs.id).review_block({
      blockId: 'plan',
      comments: [
        { line: 2, text: 'Why cut?' },
        { line: 3, text: 'Keep.' },
      ],
    }).ok,
    true,
  );
  const r = rt.toolsFor(mine.id).update_block({ block: { ...draft, content: 'One.\nTwo.', previous: draft.content } });
  assert.equal(r.ok, true, r.message);
  const item = () => store.items(t.id).find((i) => i.block?.id === 'plan');
  return { rt, mine, theirs, draft, item };
}

test('#2213 an agent reads an outdated thread with the revision its place is on', () => {
  const { rt, theirs } = roomWithOutdated();
  const read = rt.toolsFor(theirs.id).read_message({ id: 'plan' });
  assert.match(read.message, /Comments on line 2 of revision 1, whose text is gone \(it was “Cut this\.”\) \(outdated, thread critic-1\):/);
});

test('#2213 an agent that sends threads back with the status it read, outdated, has its revision applied', () => {
  const { rt, mine, draft, item } = roomWithOutdated();
  assert.equal(item().block.threads[0].status, 'outdated');
  // As read_message gives them: “outdated”, without the record Postbox keeps; one it may also call outdated wrongly.
  const read = item().block.threads.map(({ outdated: _, ...t }) => ({ ...t, status: 'outdated' }));
  const r = rt.toolsFor(mine.id).update_block({ block: { ...draft, content: 'One.\nTwo.\nThree.', previous: 'One.\nTwo.', threads: read } });
  assert.equal(r.ok, true, r.message);
  assert.equal(item().revision, 3);
  const [gone, kept] = item().block.threads;
  assert.deepEqual([gone.status, gone.outdated?.revision], ['outdated', 1], 'the outdated one keeps its record');
  assert.equal(kept.status, 'open', 'and one Postbox didn’t mark keeps its stored status');
  assert.equal(kept.outdated, undefined);
});

test('#2213 after what an agent sent is read back, an outdated thread with no record is refused', () => {
  assert.deepEqual(
    forgedOutdated([
      { id: 'a', status: 'outdated' },
      { id: 'b', status: 'outdated', outdated: { revision: 1, excerpt: '' } },
    ]),
    ['threads[0]: only Postbox marks a thread outdated, when its text goes.'],
  );
});

test('#2213 a reviewer’s thread the author sends back, as its text goes, is outdated, whatever status it sends', () => {
  const was = ['a', 'Gone soon.', 'b'].join('\n');
  const t = { id: 'x', status: 'open', line: 2, comments: said };
  for (const sent of ['open', 'resolved']) {
    const out = keepReviewThreads(item(was, [t]), {
      content: 'a\nb',
      threads: [{ ...t, status: sent, comments: [...said, { author: '@author', text: 'Fixed.' }] }],
    });
    assert.equal(out.threads[0].status, 'outdated', sent);
    assert.equal(out.threads[0].comments.at(-1).text, 'Fixed.');
  }
});

test('#2213 an excerpt’s edges never split a character, and stay within 1,000 characters', () => {
  const wide = '😀'.repeat(600);
  const x = excerptOf([wide, wide, 'Short.', wide, wide], 3, 3);
  assert.ok(x.length <= EXCERPT_MAX);
  assert.doesNotMatch(x, /^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/, 'no half of a pair at either end');
  assert.doesNotMatch(x, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/, 'nor anywhere');
  assert.match(x, /\nShort\.\n/);
});

test('#2213 an excerpt’s guards: its own lines past 1,000 characters are cut alone, and a line past the end keeps the end', () => {
  const long = 'x'.repeat(1500);
  assert.equal(excerptOf(['a', long, 'b'], 2, 2), 'x'.repeat(EXCERPT_MAX), 'no room for the lines around it');
  assert.equal(excerptOf(['a', 'b', 'c', 'd'], 9, 9), 'b\nc\nd', 'a thread stored past the text’s end keeps its last lines');
  assert.equal(excerptOf([], 1, 1), '');
});

// The owner’s ruling of 11 December 2026 on #2232 (decision 9): a line comment follows only when the diff keeps its
// line, in place or moved with a block around it, never by a match of its text alone.
const lineThread = (id, line) => ({ id, status: 'open', line, comments: said });
const placedLine = (was, now, line) => keepReviewThreads(item(was.join('\n'), [lineThread('x', line)]), { content: now.join('\n'), threads: [] }).threads[0];

test('#2213 a comment on function a’s closing brace goes outdated when a is deleted, not onto b’s', () => {
  const was = ['function a() {', '  return 1;', '}', 'function b() {', '  return null;', '}'];
  const t = placedLine(was, ['function b() {', '  return null;', '}'], 3);
  assert.equal(t.status, 'outdated');
  assert.equal(t.line, 3, 'kept where it was, on the revision it was on');
});

test('#2213 a comment on a deleted function’s “return null;” goes outdated, not onto another one’s', () => {
  const was = ['function a() {', '  return null;', '}', '', 'function b() {', '  return null;', '}'];
  const t = placedLine(was, ['function b() {', '  return null;', '}'], 2);
  assert.equal(t.status, 'outdated');
});

test('#2213 a comment on a blank line whose paragraph went goes outdated, not onto another blank line', () => {
  const t = placedLine(['Intro.', '', 'Deleted paragraph.', '', 'End.'], ['Intro.', '', 'End.'], 4);
  assert.equal(t.status, 'outdated');
});

test('#2213 a line the diff keeps follows it: shifted by lines added above, or moved with the block around it', () => {
  const was = ['# Plan', '', 'Keep me.', 'Also me.', '', 'Tail.'];
  assert.equal(placedLine(was, ['# Plan', 'New.', 'New too.', '', 'Keep me.', 'Also me.', '', 'Tail.'], 3).line, 5);
  const moved = ['# Plan', '', 'Tail.', ...filler(30), 'Keep me.', 'Also me.', ''];
  const t = placedLine(was, moved, 4);
  assert.deepEqual([t.status, t.line], ['open', 35], 'a paragraph moved 30 lines keeps its comment');
  assert.equal(placedLine(was, ['# Plan', '', 'Keep me, changed.', 'Also me.', '', 'Tail.'], 3).status, 'outdated', 'a changed line goes outdated');
});
