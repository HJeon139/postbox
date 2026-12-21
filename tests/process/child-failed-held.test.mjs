// A temporary agent whose turn failed, with a review still asking for it, closes and tells its parent (#2548). Its next
// turn waited for the person, so it stayed, and nothing told its parent: in a run with real agents, its parent heard only
// because another reviewer’s verdict happened to wake it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withQuota, withTransient } from '../../server/harness-failure.mjs';
import { quotaBack } from '../../server/turn-quota.mjs';
import { asked } from './child-asked.mjs';
import { childSession, parentIdle, sessionOf, setup, sleep, start, told, turnsOf, until, waits } from './child-room.mjs';

test('#2548 one whose turn failed, with a review asking for it, closes and its parent hears why', async () => {
  const { r, review, alerts } = asked(async () => {
    throw new Error('The model isn’t available.');
  });
  await review();
  await r.gone();
  assert.equal(r.line().state, 'failed');
  await until(() => r.results().length === 1, 'its parent to hear');
  assert.match(r.results()[0], /failed before it finished the task you gave it \(The model isn’t available\.\)/);
  assert.deepEqual(alerts, [], 'the person isn’t alerted to what its parent acts on');
  // Its failure waits for no one. The review it left is its author’s to settle (#2545).
  const failed = Object.values(r.store.state.sessions).filter((/** @type {any} */ s) => s.needs?.kind === 'failed');
  assert.deepEqual(failed, [], 'its failure doesn’t wait for the person');
});

test('#2548 one whose turn ended empty, with a review asking for it, closes too', async () => {
  const { r, review } = asked(async () => {});
  await review();
  await r.gone();
  await until(() => r.results().length === 1, 'its parent to hear');
});

test('#2548 one out of quota, with a review asking for it, still waits for the reset', async () => {
  const { r, review } = asked(async () => {
    throw withQuota(new Error('Out of quota.'), { until: Date.now() + 3_600_000 });
  });
  await review();
  await waits(r);
  assert.equal(childSession(r).state, 'failed');
});

test('#2548 one its provider will try again still waits; once Postbox can’t try again, it closes and its parent hears', async () => {
  const { r, review } = asked(async () => {
    throw withTransient(new Error('Overloaded.'), 529);
  });
  /** @type {() => void} */
  let fire = () => {};
  Object.assign(r.rt.config, { transientRetryMs: [60_000], retryAfter: (/** @type {number} */ _wait, /** @type {() => void} */ f) => void (fire = f) });
  await review();
  await waits(r);
  assert.ok(childSession(r).autoRetry, 'it waits for its provider');
  r.rt.turnService.retry = async () => {
    throw new Error('The run clock is paused.');
  };
  fire();
  await r.gone();
  assert.equal(r.line().state, 'failed');
  await until(() => r.results().length === 1, 'its parent to hear');
});

/**
 * Holds the first close that waits for its agent’s process, until `resume`: the window a Stop on its parent can come in.
 * @param {any} r
 */
function pauseClose(r) {
  const { running, delivery } = r.rt;
  const afterExit = running.afterExit.bind(running);
  /** @type {() => void} */
  let resume = () => {};
  const paused = new Promise((done) => {
    resume = () => done(undefined);
  });
  const p = { held: false, resume: () => resume() };
  running.afterExit = (/** @type {string} */ id) => {
    if (p.held || !delivery.leaving.has(id)) return afterExit(id);
    p.held = true;
    return paused.then(() => afterExit(id));
  };
  return p;
}

/** The person stops @planner while a close is held, then lets it go on. @param {any} r @param {{ held: boolean, resume: () => void }} p */
async function stopParentMidClose(r, p) {
  await until(() => p.held, 'a close to wait for its process');
  await parentIdle(r);
  r.rt.requestStop(sessionOf(r, 'planner').id);
  p.resume();
  await until(() => !Object.values(r.store.state.personas).some((/** @type {any} */ x) => x.child), 'its children to leave');
  await sleep(100);
}

