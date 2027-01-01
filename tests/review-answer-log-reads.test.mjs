// #2602: what the author, a second tab and a page are told of the person’s answer to a review while it waits for the
// event log’s sync. Each is told what’s been heard: the answer once it is, and never one the log refused
// (designs/architecture/review-threads.md, “The person’s answer waits for the log too”).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answered, closed, logSyncing, sleep } from './review-log-sync-fixture.mjs';
import { BASE, TEXT } from './review-required-fixture.mjs';

/** What a call gives within 50 ms, or null while it still waits. @param {Promise<any>} p */
const soon = (p) => Promise.race([p, sleep(50).then(() => null)]);

test('#2602 the author’s update during an answer’s event log sync waits for it, then gives the answer, not that the person is still sending', async () => {
  const s = await answered();
  const go = s.held();
  const sent = s.answer('And why then?');
  await logSyncing(s);
  const update = s.tools('author').update_block({ block: { ...BASE, content: `${TEXT}\nMore.` } });
  const early = await soon(update);
  assert.equal(early, null, `it waits for the answer to be heard: ${early?.message}`);
  go();
  await sent;
  const r = await update;
  assert.equal(r.ok, false);
  assert.doesNotMatch(r.message, /in parts/);
  assert.match(r.message, /And why then\?/, 'it gives the answer in full');
  await closed(s);
});
