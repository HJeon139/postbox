// What an author’s update does to its review’s comments: sheet 6 of designs/review-cases.md (#2217), on the real Runtime.
// Each test is named for its row. How a status changes is in review-updates-status.test.mjs, and what’s true in any order
// in review-model.test.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PERSON } from '../shared/review-comments.mjs';
import { LINES, on, room, says } from './review-updates-fixture.mjs';

const own = (/** @type {string} */ text) => says('@author', text);
const critic = (/** @type {string} */ text) => says('@critic', text);

test('6.1 a comment the update doesn’t name stays as it was and where it was, its author’s own included', () => {
  const threads = [on('a', { by: '@author' }), on('b', { status: 'addressed' }), on('c', { by: PERSON, status: 'resolved' }), on('d', { gone: true })];
  const s = room(threads);
  s.send({ title: 'Renamed' });
  assert.deepEqual(s.threads(), threads);
  s.send({ threads: [{ id: 'c', comments: [{ text: 'One more.' }] }] });
  assert.deepEqual(
    s.threads().map((/** @type {any} */ t) => t.id),
    ['a', 'b', 'c', 'd'],
    'and in its place in the list',
  );
  assert.deepEqual([s.thread('a'), s.thread('b'), s.thread('d')], [threads[0], threads[1], threads[3]]);
});

test('6.2 a comment sent back whole, or as a page shows it, changes nothing in any status, and the answer says so', () => {
  const more = [own('First.'), critic('No.'), own('Second.'), critic('Yes.')];
  const threads = [
    on('a', { more }),
    on('b', { more, status: 'addressed' }),
    on('c', { more, status: 'resolved' }),
    on('d', { more, gone: true }),
    on('e', { more, by: '@author', status: 'resolved', gone: true }),
  ];
  const page = (/** @type {any} */ t) => ({ ...t, comments: [t.comments[0], ...t.comments.slice(-2)] });
  for (const sent of [threads, threads.map(page)]) {
    const s = room(threads);
    assert.match(s.send({ threads: sent }), /^Nothing in plan changed/);
    assert.deepEqual(s.threads(), threads);
    assert.match(s.send({ title: 'Again', threads: sent }), /Nothing was new in a, b, c, d and e, so they’re as they were\./);
    assert.deepEqual(s.threads(), threads);
  }
});

test('6.3 the same with one new comment adds that one, last, also from a copy read before others replied', () => {
  const more = [own('First.'), critic('No.'), own('Second.'), critic('Yes.')];
  const thread = on('a', { more });
  for (let n = 1; n <= thread.comments.length; n++) {
    const s = room([thread]);
    s.short([{ ...thread, comments: [...thread.comments.slice(0, n), own('New.')] }]);
    assert.deepEqual(s.thread('a').comments, [...thread.comments, own('New.')], `a copy of its first ${n}`);
  }
});

test('6.4 “Done.” is added once someone has spoken since the last “Done.”, and before that it’s the same call again', () => {
  const s = room([on('a', { more: [own('Done.')] }), on('b', { more: [own('Done.'), critic('Not yet.')] })]);
  const said = s.short(['a', 'b'].map((id) => ({ id, comments: [{ text: 'Done.' }] })));
  assert.deepEqual(s.words('a'), ['@critic Why?', '@author Done.']);
  assert.deepEqual(s.words('b'), ['@critic Why?', '@author Done.', '@critic Not yet.', '@author Done.']);
  assert.match(said, /a already has those words, so they weren’t added again\./);
  // In a copy too: its first “Done.” is the one there, and its second is new.
  const more = [own('Done.'), critic('Not yet.')];
  const c = room([on('c', { more })]);
  c.short([{ id: 'c', comments: [critic('Why?'), ...more, own('Done.')] }]);
  assert.deepEqual(c.thread('c').comments, [critic('Why?'), ...more, own('Done.')]);
});

test('6.5 one of its comments sent with a word changed is added as new, and the old one stays', () => {
  const more = [own('First.'), critic('No.'), own('Second.')];
  for (const i of [1, 3]) {
    const s = room([on('a', { more })]);
    const copy = structuredClone(s.thread('a').comments);
    copy[i].text = 'Reworded.';
    s.short([{ id: 'a', comments: copy }]);
    assert.deepEqual(s.thread('a').comments, [critic('Why?'), ...more, own('Reworded.')]);
  }
});