test('#2548 a Stop on its parent while it closes as failed leaves its parent untold, as a Stop does', async () => {
  const { r, review } = asked(async () => {
    throw new Error('The model isn’t available.');
  });
  const p = pauseClose(r);
  await review();
  await stopParentMidClose(r, p);
  assert.equal(turnsOf(r, 'planner').length, 2, 'its stopped parent runs no turn for its result');
  assert.equal(r.line().state, 'stopped');
});

test('#2548 a Stop on its parent while it closes done leaves its parent untold too', async () => {
  const r = setup();
  r.play.child.push(async (c) => c.text('Done.'));
  const p = pauseClose(r);
  start(r);
  await stopParentMidClose(r, p);
  assert.equal(turnsOf(r, 'planner').length, 1, 'its stopped parent runs no turn for its result');
  // It finished: its parent reads that, with its words, at its next turn, and isn’t told it didn’t.
  assert.equal(r.line().state, 'done');
  const inbox = r.rt.delivery.inbox(sessionOf(r, 'planner').id);
  assert.ok(
    inbox.some((/** @type {any} */ e) => e.source === 'notice' && /finished the task you gave it/.test(e.text) && /Done\./.test(e.text)),
    'its result, as a notice',
  );
  assert.ok(!inbox.some((/** @type {any} */ e) => /No result will come/.test(e.text ?? '')), 'not told it didn’t finish');
  const context = sessionOf(r, 'planner').context ?? [];
  assert.ok(!context.some((/** @type {string} */ t) => /No result will come/.test(t)), 'nor at its next turn');
});

test('#2548 a Stop on its parent while the last of a batch closes leaves its parent untold of the batch', async () => {
  const r = setup();
  /** @type {(() => void)[]} */
  const release = [];
  for (let i = 0; i < 2; i++)
    r.play.child.push(async (c) => {
      await new Promise((go) => release.push(() => go(undefined)));
      c.text('Done.');
    });
  start(r, '', { task: undefined, tasks: ['Task one', 'Task two'] });
  await until(() => release.length === 2, 'both at work');
  release[0]();
  await until(() => Object.values(r.store.state.personas).filter((/** @type {any} */ x) => x.child).length === 1, 'the first to leave');
  const p = pauseClose(r);
  release[1]();
  await stopParentMidClose(r, p);
  assert.equal(turnsOf(r, 'planner').length, 1, 'its stopped parent runs no turn for the batch’s result');
  assert.deepEqual(r.results(), []);
  // Both finished: its parent reads so at its next turn.
  const notice = r.rt.delivery.inbox(sessionOf(r, 'planner').id).find((/** @type {any} */ e) => e.source === 'notice' && /together/.test(e.text));
  assert.match(notice?.text ?? '', /All 2 agents you started together have finished their tasks/);
});

test('#2548 one whose quota came back, and whose cut-off reply Postbox couldn’t send again, closes', async () => {
  const { r, review } = asked(async () => {
    throw withQuota(new Error('Out of quota.'), { until: Date.now() + 200 });
  });
  r.rt.turnService.retry = async () => {
    throw new Error('The run clock is paused.');
  };
  await review();
  await r.gone();
  assert.equal(r.line().state, 'failed');
  await until(() => r.results().length === 1, 'its parent to hear');
});

test('#2548 of two cut-off replies, one Postbox couldn’t send again: it lives to finish the other', async () => {
  /** @type {number} */
  let reset = 0;
  const refuse = async () => {
    reset ||= Date.now() + 400;
    throw withQuota(new Error('Out of quota.'), { until: reset });
  };
  const { r, review } = asked(refuse);
  r.play.child.push(refuse, async (c) => c.text('Both done.'));
  const { turnService } = r.rt;
  const retry = turnService.retry.bind(turnService);
  let tries = 0;
  turnService.retry = async (/** @type {any[]} */ ...a) => {
    if (tries++ === 0) throw new Error('The run clock is paused.');
    return retry(...a);
  };
  await review();
  await until(() => turnsOf(r, 'child').length === 1 && !r.rt.turns.has(childSession(r).id), 'its first turn refused');
  r.rt.sendMessage(r.child().child.topicId, { text: `@${childSession(r).handle} and this too` });
  await until(() => childSession(r).quotaCut?.length === 2, 'two replies cut off');
  await r.gone();
  assert.equal(tries, 2, 'both went again');
  // Its second turn answered the ask to review, in its parent’s thread, and wasn’t cut short.
  const said = r.store.items(r.t.id).find((/** @type {any} */ i) => i.kind === 'agent' && i.text === 'Both done.');
  assert.equal(said?.status, 'done');
  assert.equal(r.line().state, 'done');
});

