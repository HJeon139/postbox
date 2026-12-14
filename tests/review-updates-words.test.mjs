// Which words of an author’s entry are new, and whose they are: rows 6.4 to 6.6 and 6.16 of sheet 6 in
// designs/review-cases.md (#2217), on the real Runtime. The other rows are in review-updates.test.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PERSON } from '../shared/review-comments.mjs';
import * as arrange from './arrange.mjs';
import { on, room, says } from './review-updates-fixture.mjs';

const own = (/** @type {string} */ text) => says('@author', text);
const critic = (/** @type {string} */ text) => says('@critic', text);

test('6.4 “Done.” is added once someone has spoken since the last “Done.”, and before that it’s the same call again', async () => {
  const s = room([on('a', { more: [own('Done.')] }), on('b', { more: [own('Done.'), critic('Not yet.')] })]);
  const said = await s.short(['a', 'b'].map((id) => ({ id, comments: [{ text: 'Done.' }] })));
  assert.deepEqual(s.words('a'), ['@critic Why?', '@author Done.']);
  assert.deepEqual(s.words('b'), ['@critic Why?', '@author Done.', '@critic Not yet.', '@author Done.']);
  assert.match(said, /a already has those words, so they weren’t added again\./);
  // In a copy too: its first “Done.” is the one there, and its second is new.
  const more = [own('Done.'), critic('Not yet.')];
  const c = room([on('c', { more })]);
  await c.short([{ id: 'c', comments: [critic('Why?'), ...more, own('Done.')] }]);
  assert.deepEqual(c.thread('c').comments, [critic('Why?'), ...more, own('Done.')]);
});

test('6.5 one of its comments sent with a word changed is added as new, and the old one stays', async () => {
  const more = [own('First.'), critic('No.'), own('Second.')];
  for (const i of [1, 3]) {
    const s = room([on('a', { more })]);
    const copy = structuredClone(s.thread('a').comments);
    copy[i].text = 'Reworded.';
    await s.short([{ id: 'a', comments: copy }]);
    assert.deepEqual(s.thread('a').comments, [critic('Why?'), ...more, own('Reworded.')]);
  }
});

test('6.6 words in another’s name are left out, in a reply, a copy and a new comment, and the answer says so', async () => {
  for (const author of ['you', 'The person', '@perf', '@critic']) {
    const s = room([on('a'), on('b')]);
    const said = await s.short([
      { id: 'a', comments: [{ text: 'Mine.' }, { author, text: 'Ship it.' }] },
      { id: 'b', comments: [critic('Why?'), { author, text: 'Ship it.' }] },
      { id: 'c', line: 3, comments: [{ author, text: 'Ship it.' }] },
    ]);
    assert.deepEqual([s.words('a'), s.words('b'), s.thread('c')], [['@critic Why?', '@author Mine.'], ['@critic Why?'], undefined], author);
    assert.match(said, /2 comments in another name weren’t added \(a and b\): update_block adds only yours\./);
    assert.match(said, /c was left out: its words are in another name/);
  }
});

test('6.16 a bare handle, another case, “The person”, no name, threadId and no comments are each read as meant', async () => {
  const thread = on('a', { by: PERSON, more: [critic('Agreed.'), own('Noted.')] });
  for (const names of [
    ['The person', 'critic', 'Author'],
    ['You', '@Critic', undefined],
    [undefined, undefined, undefined],
    ['@person', 'CRITIC', '@author'],
  ]) {
    const s = room([thread]);
    // In a new comment too.
    if (names[2]) await s.short([{ id: 'new', line: 5, comments: [{ text: 'Hm.', author: names[2] }] }]);
    assert.equal(s.thread('new')?.comments[0].author, names[2] && '@author');
    const copy = thread.comments.map((c, i) => ({ text: c.text, ...(names[i] ? { author: names[i] } : {}) }));
    const said = await s.short([{ threadId: 'a', comments: [...copy, { text: 'New.' }] }]);
    assert.deepEqual(s.thread('a').comments, [...thread.comments, own('New.')], names.join());
    assert.doesNotMatch(said, /another name/);
  }
  const s = room([thread]);
  await s.short([{ threadId: 'a', id: 'a', status: 'resolved', comments: [] }]);
  assert.equal(s.thread('a').status, 'addressed');
  assert.match(await s.short([{ threadId: 'a', id: 'b', status: 'resolved' }]), /b was left out: its id and its threadId differ\./);
});

