// What a turn gives of the person’s review sends (#2217, server/review-turn-text.mjs): comments in full up to a count and a
// number of characters, each comment’s words once, and the parts past that on one line, however many there are.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';

/** A send of `parts` parts of 200 comments, each at the most characters a comment takes, as one turn’s message. @param {number} parts */
function longSend(parts) {
  const events = Array.from({ length: parts }, (_v, k) => ({
    blockId: 'plan',
    revision: 1,
    action: 'submit',
    line: `it_line${k}`,
    values: {
      verdict: k === parts - 1 ? 'approve' : 'comment',
      comments: Array.from({ length: 200 }, (_c, i) => ({ line: 1 + (i % 40), threadId: `you-1-${k * 200 + i}`, text: `${k}.${i} ${'x'.repeat(3_990)}` })),
      part: { send: 's1', n: k + 1, of: parts },
    },
  }));
  return { kind: 'event', earlier: events.slice(0, -1), event: events.at(-1) };
}

test('9.6 a turn of a long send is as long at 300 parts as at 30, under its budget, with each comment’s words once', () => {
  const [fewer, more] = [30, 300].map((n) => formatMessage(longSend(n)));
  assert.ok(more.length <= fewer.length + 200, `${fewer.length} and ${more.length} characters`);
  assert.ok(more.length <= 24_000, `${more.length} characters`);
  const words = more.match(/0\.0 x+/g) ?? [];
  assert.equal(words.length, 1, 'the first comment’s words, once');
  assert.match(more, /298 more parts of this send, with 59,600 comments, aren’t given here: read_message \{ id: "it_line1" \} has the first/);
});
