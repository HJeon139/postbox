// What agents are told about a progress step that waits on someone (#2518).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guideText } from '../server/adapters/guide.mjs';
import { TOOL_DEFS } from '../shared/mcp-tools.mjs';

test('#2518 neither the guide nor update_block asks to close every step: a step that waits on someone stays stalled, sent as stalled', () => {
  const update = TOOL_DEFS.find((t) => t.name === 'update_block').description;
  for (const [where, text] of [
    ['the guide', guideText()],
    ['update_block', update],
  ]) {
    assert.doesNotMatch(text, /close (every|each) step/, `${where} doesn’t ask to close every step`);
    assert.match(text, /one that waits on someone stays stalled, so send it as stalled/, `${where} says a waiting step is sent as stalled`);
  }
});