test('#2548 of two cut-off replies sent again as a peer’s turn on its quota ends well, one refused: it lives to finish the other', async () => {
  const refuse = async () => {
    throw withQuota(new Error('Out of quota.'), { until: Date.now() + 3_600_000 });
  };
  const { r, review } = asked(refuse);
  r.play.child.push(refuse, async (c) => c.text('Both done.'));
  const { turnService } = r.rt;
  const retry = turnService.retry.bind(turnService);
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((go) => {
    release = () => go(undefined);
  });
  let tries = 0;
  turnService.retry = async (/** @type {any[]} */ ...a) => {
    if (tries++ === 0) throw new Error('The run clock is paused.');
    await held;
    return retry(...a);
  };
  await review();
  await until(() => turnsOf(r, 'child').length === 1 && !r.rt.turns.has(childSession(r).id), 'its first turn refused');
  r.rt.sendMessage(r.child().child.topicId, { text: `@${childSession(r).handle} and this too` });
  await until(() => childSession(r).quotaCut?.length === 2, 'two replies cut off');
  // A turn of its parent, on the same quota, ended well (turn-quota.mjs, quotaBack): what was cut off goes again.
  quotaBack(r.rt, sessionOf(r, 'planner'));
  await until(() => tries === 2, 'the second to be sent again');
  await sleep(100);
  assert.ok(r.child() && !r.rt.delivery.leaving.has(childSession(r).id), 'it waits while the second is sent again');
  release();
  await r.gone();
  const said = r.store.items(r.t.id).find((/** @type {any} */ i) => i.kind === 'agent' && i.text === 'Both done.');
  assert.equal(said?.status, 'done');
  assert.equal(r.line().state, 'done');
});

test('#2548 one out of quota with no reset time, with a review asking for it, closes and its parent hears', async () => {
  const { r, review } = asked(async () => {
    throw withQuota(new Error('Out of quota.'), {});
  });
  await review();
  await r.gone();
  assert.equal(r.line().state, 'failed');
  // Its parent, on the same quota, is out too: its result waits in its inbox.
  const result = r.rt.delivery.inbox(sessionOf(r, 'planner').id).filter((/** @type {any} */ e) => e.source === 'result');
  assert.equal(result.length, 1);
  assert.match(result[0].text, /failed before it finished the task you gave it \(.*Out of quota\.\)/);
});

test('#2548 one whose own review waits for the person stays until they answer it', async () => {
  const { r, review, alerts } = asked(async (c) => {
    const block = { id: 'own-1', type: 'review', version: 1, fallback: 'Read my draft', format: 'markdown', content: '# Draft', required: ['you'] };
    assert.equal(c.tools.show_block({ block }).ok, true);
    throw new Error('The model isn’t available.');
  });
  await review();
  await waits(r);
  const own = () => r.store.items(r.child().child.topicId).find((/** @type {any} */ i) => i.block?.id === 'own-1');
  assert.ok(own() && !own().deletedAgent, 'its review still waits for the person');
  assert.deepEqual(alerts, [`@${childSession(r).handle}’s reply failed`], 'one that stays for the person alerts them');
  await until(() => told(r).some((/** @type {any} */ e) => /the person/.test(e.text)), 'its parent to hear it waits for the person');
  r.rt.act(r.child().child.topicId, own().id, 'submit', { verdict: 'approve' });
  await r.gone();
  await until(() => r.results().length === 1, 'its parent to hear');
});
