// A temporary agent always leaves once it’s ended, whoever ends it and whatever its process does (#2407). Its harness here
// has a process that can outlive its turn, as Claude Code’s does: ending one in its first turn waited for good for a
// process that had gone, and every later Stop or Remove did nothing.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mock, test } from 'node:test';
import { CLAUDE_CODE_CAPABILITIES } from '../../server/adapters/claude-code-remote.mjs';
import { stopAgent } from '../../server/child-close.mjs';
import { sessionRoute } from '../../server/session-routes.mjs';
import { childSession, sessionOf, setup, sleep, start, until } from './child-room.mjs';

/** A child at work in its first turn. exits: whether its process ends when it’s stopped. @param {{ exits?: boolean }} [o] */
async function working({ exits = true } = {}) {
  const r = setup({ harnesses: { 'claude-code': CLAUDE_CODE_CAPABILITIES } });
  let began = false;
  r.play.child.push(async (c) => {
    began = true;
    await new Promise((_, stop) => exits && c.signal.addEventListener('abort', () => stop(c.signal.reason)));
  });
  start(r);
  await until(() => began, 'its turn');
  await until(() => !r.rt.turns.has(sessionOf(r, 'planner').id), 'its parent to be free');
  const se = childSession(r);
  assert.ok(r.rt.running.executionOf(se.id), 'its process can outlive its turn');
  return { r, se, dir: r.child().child.place.dir };
}

/** @type {Record<string, (r: any, se: any) => any>} */
const ENDS = {
  'its parent’s stop_agent': (r, se) => {
    r.play.planner.push(async (/** @type {any} */ c) => c.text((await c.tools.stop_agent({ name: se.handle })).message));
    r.rt.sendMessage(r.t.id, { text: '@planner end it' });
  },
  'the person’s Remove': (r, se) => sessionRoute(r.rt, `/api/sessions/${se.id}/remove`, 'POST', {}),
  'the person’s Stop': (r, se) => r.rt.requestStop(se.id),
};
for (const [who, end] of Object.entries(ENDS))
  test(`#2407 ${who} ends a child in its first turn: it leaves, its folder goes, and its parent hears once`, async () => {
    const { r, se, dir } = await working();
    await end(r, se);
    await r.gone();
    assert.deepEqual(r.people(), ['planner', 'critic']);
    assert.equal(existsSync(dir), false);
    await until(() => r.results().length === 1 || JSON.stringify(r.turns.map((x) => x.m)).includes('You ended'), 'its parent to hear');
  });

test('#2407 its parent’s Stop ends it too', async () => {
  const { r } = await working();
  r.rt.requestStop(sessionOf(r, 'planner').id);
  await r.gone();
  assert.deepEqual(r.people(), ['planner', 'critic']);
});

test('#2407 a child whose process never ends leaves all the same, and a second end says it’s under way', async () => {
  const { r, se } = await working({ exits: false });
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const remove = () => sessionRoute(r.rt, `/api/sessions/${se.id}/remove`, 'POST', {});
    await remove();
    await remove();
    assert.match(stopAgent(r.rt, sessionOf(r, 'planner').id, { name: se.handle }).message, /is already ending/);
    for (let i = 0; i < 400 && r.child(); i++) {
      mock.timers.tick(500);
      await new Promise((done) => setImmediate(done));
    }
  } finally {
    mock.timers.reset();
  }
  await r.gone();
  assert.deepEqual(r.people(), ['planner', 'critic']);
});

test('#2407 one whose close failed can be removed again, and its parent still hears once', async () => {
  const { r, se } = await working();
  const error = mock.method(console, 'error', () => {});
  const failing = mock.method(r.rt, 'deletePersona', () => assert.fail('the disk said no'));
  try {
    const remove = () => sessionRoute(r.rt, `/api/sessions/${se.id}/remove`, 'POST', {});
    await remove();
    await until(() => failing.mock.callCount() > 0 && !r.rt.delivery.leaving.has(se.id) && !r.rt.running.busy(se.id), 'the close to fail');
    await sleep(50);
    assert.ok(r.child(), 'it’s still there');
    assert.ok(error.mock.calls.some((c) => /couldn’t close @[a-z-]+: the disk said no/.test(String(c.arguments[0]))));
    failing.mock.restore();
    await remove();
    await r.gone();
    await until(() => r.results().length > 0, 'the result');
    await sleep(50);
    assert.equal(r.results().length, 1);
  } finally {
    mock.restoreAll();
  }
});