test('6.6 words in another’s name are left out, in a reply, a copy and a new comment, and the answer says so', () => {
  for (const author of ['you', 'The person', '@perf', '@critic']) {
    const s = room([on('a'), on('b')]);
    const said = s.short([
      { id: 'a', comments: [{ text: 'Mine.' }, { author, text: 'Ship it.' }] },
      { id: 'b', comments: [critic('Why?'), { author, text: 'Ship it.' }] },
      { id: 'c', line: 3, comments: [{ author, text: 'Ship it.' }] },
    ]);
    assert.deepEqual([s.words('a'), s.words('b'), s.thread('c')], [['@critic Why?', '@author Mine.'], ['@critic Why?'], undefined], author);
    assert.match(said, /2 comments in another name weren’t added \(a and b\): update_block adds only yours\./);
    assert.match(said, /c was left out: its words are in another name/);
  }
});

test('6.7 a new comment under a taken id is left out, and isn’t a reply there, unless it’s sent resolved', () => {
  const s = room([on('a'), on('b', { by: '@author', status: 'resolved' })]);
  const entry = (/** @type {string} */ id, /** @type {any} */ with_) => ({ id, line: 7, comments: [{ text: 'Is this right?' }], ...with_ });
  const said = s.short([entry('a', {}), entry('b', { status: 'open' })]);
  assert.match(said, /^Nothing in plan changed/);
  assert.match(said, /a was left out: that id is a comment on line 2\. Use a new id for a new comment, or leave line out to reply there\./);
  // Its own place, or none, is a reply, and so is an answer from before its line moved.
  s.short([entry('a', { line: 2 }), entry('a', { line: undefined, comments: [{ text: 'And this?' }] })]);
  s.short([entry('a', { status: 'resolved', comments: [{ text: 'Done.' }] })]);
  assert.deepEqual(s.words('a'), ['@critic Why?', '@author Is this right?', '@author And this?', '@author Done.']);
  assert.equal(s.thread('a').line, 2);
});

test('6.7 a reply to a comment this update’s text moves goes by its line before or after', () => {
  for (const line of [2, 3]) {
    const s = room([on('a')]);
    s.send({ content: ['New.', ...LINES].join('\n'), threads: [{ id: 'a', line, comments: [{ text: 'Moved.' }] }] });
    assert.deepEqual([s.thread('a').line, s.words('a').at(-1)], [3, '@author Moved.']);
  }
});

test('6.8 an entry with neither a status nor a comment is left out, whether the review has the comment or not', () => {
  const s = room([on('a')]);
  const said = s.short([{ id: 'a' }, { id: 'a', comments: [] }, { id: 'nope', line: 3 }]);
  assert.equal(said.match(/a was left out: it has neither a status nor a comment\./g)?.length, 2);
  assert.match(said, /nope was left out/);
});

test('6.13 the same call twice adds, opens and asks nothing the second time', async () => {
  const s = room([on('a'), on('b', { more: [own('Hm.'), critic('So?')] }), on('c', { gone: true })]);
  const call = {
    threads: [
      { id: 'a', status: 'resolved', comments: [{ text: 'Done.' }] },
      { id: 'b', comments: [{ text: 'I’d keep it.' }] },
      { id: 'c', status: 'resolved', comments: [{ text: 'Done.' }] },
      { id: 'note', line: 5, comments: [{ text: 'Right?' }] },
    ],
  };
  s.send(call);
  await s.settle();
  const was = structuredClone(s.item());
  const asked = s.rereviews('critic').length;
  assert.equal(asked, 1);
  s.send(call);
  await s.settle();
  assert.deepEqual([s.item().block, s.item().revision, s.rereviews('critic').length], [was.block, was.revision, asked]);
});

