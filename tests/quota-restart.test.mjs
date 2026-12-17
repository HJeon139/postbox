// What a quota cut off goes again by itself once the quota is back (#2344): every refused turn’s work, oldest first, its
// agent told what it had started, and nothing the person dismissed or retried. The reset’s timer is a real one, set close.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { dismissFailed } from '../server/card-needs.mjs';
import { withQuota } from '../server/harness-failure.mjs';
import { keepCut } from '../server/quota-again.mjs';
import { Runtime } from '../server/runtime.mjs';
import { stopTimers } from '../server/runtime-close.mjs';
import { agentState } from '../shared/agent-state.mjs';
import { ScriptedAdapter, settle, setup, sleep } from './side-threads-fixture.mjs';

const refused = (/** @type {number | null} */ until) => async () => {
  throw withQuota(new Error('You’ve hit your usage limit.'), { until });
};
const said = (/** @type {any} */ c) => JSON.stringify([c.message, c.ctx?.context ?? null]);
const replies = (/** @type {any} */ f, who = f.beta) =>
  Object.keys(f.store.state.threads)
    .flatMap((id) => f.store.items(id))
    .filter((i) => i.kind === 'agent' && i.sessionId === who.id);
const se = (/** @type {any} */ f) => f.store.state.sessions[f.beta.id];
async function until(/** @type {() => any} */ ok, /** @type {string} */ what) {
  for (let i = 0; i < 600; i++) {
    const v = ok();
    if (v) return v;
    await sleep(5);
  }
  return assert.fail(`timed out waiting for ${what}`);
}
/** @beta’s turn is refused for quota, which is out until `at`, after `before` ran in it. */
async function cutOff(/** @type {any} */ f, /** @type {number | null} */ at, text = '@beta build the report', before = async (/** @type {any} */ _c) => {}) {
  f.adapter.next.push(async (/** @type {any} */ c) => {
    await before(c);
    await refused(at)();
  });
  f.rt.sendMessage(f.t.id, { text });
  await until(() => se(f).quota, 'the refusal');
  await settle(f.rt);
}
/** The reset passes: its time comes, however long the arranging took. */
const past = (/** @type {any} */ f) => f.rt.sessions.update(f.beta.id, { quota: { ...se(f).quota, until: Date.now() - 1 } });

test('#2344 what a refused turn took goes again by itself at the reset, once', async () => {
  const f = setup();
  await cutOff(f, Date.now() + 150);
  assert.equal(f.adapter.calls.length, 1);
  assert.equal(agentState(se(f)).state, 'quota');
  f.adapter.next.push(async (/** @type {any} */ c) => c.text('The report is built.'));
  await until(() => f.adapter.calls.length === 2, 'the work to go again');
  await settle(f.rt);
  assert.match(said(f.adapter.calls[1]), /build the report/);
  assert.deepEqual(
    replies(f).map((i) => [i.status, i.text]),
    [
      ['retried', ''],
      ['done', 'The report is built.'],
    ],
  );
  assert.deepEqual([se(f).state, se(f).quota, se(f).quotaCut ?? null], ['idle', null, null]);
  await sleep(40);
  assert.equal(f.adapter.calls.length, 2);
});

test('#2344 its agent is told it was cut off, and what it had started', async () => {
  const f = setup();
  await cutOff(f, Date.now() + 150, '@beta push it', async (c) => c.activity({ id: 's1', label: 'Ran git push', tool: 'Bash', state: 'done' }));
  f.adapter.next.push(async (/** @type {any} */ c) => c.text('It was pushed.'));
  await until(() => f.adapter.calls.length === 2, 'the work to go again');
  assert.match(said(f.adapter.calls[1]), /quota ran out before you finished.*Ran git push.*before you repeat/s);
});

test('#2344 two messages refused, one after the other, both go again, the older first', async () => {
  const f = setup();
  const at = Date.now() + 400;
  await cutOff(f, at, '@beta first job');
  await cutOff(f, at, '@beta second job');
  for (let i = 0; i < 2; i++) f.adapter.next.push(async (/** @type {any} */ c) => c.text('Done.'));
  await until(() => f.adapter.calls.slice(2).some((c) => /second job/.test(said(c))), 'both to go again');
  await settle(f.rt);
  const again = f.adapter.calls.slice(2).map(said).join('\n');
  assert.ok(again.indexOf('first job') >= 0 && again.indexOf('first job') < again.indexOf('second job'), again);
  assert.ok(replies(f).every((i) => i.status !== 'failed'));
});

test('#2344 a reset nobody knows: it goes again when a turn on that quota ends well', async () => {
  const f = setup();
  await cutOff(f, null);
  f.adapter.next.push(async (/** @type {any} */ c) => c.text('Working again.'));
  f.rt.sendMessage(f.t.id, { text: '@alpha are you there?' });
  await until(() => f.adapter.calls.filter((c) => c.handle === 'beta').length === 2, 'the work to go again');
});

