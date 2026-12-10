// #1975, slice 2, part 2b-iii (designs/508/1975-live-process.md, “Which message enters a live process”; #2119): while
// an agent’s Claude Code process still runs its work past its turn, a changed model or effort waits for that process
// to exit. Its facts say so, “new model from the next process”, and raise no “not the model you set”.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chipEffort, chipModel, factsText, runsWith } from '../shared/agent-facts.mjs';
import { room, until } from './live-process-room.mjs';

const persona = { backend: 'claude-code', model: 'claude-sonnet-5-5', effort: 'high' };
const ran = { lastModel: 'claude-opus-5-5', lastEffort: 'medium' };

test('#1975 a change that waits for the running process is the next process’s, not “not the model you set”', () => {
  const f = /** @type {any} */ (runsWith({ ...ran, liveProcess: true }, persona, {}));
  assert.equal(f.modelDiffers, false);
  assert.equal(f.effortDiffers, false);
  assert.equal(f.nextProcess, true);
  assert.equal(chipModel(f), 'Opus 5.5, Sonnet 5.5 next');
  assert.equal(chipEffort(f), 'medium effort');
  assert.match(factsText(f), /new model from the next process, after its running work: claude-sonnet-5-5, high effort$/);
  assert.doesNotMatch(factsText(f), /not the model you set/);
});

test('#1975 with no process running on, a changed model reads as it did: not the model you set', () => {
  const f = /** @type {any} */ (runsWith({ ...ran }, persona, {}));
  assert.equal(f.modelDiffers, true);
  assert.equal(f.nextProcess, false);
  assert.match(factsText(f), /not the model you set/);
});

test('#1975 the session says its process runs on while it does, and stops saying so at the exit', { timeout: 15_000 }, async () => {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const { rt, store, t, se } = room(['background-done', 'block'], { pauseAfter: 33, resume });
  rt.sendMessage(t.id, { text: '@coder run the job in the background' });
  await until(() => store.state.sessions[se.id].liveProcess === true, 'its process ran on past its turn');
  go();
  await until(() => rt.running.executionOf(se.id) === undefined, 'the process exited');
  assert.equal(store.state.sessions[se.id].liveProcess, false);
});