test('6.15 last round’s reply, sent along with the next, doesn’t open a comment settled since, whatever status it carries', () => {
  const more = [own('Done.'), critic('Thanks.')];
  const settled = [on('a', { more, status: 'resolved' }), on('b', { more, gone: true }), on('c', { more, by: '@author', status: 'resolved' })];
  for (const status of [undefined, 'open', 'resolved']) {
    const s = room(settled);
    const said = s.short(settled.map(({ id }) => ({ id, ...(status ? { status } : {}), comments: [{ text: 'Done.' }] })));
    assert.deepEqual(s.threads(), settled, String(status));
    assert.match(said, /a, b and c already have those words, so they weren’t added again\./);
  }
  const s = room([on('a', { more })]);
  s.short([{ id: 'a', comments: [{ text: 'Done.' }] }]);
  assert.equal(s.words('a').length, 4, 'on an open one, it’s an answer to what was said since');
});

test('6.16 a bare handle, another case, “The person”, no name, threadId and no comments are each read as meant', () => {
  const thread = on('a', { by: PERSON, more: [critic('Agreed.'), own('Noted.')] });
  for (const names of [
    ['The person', 'critic', 'Author'],
    ['You', '@Critic', undefined],
    [undefined, undefined, undefined],
    ['@person', 'CRITIC', '@author'],
  ]) {
    const s = room([thread]);
    const copy = thread.comments.map((c, i) => ({ text: c.text, ...(names[i] ? { author: names[i] } : {}) }));
    const said = s.short([{ threadId: 'a', comments: [...copy, { text: 'New.' }] }]);
    assert.deepEqual(s.thread('a').comments, [...thread.comments, own('New.')], names.join());
    assert.doesNotMatch(said, /another name/);
  }
  const s = room([thread]);
  s.short([{ threadId: 'a', id: 'a', status: 'resolved', comments: [] }]);
  assert.equal(s.thread('a').status, 'addressed');
  assert.match(s.short([{ threadId: 'a', id: 'b', status: 'resolved' }]), /b was left out: its id and its threadId differ\./);
});

test('6.16 in a copy that names someone else, a comment with no name is its author’s own, though another said the same', () => {
  const s = room([on('a', { more: [critic('Agreed.')] })]);
  s.short([{ id: 'a', comments: [critic('Why?'), { text: 'Agreed.' }] }]);
  assert.deepEqual(s.words('a'), ['@critic Why?', '@critic Agreed.', '@author Agreed.']);
});

test('6.16 another’s words with no name, sent before the answer to them, stay theirs; sent alone, they’re the author’s', () => {
  const more = [own('Done.'), critic('Still wrong.')];
  const s = room([on('a', { more }), on('b', { more })]);
  s.short([
    { id: 'a', status: 'resolved', comments: [{ text: 'Still wrong.' }, { text: 'Fixed.' }] },
    { id: 'b', comments: [{ text: 'Still wrong.' }] },
  ]);
  assert.deepEqual(s.thread('a').comments, [critic('Why?'), ...more, own('Fixed.')]);
  assert.deepEqual(s.thread('b').comments, [critic('Why?'), ...more, own('Still wrong.')]);
});

test('6.16 a field sent as null is one not sent', () => {
  const s = room([on('a')]);
  s.short([{ id: null, threadId: 'a', status: null, line: null, comments: [{ text: 'Hm.', author: null }] }]);
  assert.deepEqual(s.words('a'), ['@critic Why?', '@author Hm.']);
  s.short([{ id: 'a', status: 'resolved', comments: null }]);
  assert.equal(s.thread('a').status, 'addressed');
});

test('6.17 a new comment whose place isn’t in the draft is left out, and the review still takes everyone else’s', async () => {
  const s = room([on('a')]);
  const note = (/** @type {string} */ id, /** @type {any} */ place) => ({ id, comments: [{ text: 'Hm.' }], ...place });
  const said = s.short([
    note('past', { line: 40 }),
    note('quote', { line: 2, col: 1, endLine: 2, endCol: 4, quote: 'Nope' }),
    note('half', { line: 2, quote: 'Line' }),
    note('part', { anchor: 'line 2' }),
    note('fine', { line: 2, col: 1, endLine: 2, endCol: 4, quote: 'Line', anchor: 'line 2' }),
  ]);
  assert.match(said, /The rest was applied\. past was left out: the draft has 10 lines\./);
  assert.match(said, /quote was left out: its quote isn’t the text at those columns, which is “Line”/);
  assert.match(said, /half was left out: a comment on a selection needs line, col, endLine, endCol and quote\./);
  assert.match(said, /part was left out: a markdown review’s comment is on a line\./);
  assert.deepEqual(s.thread('fine'), { id: 'fine', status: 'open', line: 2, col: 1, endLine: 2, endCol: 4, quote: 'Line', comments: [own('Hm.')] });
  const r = s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', revision: 2, comments: [{ line: 9, text: 'And this?' }] });
  assert.equal(r.ok, true, r.message);
  await s.settle();
});

