// #2824: what the small model reads of the author’s turn and of the person’s words.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { commit, room } from './review-note-fixture.mjs';
import { settle } from './side-threads-fixture.mjs';

const MIDWORK = 'Fixing a test fixture that pins the old text, then I’ll rerun the tests.';

test('the model reads only what the author wrote after its last tool call', async () => {
  const f = room();
  await f.finish(async (c) => {
    c.text(MIDWORK);
    commit(c);
    c.text('The fix is in and every test passes. It can ship.');
  });
  const { prompt } = f.asks[0];
  assert.ok(prompt.includes('It can ship'));
  assert.ok(!prompt.includes('rerun the tests'), 'words from the middle of the work read as more to come');
});

test('a call after the last words, such as a reaction, leaves those words to read', async () => {
  const f = room();
  await f.finish(async (c) => {
    c.text(MIDWORK);
    commit(c);
    c.text('The fix is in and every test passes. It can ship.');
    c.toolUse({ id: 'react-1', name: 'mcp__postbox__react', input: { id: 'it_x', emoji: '✅' } });
  });
  const { prompt } = f.asks[0];
  assert.ok(prompt.includes('It can ship'));
  assert.ok(!prompt.includes('rerun the tests'));
});

test('a subagent’s call doesn’t cut the author’s words', async () => {
  const f = room();
  await f.finish(async (c) => {
    commit(c);
    c.text('Both parts are done.');
    c.toolUse({ id: 'sub-1', name: 'Read', input: { file_path: 'a.txt' }, who: 'helper' });
    c.text(' The second part is the export. It can ship.');
  });
  assert.ok(f.asks[0].prompt.includes('Both parts are done.'));
});

test('a waiver counts the person saying another agent needn’t review it', async () => {
  const f = room();
  await f.finish();
  assert.match(f.asks[0].prompt, /personWaived: [^\n]*needs no review, that another agent needn’t review it,/);
});

test('more to come is the reply’s own; steps the person put off are a question of their own; a review put off waives it for now', async () => {
  const f = room();
  await f.finish();
  const { prompt } = f.asks[0];
  assert.match(prompt, /\nmoreToCome: does the reply say the author will keep working on it before it is done\?\n/);
  assert.match(
    prompt,
    /\nstepsLater: do the person’s own words in personRequests put off further steps of this same work until after this commit\? Steps already done, and a later plan for other work, don’t count\.\n/,
  );
  assert.match(prompt, /stepsLater, personWaived/);
  assert.match(prompt, /personWaived: [^\n]*or that its review waits until later\?/);
  assert.match(prompt, /personWaived: [^\n]*asking for the next piece of other work[^\n]*is not a waiver\./);
});

test('a long room still gives the person’s request from before the newest 40 items, and the newest reply', async () => {
  const f = room();
  f.rt.sendMessage(f.t.id, { text: '@beta Keep the export column order.' });
  await settle(f.rt);
  for (let i = 0; i < 60; i++) arrange.post(f.rt, f.t.id, { kind: 'agent', sessionId: f.beta.id, handle: 'beta', text: `Note ${i}.` });
  await f.finish();
  const { prompt } = f.asks[0];
  assert.ok(prompt.includes('Keep the export column order.'), 'an older request');
  assert.ok(prompt.includes('Note 59.') && !prompt.includes('Note 10.'), 'only the newest replies');
});
