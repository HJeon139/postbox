// #2752, second review of #2769: a look through one of Postbox’s tools isn’t the answer to the person. A turn that only
// looked owes its answer, and words written before a look were written before the agent knew what it showed.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { endedQuietly, endedWithoutReply, noteAnswer } from '../server/empty-reply.mjs';
import { owesAnswer, owesReport, stepGoesOn, wroteWords } from '../server/ending-reaction.mjs';
import { didNoWork } from '../server/reply-back.mjs';
import { isOwnWork, LOOKS } from '../server/tool-gate.mjs';
import { TOOL_DEFS } from '../shared/mcp-tools.mjs';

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

test('#2752: a line before ask_advisor isn’t the answer: the answer comes from the advice', () => {
  assert.equal(owesAnswer(turnOf('Let me get a second opinion.', 'ask_advisor'), ASKED, TOOK), true);
  assert.equal(owesAnswer(turnOf('ask_advisor', 'Use the second layout.'), ASKED, TOOK), false);
});

/** Postbox’s tools that look rather than answer, by what they do: they read, list, search or view, or ask an advisor. */
const looksByName = TOOL_DEFS.map((t) => t.name).filter((name) => /^(read|list|search|view)_/.test(name) || name === 'ask_advisor');

test('#2752: every tool that looks rather than answers resets the words before it, and none answers the person', () => {
  assert.ok(looksByName.length >= 9, `found ${looksByName.length}: ${looksByName.join(', ')}`);
  for (const name of looksByName) {
    assert.ok(LOOKS.has(name), `${name} is a look`);
    assert.equal(isOwnWork(name), false, `${name} is no work to report`);
    assert.equal(owesAnswer(turnOf(name), ASKED, TOOK), true, `${name} alone isn’t the answer`);
    assert.equal(owesAnswer(turnOf('A line first.', name), ASKED, TOOK), true, `a line before ${name} isn’t the answer`);
    assert.equal(owesAnswer(turnOf(name, 'The answer.'), ASKED, TOOK), false, `words after ${name} are`);
  }
  for (const name of LOOKS) assert.ok(looksByName.includes(name), `${name} in LOOKS is a tool Postbox offers`);
});

/** view_app’s answers: a picture, or a card it showed the person, or joined, asking to download its browser (consent.mjs). */
const PICTURE = { ok: true, text: 'app_1 v1 as the person first sees it.', image: null };
const CARD = { ok: true, waiting: true, message: 'Postbox asked the person whether to download the browser that renders your app.' };

/** A turn woken by `entries` that called only view_app, which answered `r`, and wrote nothing. */
function viewedOnly(/** @type {any} */ r, entries = [{ source: 'mention', from: 'beta' }], kind = 'agent') {
  const turn = { id: 'tu_1', kind, said: '', steps: [], asked: { message: { entries } } };
  noteAnswer(turn, 'view_app', r);
  return turn;
}

test('#2752: a view_app that showed the person a card asked them something, so its turn didn’t end quietly', () => {
  assert.equal(endedQuietly(viewedOnly(CARD)), false, 'its sender isn’t told it ended without a reply');
  assert.equal(didNoWork(viewedOnly(CARD)), false, 'it isn’t a child’s turn that only wrote, nor one that did no work');
  assert.equal(endedQuietly(viewedOnly(PICTURE)), true, 'a picture alone is a look');
  assert.equal(didNoWork(viewedOnly(PICTURE)), true);
});

test('#2752: the person’s turn that only viewed its app ends without a reply; one that showed them a card doesn’t', () => {
  const asked = [{ source: 'user', from: 'you' }];
  assert.equal(endedWithoutReply(viewedOnly(PICTURE, asked, 'user'), []), true, 'a failed reply, with Retry');
  assert.equal(endedWithoutReply(viewedOnly(CARD, asked, 'user'), [{ kind: 'viewask', turnId: 'tu_1' }]), false);
});

test('#2752: a step, then a picture from view_app, still owes its report when the turn ends on a reaction', () => {
  const turn = {};
  stepGoesOn(turn, { kind: 'tool' });
  noteAnswer(turn, 'view_app', PICTURE);
  assert.equal(owesReport(turn), true);
});

test('#2752: only view_app’s waiting result acts: another look that says it waits is still a look', () => {
  const waiting = { ok: true, waiting: true, message: 'Waiting.' };
  for (const name of LOOKS) {
    const turn = {};
    noteAnswer(turn, name, waiting);
    const acts = name === 'view_app';
    assert.equal(turn.acted === true, acts, `${name} acted`);
    assert.equal(owesAnswer(turn, ASKED, TOOK), !acts, `${name} answered`);
  }
});
