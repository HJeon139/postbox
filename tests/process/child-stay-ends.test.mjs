// How a temporary agent that stays after its result ends (#2594, server/child-stay.mjs), through the runtime with a
// scripted backend and real git: a Stop on one of its turns, which ends that turn, and its starter’s Stop, which tells its
// starter of the branch its result promised.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { childSession, sessionOf, setup, sleep, start, until } from './child-room.mjs';

/** A staying child that changed a.txt in its first turn, and has given its result. @param {any} r */
async function stayedWithWork(r) {
  r.play.child.push(async (c) => {
    writeFileSync(join(c.persona.folder, 'a.txt'), 'reviewed\n');
    c.text('The design holds.');
  });
  start(r, 'Review the design, then stay for questions', { stay: true });
  await until(() => r.line()?.state === 'stays', 'its line to say it stays');
  await until(() => r.results().length === 1, 'the result');
  return { name: r.child().handle, se: childSession(r) };
}

/** What @planner has to read: its inbox and its next turn’s context. @param {any} r */
const plannerReads = (r) => {
  const planner = sessionOf(r, 'planner');
  return [...r.rt.delivery.inbox(planner.id), ...(planner.context ?? []).map((/** @type {string} */ text) => ({ text, source: 'context' }))];
};

test('a Stop on a turn of its own that heeds the abort ends the turn, and a second Stop as it exits ends nothing', async () => {
  const r = setup();
  const { name, se } = await stayedWithWork(r);
  let exit = () => {};
  r.play.child.push(
    (c) =>
      new Promise((_, stop) =>
        c.signal.addEventListener('abort', () => {
          exit = () => stop(c.signal.reason);
        }),
      ),
  );
  r.rt.sendMessage(r.t.id, { text: `@${name} one more` });
  await until(() => r.rt.turns.has(se.id), 'its turn');
  r.rt.requestStop(se.id, {});
  await until(() => r.rt.exiting.has(se.id), 'its stopped turn to be exiting');
  r.rt.requestStop(se.id, {});
  exit();
  await until(() => !r.rt.exiting.has(se.id), 'its turn to exit');
  await sleep(100);
  assert.ok(r.child(), 'it stays');
  assert.ok(!r.rt.delivery.leaving.has(se.id), 'and isn’t leaving');
});

test('its starter’s Stop ends it, and the starter’s next turn reads the branch its result promised', async () => {
  const r = setup();
  const { name } = await stayedWithWork(r);
  const planner = sessionOf(r, 'planner');
  await until(() => !r.rt.turns.has(planner.id), 'its starter’s turn to end');
  r.rt.requestStop(planner.id, {});
  await r.gone();
  const told = await until(() => plannerReads(r).find((e) => new RegExp(`stopped you, and ${name} with you`).test(e.text ?? '')), 'its starter to be told');
  assert.equal(told.source, 'context', 'at its next turn, not a wake');
  assert.match(told.text, /after its result: it has left the room/);
  assert.match(told.text, new RegExp(`postbox/${name}`));
});