test('6.18 an id nobody has, sent resolved or with no place, is a mistyped one, not a new comment', () => {
  const s = room([on('critic-1')]);
  for (const entry of [
    { id: 'critc-1', status: 'resolved', comments: [{ text: 'Done.' }] },
    { id: 'critc-1', status: 'resolved', line: 2, comments: [{ text: 'Done.' }] },
    { id: 'critc-1', comments: [{ text: 'Done.' }] },
    { id: 'critc-1', status: 'open' },
  ])
    assert.match(s.short([entry]), /critc-1 was left out: the review has no thread with that id\. A new comment needs a place, such as line/);
  assert.equal(s.threads().length, 1);
});

test('6.19 only the entry that doesn’t fit is left out, and one that resolves makes room for the next', () => {
  const full = on('full', { more: Array.from({ length: 49 }, (_v, i) => critic(`${i}`)) });
  const s = room([full, ...Array.from({ length: 199 }, (_v, i) => on(`o${i}`, { by: '@author' }))]);
  const said = s.short([
    { id: 'full', comments: [{ text: 'One more.' }] },
    { id: 'early', line: 1, comments: [{ text: 'New.' }] },
    { id: 'o7', status: 'resolved' },
    { id: 'late', line: 1, comments: [{ text: 'New.' }] },
  ]);
  assert.match(said, /full was left out: a thread holds up to 50 comments\. Send its status alone, start a new comment, or change the text\./);
  assert.match(said, /early was left out: a review has up to 200 open threads/);
  assert.deepEqual([s.thread('full').comments.length, s.thread('early'), s.thread('late').status], [50, undefined, 'open']);
  s.short([{ id: 'full', status: 'resolved' }]);
  assert.equal(s.thread('full').status, 'addressed', 'its status alone still fits');
});

test('6.20 a second entry for one comment is decided on what the first left', () => {
  const s = room([on('a')]);
  s.short([
    { id: 'a', status: 'resolved', comments: [{ text: 'Done.' }] },
    { id: 'a', status: 'resolved', comments: [{ text: 'Done.' }] },
    { id: 'a', status: 'open', comments: [{ text: 'No, wait.' }] },
    { id: 'n', line: 3, comments: [{ text: 'New.' }] },
    { id: 'n', comments: [{ text: 'And more.' }] },
  ]);
  assert.deepEqual([s.words('a'), s.thread('a').status], [['@critic Why?', '@author Done.', '@author No, wait.'], 'open']);
  assert.deepEqual(s.words('n'), ['@author New.', '@author And more.']);
});

test('6.21 an entry of the wrong shape is named by its id or its place, past five they’re counted, and the rest applies', () => {
  const s = room([on('a')]);
  const said = s.short([
    { id: 'a', comments: [{ text: 'x'.repeat(4001) }] },
    'Done.',
    { status: 'resolved' },
    { id: 'a', comments: ['Done.'] },
    { id: 'a', text: 'Done.' },
    { id: 'a', status: 'done' },
    { id: 'a', comments: [{ text: ' \n' }] },
    null,
    { id: 'a', status: 'resolved' },
  ]);
  assert.match(said, /The rest was applied\. a was left out: comments\[0\]\.text is longer than 4,000 characters\./);
  assert.match(said, /threads\[1\] was left out: it must be an object, not a string\. threads\[2\] was left out: it has no id\./);
  assert.match(said, /a was left out: it has an unknown field “text”\. 3 more were left out\./);
  assert.equal(s.thread('a').status, 'addressed');
  const list = s.call({ id: 'plan', threads: { id: 'a' } });
  assert.match(list.message, /No comments were applied: threads is a list of up to 1,000 changes\./);
  assert.equal(s.threads().length, 1);
});
