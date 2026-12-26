// #2781: of the blocks an agent can show, only a progress block stops answering the person at the next look, and one
// Postbox refused tells nothing (designs/rooms-at-scale.md, “A turn that ends on a reaction”).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BLOCK_EXAMPLES } from '../shared/block-examples.mjs';
import { ANSWER, ENDS, HELD, personAsks, QUESTION, said } from './ending-reaction-asked-fixture.mjs';

test('#2781: every block but a progress block, shown before a look, is still the answer', async () => {
  // An image is left out: the fixture’s room allows no image origin, so Postbox refuses the example.
  const types = Object.keys(BLOCK_EXAMPLES).filter((type) => type !== 'image');
  assert.ok(types.includes('progress') && types.length > 5, `the catalog’s examples: ${types}`);
  for (const type of types) {
    const { f, answers } = await personAsks(QUESTION, async (c, id) => {
      const shown = await c.tools.show_block({ block: BLOCK_EXAMPLES[type] });
      assert.equal(shown.ok, true, `${type}: ${shown.message}`);
      c.tools.read_conversation({});
      c.tools.react({ id, emoji: '✅', end: true });
      c.text(ANSWER);
    });
    assert.match(answers[0], type === 'progress' ? HELD : ENDS, type);
    assert.equal(said(f, 'alpha').includes(ANSWER), type === 'progress', type);
  }
});

test('#2781: a progress block Postbox refused after the look tells nothing, so the answer after the reaction is posted', async () => {
  const { f, answers } = await personAsks(QUESTION, async (c, id) => {
    const block = { ...BLOCK_EXAMPLES.progress, steps: BLOCK_EXAMPLES.progress.steps.map((s) => ({ ...s, state: 'done' })) };
    assert.equal(c.tools.show_block({ block }).ok, true);
    c.tools.read_message({ id });
    assert.equal(c.tools.show_block({ block }).ok, false, 'its id is already shown');
    assert.equal(c.tools.update_block({ block: { ...block, type: undefined } }).ok, false, 'an update without its type');
    c.tools.react({ id, emoji: '✅', end: true });
    c.text(ANSWER);
  });
  assert.match(answers[0], HELD);
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
});
