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
import { TURN_INPUT } from '../shared/limits.mjs';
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
/** @beta’s turn is refused for quota, out until `at`, after `before` ran in it. The reset keeps its lead over the refusal:
 * on a slow runner one dated beforehand has passed when the turn starts, which a refusal takes for a wrong time. */
async function cutOff(/** @type {any} */ f, /** @type {number | null} */ at, text = '@beta build the report', before = async (/** @type {any} */ _c) => {}) {
  const lead = at === null ? null : at - Date.now();
  f.adapter.next.push(async (/** @type {any} */ c) => {
    await before(c);
    await refused(lead === null ? null : Date.now() + lead)();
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

test('#2344 a message that calls off the one before it reaches the agent with it, in one turn, however many there are', async () => {
  const f = setup();
  const at = Date.now() + 60_000;
  await cutOff(f, at, '@beta deploy to production');
  for (let i = 0; i < 24; i++) await cutOff(f, at, `@beta and note ${i}.`);
  await cutOff(f, at, '@beta do NOT deploy');
  past(f);
  const calls = f.adapter.calls.length;
  f.adapter.next.push(async (/** @type {any} */ c) => c.text('I won’t.'));
  await f.rt.turnService.quotaAgain(f.beta.id);
  await settle(f.rt);
  assert.equal(f.adapter.calls.length, calls + 1, 'one turn');
  const given = said(f.adapter.calls[calls]);
  assert.ok(given.indexOf('deploy to production') < given.indexOf('note 0.') && given.indexOf('note 23.') < given.indexOf('do NOT deploy'), given);
  assert.match(given, /later one changes an earlier one, follow the later/);
  assert.ok(replies(f).every((i) => i.status !== 'failed'));
});

for (const who of ['the person', 'another agent'])
  test(`#2344 a request of ${who} the person calls off in another thread is told of it, in their words, before it starts`, async () => {
    const f = setup();
    const at = Date.now() + 60_000;
    if (who === 'the person') await cutOff(f, at, '@beta deploy to production');
    else {
      f.rt.sendMessage(f.t.id, { text: '@alpha hello' });
      await settle(f.rt);
      f.adapter.next.push(refused(at));
      f.rt.agentWake(f.alpha.id, 'beta', 'deploy to production');
      await until(() => se(f).quotaCut, 'the refusal');
      await settle(f.rt);
    }
    const root = f.store.items(f.t.id).find((i) => i.kind === 'user');
    const topic = f.rt.startTopic(f.t.id, root.id);
    f.adapter.next.push(refused(at));
    f.rt.sendMessage(topic.threadId, { text: '@beta do NOT deploy' });
    await until(() => (se(f).quotaCut ?? []).length === 2, 'the second refusal');
    await settle(f.rt);
    past(f);
    const mine = () => f.adapter.calls.filter((/** @type {any} */ c) => c.handle === 'beta');
    const calls = mine().length;
    for (let i = 0; i < 2; i++) f.adapter.next.push(async (/** @type {any} */ c) => c.text('I won’t.'));
    await f.rt.turnService.quotaAgain(f.beta.id);
    await until(() => mine().length >= calls + 2 && !f.rt.turns.size, 'both to go');
    const [first, second] = mine().slice(calls).map(said);
    assert.match(first, /deploy to production/);
    assert.match(first, /newer messages.*before you act.*do NOT deploy/is);
    assert.match(second, /do NOT deploy/);
    assert.doesNotMatch(second, /newer messages/i);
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
  // Every turn is scripted before the first, and the reset is dated when the wake is refused, as in cutOff: a wake fires
  // a second out at the soonest, and on a slow runner a reset dated a second ahead before that has passed by then.
  f.adapter.next.push(
    async (/** @type {any} */ c) => {
      await c.tools.schedule_wake({ in_minutes: 0.01, note: 'Check the run.' });
      c.text('Later.');
    },
    async () => refused(Date.now() + 300)(),
    async (/** @type {any} */ c) => c.text('The run is fine.'),
  );
  f.rt.sendMessage(f.t.id, { text: '@beta watch the run' });
  await until(() => f.adapter.calls.length === 3, 'the wake to go again');
  await settle(f.rt);
  assert.match(said(f.adapter.calls.at(-1)), /Check the run/);
  assert.deepEqual(
    replies(f).map((i) => [i.status, i.text, i.outOfQuota ?? false]),
    [
      ['done', 'Later.', false],
      ['retried', '', true],
      ['done', 'The run is fine.', false],
    ],
    'the wake’s own turn was refused for quota, and went again by itself',
  );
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

test('#2344 a newer message that doesn’t fit in the turn is quoted there, as is one a shutdown stopped, and one never given before isn’t', async () => {
  const f = setup();
  const at = Date.now() + 60_000;
  await cutOff(f, at, '@beta deploy to production');
  for (let i = 0; i < 6; i++) await cutOff(f, at, `@beta log ${i}: ${'x'.repeat(TURN_INPUT.entries / 4)}`);
  await cutOff(f, at, '@beta do NOT deploy');
  const { threadId } = f.rt.startTopic(f.t.id, f.store.items(f.t.id)[0].id);
  f.rt.delivery.send({ sessionId: f.beta.id, threadId, source: 'mention', text: 'a secret plan', from: 'you' }, { wake: false });
  // As a clean shutdown leaves what its stopped turn took: reopened as it was, not a resend, but given before (#2644).
  const stopped = f.rt.delivery.send({ sessionId: f.beta.id, threadId, source: 'mention', text: 'hold the release', from: 'you' }, { wake: false });
  f.rt.delivery.patch(stopped, { shutdownTurn: 'turn_stopped' });
  past(f);
  const calls = f.adapter.calls.length;
  await f.rt.turnService.quotaAgain(f.beta.id);
  await until(() => f.adapter.calls.length > calls, 'the first to go');
  const first = said(f.adapter.calls[calls]);
  // In that quote, not only among what the person said here, which every turn lists.
  assert.match(first, /before you act:[^#]*do NOT deploy/);
  assert.doesNotMatch(first, /a secret plan/, 'its sender may still take it back');
  assert.match(first, /before you act:[^#]*hold the release/, 'one a clean shutdown stopped was given before');
  await settle(f.rt);
});

test('#2344 a request that came with no entry of its own goes again too, after the rest', async () => {
  const f = setup();
  const at = Date.now() + 60_000;
  f.adapter.next.push(refused(at));
  f.rt.turnService.run(f.beta.id, { kind: 'user', text: 'the old way' });
  await until(() => se(f).quotaCut, 'the refusal');
  await settle(f.rt);
  await cutOff(f, at, '@beta the new way');
  past(f);
  const calls = f.adapter.calls.length;
  await f.rt.turnService.quotaAgain(f.beta.id);
  await until(() => f.adapter.calls.length === calls + 2 && !f.rt.turns.size, 'both to go');
  const [first, second] = f.adapter.calls.slice(calls).map(said);
  assert.match(first, /the new way/);
  assert.match(second, /the old way/);
});
