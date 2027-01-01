import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Checks } from '../server/check-service.mjs';
import { endLint, sendLint, stopLintTimers } from '../server/lint-delivery.mjs';
import { Running } from '../server/running.mjs';
import { Store } from '../server/store.mjs';

test('#336 a lint turn names an app version that no open page checked', () => {
  const calls = [];
  const timers = [];
  let now = 0;
  const entry = { sessionId: 's1', threadId: 't1', problems: [], sent: false, timer: null };
  // Checks’ own fields (server/check-service.mjs), which sendLint reads: its lint entries, the settings, the store and send.
  const checks = {
    lints: new Map([['turn-1', entry]]),
    config: {
      lintSettleMs: 5,
      lintWaitMaxMs: 15,
      now: () => now,
      setTimer(fn, ms) {
        const timer = { fn, ms, unref() {} };
        timers.push(timer);
        return timer;
      },
    },
    send(sessionId, message, options) {
      calls.push({ sessionId, message, options });
    },
    // sendLint reads the apps through the store's pending read (#601); nothing is held here, so it is the state's.
    store: {
      state: {
        apps: { explorer: { id: 'explorer', title: 'Corpus explorer', current: 5, sessionId: 's1', check: { status: 'pending' } } },
        sessions: { s1: { id: 's1' } },
      },
      pending: { apps: () => checks.store.state.apps },
    },
  };

  sendLint(/** @type {any} */ (checks), 'turn-1');
  while (timers.length) {
    const timer = timers.shift();
    now += timer.ms;
    timer.fn();
  }

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].message.problems, [
    {
      code: 'app-unchecked',
      message: 'No Postbox page was open to check Corpus explorer v5. It will be checked when one opens.',
      scope: { kind: 'app', id: 'explorer', title: 'Corpus explorer' },
    },
  ]);
});

// ── A lint turn of only undefined terms (#2519) ─────────────────────────────────────
// It costs no paid turn of its own: held past its settle, it joins the agent’s next turn (foldLint). A problem of
// any other kind still makes it go, with the terms.

/** Checks over a store with two agents, on a clock and timers the test runs. */
function rig() {
  const store = new Store(null);
  store.emit('project', { id: 'p1', name: 'P', folder: '/work' });
  store.emit('thread', { id: 'th_c', projectId: 'p1', title: 'C', kind: 'thread', parentId: null, members: ['se_1', 'se_2'], queue: [], createdAt: 1 });
  store.emit('session', { id: 'se_1', personaId: 'pe_a', threadId: 'th_c', handle: 'alpha', backend: 'mock' });
  store.emit('session', { id: 'se_2', personaId: 'pe_b', threadId: 'th_c', handle: 'beta', backend: 'mock' });
  /** @type {any[]} */
  const timers = [];
  const clock = { now: 0 };
  /** @type {any[]} */
  const sent = [];
  const config = {
    lintSettleMs: 5,
    lintWaitMaxMs: 15,
    now: () => clock.now,
    setTimer: (/** @type {Function} */ fn, /** @type {number} */ ms) => timers.push({ fn, ms, unref() {} }) && timers.at(-1),
  };
  const send = (/** @type {string} */ sessionId, /** @type {any} */ message) => sent.push({ sessionId, message });
  const checks = new Checks({ store, threads: /** @type {any} */ ({}), sessions: /** @type {any} */ ({}), running: new Running(), send, config });
  /** Runs the timers due, as time passes, until none is left. */
  const runTimers = () => {
    while (timers.length) {
      const timer = timers.shift();
      clock.now += timer.ms;
      timer.fn();
    }
  };
  return { store, checks, sent, timers, runTimers };
}

const term = (/** @type {string} */ t) => ({ code: 'undefined-term', message: `“${t}” isn’t defined.`, scope: { kind: 'term', term: t, key: t } });
const DIAGRAM = { code: 'text-too-small', message: 'Drawn at 7 px.', scope: { kind: 'diagram', index: 0, excerpt: 'graph LR' } };
const turn = (/** @type {string} */ id, sessionId = 'se_1', threadId = 'th_c') => ({ id, sessionId, threadId, kind: 'turn' });
const codes = (/** @type {any} */ s) => s.message.problems.map((/** @type {any} */ p) => p.code);

test('#2519 a lint turn of only undefined terms isn’t sent: the agent’s next turn carries them', () => {
  const { checks, sent, timers, runTimers } = rig();
  endLint(checks, turn('tu_1'), [term('Step 2')]);
  runTimers();
  assert.deepEqual(sent, [], 'no lint turn of its own');
  const entry = checks.lints.get('tu_1');
  assert.equal(entry.timer, null, 'nor a timer left waiting');
  assert.equal(timers.length, 0);
  const message = checks.foldLint('se_1', 'th_c', { text: 'next' });
  assert.match(message.lint, /^\[Postbox\] Postbox checked your last reply[\s\S]*- Step 2/);
  assert.deepEqual(message.lintTaken, [entry]);
  assert.deepEqual(checks.foldLint('se_1', 'th_c', { text: 'again' }), { text: 'again' }, 'folded once');
});

test('#2519 a problem of another kind reported during the settle sends the lint turn, with the terms', () => {
  const { checks, sent, runTimers } = rig();
  endLint(checks, turn('tu_1'), [term('Step 2')]);
  assert.equal(checks.lint('se_1', 'tu_1', [DIAGRAM]), true);
  runTimers();
  assert.deepEqual(sent.map(codes), [['undefined-term', 'text-too-small']]);
  assert.deepEqual(checks.foldLint('se_1', 'th_c', { text: 'next' }), { text: 'next' }, 'nothing left to fold');
});

