// #2752, second review of #2769: a look through one of Postbox’s tools isn’t the answer to the person. A turn that only
// looked owes its answer, and words written before a look were written before the agent knew what it showed.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noteAnswer } from '../server/empty-reply.mjs';
import { owesAnswer, wroteWords } from '../server/ending-reaction.mjs';
import { isOwnWork } from '../server/tool-gate.mjs';

const ASKED = { id: 'q' };
const TOOK = [{ source: 'person', itemId: 'q' }];

/** A turn that runs `calls` in order: a string is words, and a name is a call to that tool that answered. */
function turnOf(/** @type {string[]} */ ...calls) {
  const turn = {};
  for (const call of calls) {
    if (call.includes(' ')) wroteWords(turn);
    else noteAnswer(turn, call, { ok: true });
  }
  return turn;
}

test('#2752: a turn that only viewed an app still owes the person its answer', () => {
  assert.equal(owesAnswer(turnOf('view_app'), ASKED, TOOK), true);
  assert.equal(isOwnWork('view_app'), false, 'viewing an app shows the room nothing, so it’s no work to report');
});

test('#2752: a line before view_app isn’t the answer, and words after it are', () => {
  assert.equal(owesAnswer(turnOf('Let me look at the chart.', 'view_app'), ASKED, TOOK), true);
  assert.equal(owesAnswer(turnOf('view_app', 'The bars are green.'), ASKED, TOOK), false);
});
