// #2814: each kind of answer (words, a progress block, another block, an app, a review), before or after a look, with
// an ending reaction or without one, to the person’s question and to their statement. Only words after the last look,
// and anything shown but a progress block, answer: a progress block says work is under way, so the answer is text
// written with it (designs/rooms-at-scale.md, “A turn that ends on a reaction”). With WINDOW_TABLE=1, it prints the table.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { BLOCK_EXAMPLES } from '../shared/block-examples.mjs';
import { ANSWER, ENDS, failed, HELD, personAsks, QUESTION, said } from './ending-reaction-asked-fixture.mjs';

const STATEMENT = '@alpha I’ve merged it.';
const LATER = ' Written after the reaction.';
/** The catalog’s progress block with its steps done, so no step left running brings the agent another turn. */
const PROGRESS = { ...BLOCK_EXAMPLES.progress, steps: BLOCK_EXAMPLES.progress.steps.map((s) => ({ id: s.id, label: s.label, state: 'done' })) };

/** What the turn shows or writes as its answer, by kind. Each returns what the call answered, or nothing for words. */
const KINDS = {
  words: (c) => c.text(ANSWER),
  progress: (c) => c.tools.show_block({ block: PROGRESS }),
  card: (c) => c.tools.show_block({ block: BLOCK_EXAMPLES.card }),
  app: (c) => c.tools.show_app({ id: 'lab', title: 'Lab', code: '<p>1</p>' }),
  review: (c) => c.tools.show_block({ block: BLOCK_EXAMPLES.review }),
};

/** Whether an ending reaction after `kind`, shown `order` the look, holds the turn for the answer. */
const holds = (kind, order) => kind === 'progress' || (kind === 'words' && order === 'before');

/** What the react tool said, in a word: held, ends, or its whole answer when it’s neither; a dash when no reaction. */
function toolSaid(answer) {
  if (answer === undefined) return '—';
  if (HELD.test(answer)) return 'held';
  return ENDS.test(answer) ? 'ends' : answer;
}

/** What the window expects of a cell: only an ending reaction is held or ends. */
function expected(reacts, held) {
  if (!reacts) return '—';
  return held ? 'held' : 'ends';
}

/** One cell: the person sends `text`, and the agent answers with `kind` before or after a look, then maybe reacts. */
async function cell(text, kind, order, reacts) {
  const { f, answers } = await personAsks(text, async (c, id) => {
    if (order === 'after') c.tools.read_message({ id });
    const shown = await KINDS[kind](c);
    if (shown) assert.equal(shown.ok, true, `${kind}: ${shown.message}`);
    if (order === 'before') c.tools.read_message({ id });
    if (!reacts) return;
    c.tools.react({ id, emoji: '✅', end: true });
    // A statement asks nothing: the agent writes nothing after its reaction, as the hold asks.
    if (text === QUESTION) c.text(LATER);
  });
  return { tool: toolSaid(answers[0]), said: said(f, 'alpha').join('\n').trim(), failed: failed(f).length, turns: f.adapter.calls.length };
}

test('#2814: every kind of answer, in every order, to a question and to a statement', async () => {
  const rows = [];
  for (const text of [QUESTION, STATEMENT])
    for (const kind of Object.keys(KINDS))
      for (const order of ['before', 'after'])
        for (const reacts of [true, false]) {
          const got = await cell(text, kind, order, reacts);
          // Words before and after the hold are one reply.
          const wrote = kind === 'words' ? ANSWER : '';
          const later = reacts && text === QUESTION && holds(kind, order) ? LATER : '';
          const want = { tool: expected(reacts, holds(kind, order)), said: (wrote + later).trim(), failed: 0, turns: 1 };
          const asked = text === QUESTION ? 'question' : 'statement';
          rows.push({ asked, kind, look: order, reaction: reacts ? 'end' : 'none', got, want });
        }
  // Every cell runs before any is checked, so the table shows the whole window, on main as on a branch.
  if (process.env.WINDOW_TABLE)
    console.table(
      rows.map(({ got, want, ...r }) => ({ ...r, tool: got.tool, posted: got.said.length > 0, failed: got.failed, ok: isDeepStrictEqual(got, want) })),
    );
  for (const { got, want, ...r } of rows) assert.deepEqual(got, want, Object.values(r).join(', '));
});