test('#2519 a problem of another kind reported after a terms-only lint turn was held sends it then, with the terms', () => {
  const { checks, sent, runTimers } = rig();
  endLint(checks, turn('tu_1'), [term('Step 2')]);
  runTimers();
  assert.equal(checks.lint('se_1', 'tu_1', [DIAGRAM]), true, 'the agent will hear of it');
  runTimers();
  assert.deepEqual(sent.map(codes), [['undefined-term', 'text-too-small']]);
  assert.equal(checks.lint('se_1', 'tu_1', [DIAGRAM]), false, 'its lint turn has gone');
});

test('#2519 an app no page checked sends a terms-only lint turn, as it would have gone before', () => {
  const { store, checks, sent, runTimers } = rig();
  store.emit('app', { id: 'explorer', title: 'Corpus explorer', current: 5, sessionId: 'se_1', threadId: 'th_c', check: { status: 'pending' } });
  endLint(checks, turn('tu_1'), [term('Step 2')]);
  runTimers();
  assert.deepEqual(sent.map(codes), [['undefined-term', 'app-unchecked']]);
});

test('#2519 held terms given back by a turn that never reached the agent go with its next turn', () => {
  const { checks, runTimers } = rig();
  endLint(checks, turn('tu_1'), [term('Step 2')]);
  runTimers();
  const lost = checks.foldLint('se_1', 'th_c', { text: 'next' });
  // What store-outage.mjs’s takenBack does with them (#1904).
  for (const e of lost.lintTaken) e.sent = false;
  assert.match(checks.foldLint('se_1', 'th_c', { text: 'again' }).lint, /- Step 2/);
});

test('#2519 held terms of two turns fold into the one next turn of their agent, and not another agent’s', () => {
  const { checks, sent, runTimers } = rig();
  endLint(checks, turn('tu_1'), [term('Step 2')]);
  runTimers();
  endLint(checks, turn('tu_2'), [term('Phase 4')]);
  runTimers();
  assert.deepEqual(sent, []);
  assert.deepEqual(checks.foldLint('se_2', 'th_c', { text: 'theirs' }), { text: 'theirs' }, 'another agent’s turn takes none');
  const message = checks.foldLint('se_1', 'th_c', { text: 'next' });
  assert.match(message.lint, /- Step 2\n- Phase 4/);
  assert.equal(message.lintTaken.length, 2);
});

test('#2519 held terms from the conversation wait for its next turn: a turn in a topic thread takes none', () => {
  const { checks, runTimers } = rig();
  endLint(checks, turn('tu_1'), [term('Step 2')]);
  runTimers();
  assert.deepEqual(checks.foldLint('se_1', 'th_t1', { text: 'in the topic' }), { text: 'in the topic' });
  assert.match(checks.foldLint('se_1', 'th_c', { text: 'back in the conversation' }).lint, /- Step 2/);
});

test('#2519 held terms from one topic thread aren’t folded into a turn in another', () => {
  const { checks, runTimers } = rig();
  endLint(checks, turn('tu_1', 'se_1', 'th_t1'), [term('Step 2')]);
  runTimers();
  assert.deepEqual(checks.foldLint('se_1', 'th_t2', { text: 'in topic 2' }), { text: 'in topic 2' });
  assert.deepEqual(checks.foldLint('se_1', 'th_c', { text: 'in the conversation' }), { text: 'in the conversation' });
  const message = checks.foldLint('se_1', 'th_t1', { text: 'back in topic 1' });
  assert.match(message.lint, /- Step 2/);
  assert.deepEqual(message.lintTaken, [checks.lints.get('tu_1')]);
});

test('#2519 a lint turn with another problem, still settling, folds into the agent’s next turn in any thread', () => {
  const { checks } = rig();
  endLint(checks, turn('tu_1'), [term('Step 2'), DIAGRAM]);
  const message = checks.foldLint('se_1', 'th_t1', { text: 'in the topic' });
  assert.match(message.lint, /- Step 2[\s\S]*7 px/);
  assert.equal(checks.lints.get('tu_1').sent, true, 'so no lint turn lands after it');
});

test('#2519 a problem reported for a retired fork’s held terms isn’t told, since no lint turn goes to it', () => {
  const { store, checks, sent, runTimers } = rig();
  endLint(checks, turn('tu_1'), [term('Step 2')]);
  runTimers();
  store.emit('session.patch', { id: 'se_1', patch: { retiredFork: true } });
  assert.equal(checks.lint('se_1', 'tu_1', [DIAGRAM]), false, 'so a diagram check doesn’t mark it told');
  runTimers();
  assert.deepEqual(sent, []);
});

test('#2519 held lint turns keep no timer, and the oldest past the 200 kept are dropped', () => {
  const { checks, timers, runTimers } = rig();
  for (let i = 0; i < 201; i++) {
    endLint(checks, turn(`tu_${i}`), [term(`Step ${i}`)]);
    runTimers();
  }
  assert.equal(timers.length, 0);
  assert.equal(checks.lints.size, 200);
  assert.ok(!checks.lints.has('tu_0'));
  assert.ok([...checks.lints.values()].every((e) => e.timer === null && !e.sent));
  stopLintTimers(checks);
  assert.equal(checks.foldLint('se_1', 'th_c', { text: 'next' }).lintTaken.length, 200);
});