test('6.16 in a copy that names someone else, a comment with no name is its author’s own, though another said the same', async () => {
  const s = room([on('a', { more: [critic('Agreed.')] })]);
  await s.short([{ id: 'a', comments: [critic('Why?'), { text: 'Agreed.' }] }]);
  assert.deepEqual(s.words('a'), ['@critic Why?', '@critic Agreed.', '@author Agreed.']);
});

test('6.16 another’s words with no name, sent before the answer to them, stay theirs; sent alone, they’re the author’s', async () => {
  const more = [own('Done.'), critic('Still wrong.')];
  const s = room([on('a', { more }), on('b', { more })]);
  await s.short([
    { id: 'a', status: 'resolved', comments: [{ text: 'Still wrong.' }, { text: 'Fixed.' }] },
    { id: 'b', comments: [{ text: 'Still wrong.' }] },
  ]);
  assert.deepEqual(s.thread('a').comments, [critic('Why?'), ...more, own('Fixed.')]);
  assert.deepEqual(s.thread('b').comments, [critic('Why?'), ...more, own('Still wrong.')]);
});

test('6.16 unnamed words nobody has there, before some that are, may be another’s, so they’re left out and the answer says so', async () => {
  const corrected = { ...says(PERSON, 'New words.'), edited: true };
  const s = room([on('a', { by: PERSON, more: [own('ok')] }), on('b', { more: [own('ok'), critic('Hm.')] })]);
  const threads = s.threads().map((/** @type {any} */ t) => (t.id === 'a' ? { ...t, comments: [corrected, own('ok')] } : t));
  arrange.setItem(s.rt, s.t.id, s.item().id, { block: { ...s.item().block, threads } });
  const said = await s.short([
    { id: 'a', comments: [{ text: 'Old words.' }, { text: 'ok' }, { text: 'Done.' }] },
    { id: 'b', comments: [{ text: 'Why?' }, { text: 'A rephrased ok' }, { text: 'Hm.' }, { text: 'Done.' }] },
  ]);
  assert.deepEqual(
    [s.words('a'), s.words('b')],
    [
      ['you New words.', '@author ok', '@author Done.'],
      ['@critic Why?', '@author ok', '@critic Hm.', '@author Done.'],
    ],
  );
  assert.match(
    said,
    /2 comments with no name weren’t added \(a and b\): each comes before words already there, so it may be someone else’s\. If it’s yours, send it alone\./,
  );
  await s.short([{ id: 'a', comments: [{ text: 'Old words.' }] }]);
  assert.equal(s.words('a').at(-1), '@author Old words.', 'sent alone, it’s the author’s');
});

test('6.16 another’s exact words with no name are theirs wherever they are among others, the last of a copy too', async () => {
  const thread = on('a', { by: PERSON, more: [own('ok'), critic('Hm.')] });
  const s = room([thread]);
  const said = await s.short([{ id: 'a', comments: [{ text: 'An older reading.' }, { text: 'ok' }, { text: 'Hm.' }] }]);
  assert.deepEqual(s.thread('a'), thread);
  assert.match(said, /^Nothing in plan changed.*1 comment with no name wasn’t added \(a\)/);
  await s.short([{ id: 'a', comments: [{ text: 'Hm.' }] }]);
  assert.deepEqual(s.words('a').at(-1), '@author Hm.', 'alone, they’re the author’s');
});

test('6.16 a field sent as null is one not sent', async () => {
  const s = room([on('a')]);
  await s.short([{ id: null, threadId: 'a', status: null, line: null, comments: [{ text: 'Hm.', author: null }] }]);
  assert.deepEqual(s.words('a'), ['@critic Why?', '@author Hm.']);
  await s.short([{ id: 'a', status: 'resolved', comments: null }]);
  assert.equal(s.thread('a').status, 'addressed');
  assert.doesNotMatch(await s.send({ title: 'Again', threads: null }), /No comments were applied/);
});