test('#2344 one the person dismissed, or retried, doesn’t go again', async () => {
  for (const how of ['dismiss', 'retry']) {
    const f = setup();
    await cutOff(f, Date.now() + 150);
    const [failed] = replies(f);
    if (how === 'dismiss') dismissFailed(f.rt, f.t.id, failed.id);
    else {
      f.adapter.next.push(async (/** @type {any} */ c) => c.text('Done.'));
      await f.rt.turnService.retry(f.t.id, failed.id);
      await settle(f.rt);
    }
    const calls = f.adapter.calls.length;
    await sleep(250);
    assert.equal(f.adapter.calls.length, calls, how);
  }
});

test('#2344 a restart before the reset, or after it passed, loses nothing', async () => {
  for (const passed of [false, true]) {
    const f = setup();
    await cutOff(f, Date.now() + (passed ? 60_000 : 250));
    if (passed) past(f);
    stopTimers(f.rt);
    const after = new ScriptedAdapter();
    const again = new Runtime({ store: f.store, adapters: new AdapterRegistry().register(after), config: f.rt.config });
    after.rt = again;
    after.next.push(async (/** @type {any} */ c) => c.text('Done.'));
    again.drainAll();
    await until(() => after.calls.length === 1, `the work to go again, passed: ${passed}`);
    assert.match(said(after.calls[0]), /build the report/);
  }
});

test('#2344 a reset that was wrong is tried again later and later, not at once and not never', async () => {
  const f = setup();
  await cutOff(f, Date.now() + 60_000);
  const waits = [];
  for (const wrong of [Date.now() - 5000, null, Date.now() - 5000]) {
    past(f);
    f.adapter.next.push(refused(wrong));
    const calls = f.adapter.calls.length;
    const now = Date.now();
    f.rt.turnService.quotaAgain(f.beta.id);
    await until(() => f.adapter.calls.length === calls + 1 && se(f).state === 'failed', 'the try');
    await settle(f.rt);
    waits.push(Math.round((se(f).quota.until - now) / 60_000));
  }
  assert.deepEqual(waits, [1, 2, 4]);
  assert.equal(replies(f).filter((i) => i.status === 'failed').length, 1, 'one reply waits, however many tries');
});

test('#2344 a scheduled wake whose own turn was refused goes again too', async () => {
  const f = setup();
  f.adapter.next.push(async (/** @type {any} */ c) => {
    await c.tools.schedule_wake({ in_minutes: 0.01, note: 'Check the run.' });
    c.text('Later.');
  });
  f.rt.sendMessage(f.t.id, { text: '@beta watch the run' });
  await settle(f.rt);
  f.adapter.next.push(refused(Date.now() + 1000));
  await until(() => se(f).quota, 'the wake to be refused');
  const calls = f.adapter.calls.length;
  f.adapter.next.push(async (/** @type {any} */ c) => c.text('The run is fine.'));
  await until(() => f.adapter.calls.length === calls + 1, 'the wake to go again');
  assert.match(said(f.adapter.calls.at(-1)), /Check the run/);
});

test('#2344 nothing goes while the quota is still out, as when its reset moved later', async () => {
  const f = setup();
  await cutOff(f, Date.now() + 60_000);
  await f.rt.turnService.quotaAgain(f.beta.id);
  await settle(f.rt);
  assert.equal(f.adapter.calls.length, 1);
});

test('#2344 an agent moved to another harness goes on there at once', async () => {
  const f = setup();
  const other = Object.assign(new ScriptedAdapter(), { name: 'other' });
  other.rt = f.rt;
  f.rt.adapters.register(other);
  await cutOff(f, Date.now() + 60_000);
  f.rt.updatePersona(f.b.id, { backend: 'other' });
  await until(() => other.calls.length === 1, 'the work to go on there');
  assert.match(said(other.calls[0]), /build the report/);
});

test('#2344 one that can’t be sent again needs the person, once, rather than waiting for nothing', async () => {
  const f = setup();
  await cutOff(f, Date.now() + 60_000);
  const [failed] = replies(f);
  f.rt.threads.patchItem(f.t.id, failed.id, { asked: { lost: true, summarizeTo: null } });
  past(f);
  await f.rt.turnService.quotaAgain(f.beta.id);
  assert.deepEqual([se(f).needs?.kind, se(f).needs?.itemId, se(f).quotaCut], ['failed', failed.id, null]);
  assert.match(se(f).needs.text, /couldn’t recover the request/);
});

test('#2344 a turn its CLI started itself, which was asked nothing, isn’t kept to go again', async () => {
  const f = setup();
  await cutOff(f, Date.now() + 60_000);
  const before = se(f).quotaCut;
  keepCut(f.rt, { kind: 'cli', sessionId: f.beta.id, threadId: f.t.id, steps: [] }, 'it_x');
  assert.deepEqual(se(f).quotaCut, before);
});

test('#2344 while Postbox can’t save, nothing goes, and it goes once it can', async () => {
  const f = setup();
  await cutOff(f, Date.now() + 60_000);
  past(f);
  f.store.writable = false;
  await f.rt.turnService.quotaAgain(f.beta.id);
  assert.equal(f.adapter.calls.length, 1);
  assert.equal(replies(f)[0].status, 'failed');
  f.store.writable = true;
  for (const go of f.rt.storeWait.splice(0)) go();
  await until(() => f.adapter.calls.length === 2, 'the work to go again');
});
