// #2146 (designs/architecture/background-processes.md, “Writes between turns”, “What stays refused”): an update_app
// between turns whose new code would revise an open review of the app is refused with the message a block that asks is,
// before anything is written, since the revision asks its reviewers again, and a need raised by a period no one settles
// at once could hang over the person. With no open review, or with the code unchanged, it still runs; in a turn, new
// code revises the review as it always has.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NEEDS_TURN } from '../server/background-period.mjs';
import { between, call } from './between-turns-room.mjs';
import { sleep, until } from './live-process-room.mjs';
import { appRoom, code } from './review-app-fixture.mjs';

/** The room between turns, with @coder’s app. */
async function withApp() {
  const r = await between();
  const shown = await call(r.rt, r.se.id, 'show_app', { id: 'one', title: 'One', code: code('v1') }, r.token);
  assert.equal(shown.result?.isError, false, shown.result?.content[0].text);
  const item = () => r.store.items(r.t.id).find((/** @type {any} */ i) => i.kind === 'block' && i.block?.id === 'plan');
  const app = () => r.store.pending.app('one');
  return { ...r, item, app };
}

/**
 * A review of the app that asks the person, as @coder’s last turn would have shown it. The person reviews it, not an
 * agent: an agent reviewer’s turn, or the person’s answer, would tell @coder, and a message into its process would
 * start a turn, so the call would no longer be between turns. The in-turn test below asks an agent.
 * @param {any} r
 */
async function reviewed(r) {
  const at = { turn: null, se: () => r.rt.session(r.se.id), threadId: () => r.t.id, endSegment: () => {}, tools: {} };
  const block = { id: 'plan', type: 'review', version: 1, fallback: 'Read', format: 'app', appId: 'one', required: ['you'] };
  const shown = await r.rt.apps.showBlock(r.se.id, at, { block });
  assert.equal(shown.ok, true, shown.message);
}

/** What the update could change: the app, its review and whom it asks, the agent’s needs and inbox, and its turns. @param {any} r */
const snapshot = (r) =>
  JSON.stringify({
    app: r.app(),
    review: r.item(),
    needs: r.store.state.sessions[r.se.id].needs ?? null,
    inbox: r.rt.delivery.waiting(r.se.id),
    turn: r.rt.turns.has(r.se.id),
    stdin: r.spawned[0].stdin,
    spawned: r.spawned.length,
  });

test('#2146 an update_app between turns with new code under an open review is refused, and changes nothing', { timeout: 15_000 }, async () => {
  const r = await withApp();
  await reviewed(r);
  const before = snapshot(r);
  assert.equal(r.item().revision ?? 1, 1);
  const u = await call(r.rt, r.se.id, 'update_app', { id: 'one', code: code('v2') }, r.token);
  assert.equal(u.result?.isError, true, `refused: ${u.result?.content[0].text}`);
  assert.equal(u.result.content[0].text, NEEDS_TURN, 'with the message a block that asks is refused with');
  // show_app of the same id is update_app (apps.mjs), so it’s refused the same way.
  const again = await call(r.rt, r.se.id, 'show_app', { id: 'one', title: 'One', code: code('v3') }, r.token);
  assert.equal(again.result?.content[0].text, NEEDS_TURN, 'show_app of the app is too');
  await sleep(20);
  assert.equal(snapshot(r), before, 'the app, its review, whom it asks and the inbox are as they were');
  r.go();
  await until(() => !r.rt.running.executionOf(r.se.id), 'the process exited');
});

test('#2146 an update_app between turns with no open review, or with its code unchanged, still runs', { timeout: 15_000 }, async () => {
  const r = await withApp();
  const ok = async (/** @type {string} */ what, /** @type {any} */ args) => {
    const u = await call(r.rt, r.se.id, 'update_app', { id: 'one', ...args }, r.token);
    assert.equal(u.result?.isError, false, `${what}: ${u.result?.content[0].text}`);
  };
  await ok('new code with no review', { code: code('v2') });
  assert.equal(r.app().current, 2);
  await reviewed(r);
  await ok('the same code, under a review', { code: code('v2'), title: 'One, renamed' });
  assert.deepEqual([r.app().current, r.app().title, r.item().revision ?? 1], [3, 'One, renamed', 1], 'a new version, and the review not revised');
  r.go();
  await until(() => !r.rt.running.executionOf(r.se.id), 'the process exited');
});

test('#2146 the same update_app in a turn still revises the review and asks its reviewer again', async () => {
  const s = await appRoom();
  await s.review('critic', 'approve');
  await s.app({ code: code('v2') });
  assert.equal(s.rev(), 2, 'the review is at its next revision');
  await s.end('author');
  assert.equal(s.asks().critic, 2, '@critic is asked again as the turn ends');
  await s.done();
});
