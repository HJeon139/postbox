// Which comments of a send a review hasn’t yet (#2217; row 5.10 of designs/review-cases.md), by the ids the page gave them.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { notYetIn } from '../server/review-store.mjs';
import { AT, again, everything, room, starts } from './review-store-fixture.mjs';

test('#2217 the person’s comment sent again with its id isn’t added twice, after a restart too, and one with a new id is', async () => {
  let r = await room();
  const send = (/** @type {{ id: string, text: string }[]} */ comments) =>
    r.reviews.change(...AT, ({ index }) => {
      const lines = notYetIn(index, comments).map((c) => starts(`you-${c.id}`, c.text, { a: 'you', i: c.id }));
      return lines.length ? { lines } : null;
    });
  const [a, b, c] = ['a', 'b', 'c'].map((id) => ({ id, text: 'The same words.' }));
  await send([a, b]);
  assert.equal(await send([a, b]), null);
  r = await again(r);
  assert.equal(await send([b, a]), null);
  await send([a, c, c]);
  assert.deepEqual(
    (await everything(r.reviews)).open.map((t) => [t.id, t.count]),
    [
      ['you-c', 1],
      ['you-b', 1],
      ['you-a', 1],
    ],
  );
  await r.store.close();
});

test('#2217 a send’s comments with no ids, as a page from before them sends, are all new', async () => {
  const { store, reviews } = await room();
  const comments = [{ text: 'One.' }, { id: 'a', text: 'Two.' }, { text: 'Three.' }, { id: 'a', text: 'Two.' }];
  await reviews.change(...AT, ({ index }) => {
    assert.deepEqual(
      notYetIn(index, comments).map((c) => c.text),
      ['One.', 'Two.', 'Three.'],
    );
    return null;
  });
  await store.close();
});
