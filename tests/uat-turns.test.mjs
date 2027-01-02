// #289: the runner’s send_then_stop and its wait between steps (tools/uat/turns.mjs). In the p0 run of 24 October
// (uat-runs/2026-10-24T21-34-10-p0), the tester asked to press Stop 40 s after sending; the runner pressed it at 10 s,
// Postbox asked whether to stop the background job too (events.jsonl, seq 2721: stopAsk { jobs: 1 }, the session still
// at work), and the runner waited for the turn to end three minutes later instead of showing the question to the
// tester, which then reported that Stop did nothing. node:test’s mock timers stand in for the clock.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { stopAskText } from '../server/stop-ask.mjs';
import { JOBS_ANSWERS } from '../tools/uat/driver.mjs';
import { parseScenario } from '../tools/uat/scenario.mjs';
import * as turns from '../tools/uat/turns.mjs';
import { onFakeClock } from './uat-fake-clock.mjs';

// Read from the module, so the test runs (and fails) against the code from before the fix too.
const { sendThenStop, settle, STOP_AFTER_MAX_S, BLOCK_GRACE_MS, WAIT_MAX_S, TESTER_WAIT_S, namedWait, testerWait } = /** @type {any} */ (turns);

// What the driver reads of Postbox’s ask (driver.mjs, jobsAsk): the row’s text, then its buttons.
const ASK = `${stopAskText('researcher', 1)} ${JOBS_ANSWERS.stop[0]} ${JOBS_ANSWERS.keep[0]}`;

/**
 * A fake driver: when it was told to send and to stop, and Postbox’s question once Stop is pressed on a turn with a job.
 * With `doneAt`, the reply finished then, and Stop isn’t on screen after, as driver.mjs’s stopAll says.
 */
function fakeDriver({ job = true, doneAt = Infinity } = {}) {
  const at = { send: null, stop: null };
  return {
    at,
    send: async () => {
      at.send = Date.now();
    },
    stopAll: async () => {
      if (Date.now() >= doneAt) throw new Error('No Stop control is visible.');
      at.stop = Date.now();
    },
    jobsAsk: async () => (job && at.stop !== null ? ASK : null),
    working: async () => [],
  };
}

test('send_then_stop presses Stop after the seconds the tester asked for, and hands it the job question', async (t) => {
  const d = fakeDriver();
  const probes = { interrupts: [] };
  const lines = [];
  const said = await onFakeClock(t, () =>
    sendThenStop(d, { type: 'send_then_stop', text: 'start the heartbeat', seconds: 40 }, { step: 15, probes, log: (l) => lines.push(l) }),
  );
  assert.equal(d.at.stop - d.at.send, 40_000, 'Stop 40 s after sending, not 10');
  assert.match(said, /after 40 s/);
  assert.match(said, /Postbox asks: “@researcher has 1 background job running\. Stop it too\?/);
  assert.match(said, /Answer it with jobs/);
  // The interrupt is on the run’s record, for the triggers and the report, and in its log.
  assert.equal(probes.interrupts.length, 1);
  assert.deepEqual({ ...probes.interrupts[0], at: null }, { step: 15, at: null, do: 'stop', after: 40, stopped: true, asked: ASK, answered: null });
  assert.ok(
    lines.some((l) => /Stop .*40 s.*background job/.test(l)),
    lines.join('\n'),
  );
});

test('send_then_stop waits at most STOP_AFTER_MAX_S, and says so', async (t) => {
  const d = fakeDriver({ job: false });
  const said = await onFakeClock(t, () => sendThenStop(d, { type: 'send_then_stop', text: 'x', seconds: 4000 }, { step: 2, probes: { interrupts: [] } }));
  assert.equal(d.at.stop - d.at.send, STOP_AFTER_MAX_S * 1000);
  assert.match(said, new RegExp(`you asked for 4000 s; the run waits 1 to ${STOP_AFTER_MAX_S} s`));
  assert.match(said, /didn’t ask about background jobs/);
});

test('send_then_stop says so when the reply finished before the delay, and still records it', async (t) => {
  const d = fakeDriver({ doneAt: 25_000 });
  const probes = { interrupts: [] };
  let checks = 0;
  const said = await onFakeClock(t, () => sendThenStop(d, { text: 'x', seconds: 40 }, { step: 3, probes, onWait: async () => void checks++ }));
  assert.equal(said, 'No reply was working after 40 s, so nothing was stopped: it had finished.');
  assert.equal(probes.interrupts[0].stopped, false);
  // The mid-turn checks ran while it waited, every 5 s, as during an interrupt’s wait.
  assert.equal(checks, 7);
});

/**
 * Postbox’s state as the p0 run’s history has it: @researcher at work on a turn with one background job, Stop’s
 * question on screen from `askAt` (seq 2721) until the turn ends at `endAt`, three minutes later.
 */
function fakeApi({ askAt = 0, endAt = 180_000, block = null } = {}) {
  return async () => {
    const now = Date.now();
    const busy = now < endAt;
    const se = {
      id: 'se_M1rU2SmH',
      handle: 'researcher',
      threadId: 'th_main',
      state: busy ? 'tool' : 'idle',
      stopAsk: busy && askAt !== null && now >= askAt ? { at: askAt, jobs: 1 } : null,
      jobs: [{ id: 'bphfrvil3', state: busy ? 'running' : 'done', kept: false, turnId: 'turn_2XIkmVb5' }],
    };
    const items = block && now >= block.at ? [{ id: 'it_ask', kind: 'block', handle: 'researcher', block: { type: 'choice', prompt: 'Which file?' } }] : [];
    if (block && now >= block.at) se.state = now < (block.endAt ?? endAt) ? 'gen' : 'idle';
    return { state: { threads: { th_main: { id: 'th_main', members: [se.id] } }, sessions: { [se.id]: se }, apps: {}, items: { th_main: items } } };
  };
}
const ctx = (api, over = {}) => ({
  api,
  d: fakeDriver(),
  threadsUnderTest: () => ['th_main'],
  facts: { samples: [] },
  midTurnChecks: async () => {},
  opt: { 'turn-timeout': '900' },
  ...over,
});

test('the wait between steps hands back to the tester as soon as Stop asks about a background job', async (t) => {
  const told = new Set();
  const lines = [];
  const r = await onFakeClock(t, async () => {
    const out = await settle(ctx(fakeApi(), { told, handBack: true, log: (l) => lines.push(l) }));
    return { out, took: Date.now() };
  });
  assert.equal(r.out, null, 'not a turn past the time limit');
  // The fake clock starts at 0.
  assert.ok(r.took < 5000, `handed back after ${r.took} ms, not when the turn ended at 180 s`);
  assert.ok(
    lines.some((l) => /@researcher/.test(l) && /background job/.test(l)),
    lines.join('\n'),
  );
  // Handed back once: if the tester leaves the question, the next wait lasts until the turn ends, as before.
  const again = await onFakeClock(t, async () => {
    await settle(ctx(fakeApi({ endAt: 60_000 }), { told, handBack: true }));
    return Date.now();
  });
  assert.ok(again >= 60_000, `waited for the turn the second time (${again} ms)`);
});

test('a turn in a topic thread isn’t sampled against the conversation’s screen, which doesn’t show it (#2310)', async (t) => {
  const samples = async (/** @type {object} */ se) => {
    const facts = { samples: [] };
    const api = fakeApi({ askAt: null, endAt: 10_000 });
    const here = async () => {
      const { state } = await api();
      Object.assign(Object.values(state.sessions)[0], se);
      return { state };
    };
    await onFakeClock(t, () => settle(ctx(here, { facts })));
    return facts.samples.length;
  };
  assert.ok((await samples({})) > 0);
  assert.equal(await samples({ sideTurn: { threadId: 'th_topic', by: 'critic' } }), 0);
});

test('the wait hands back a block that asks once its turn has gone on BLOCK_GRACE_MS past it', async (t) => {
  const took = await onFakeClock(t, async () => {
    await settle(ctx(fakeApi({ askAt: null, block: { at: 20_000 } }), { told: new Set(), handBack: true }));
    return Date.now();
  });
  assert.equal(BLOCK_GRACE_MS, 10_000);
  assert.ok(took >= 20_000 + BLOCK_GRACE_MS && took < 20_000 + BLOCK_GRACE_MS + 2000, `handed back at ${took} ms`);
});

test('a block whose turn ends a few seconds after it is shown when the turn ends, not while its reply is written', async (t) => {
  // As in the recorded runs: the turn ends 2.5 to 4.3 s after the block, on a closing line.
  const took = await onFakeClock(t, async () => {
    await settle(ctx(fakeApi({ askAt: null, block: { at: 20_000, endAt: 24_000 } }), { told: new Set(), handBack: true }));
    return Date.now();
  });
  assert.ok(took >= 24_000 && took < 28_000, `the wait ended once the turn did (${took} ms), with the room calm`);
});

test('the wait after the last step still lets the turn finish: nobody is left to answer', async (t) => {
  const took = await onFakeClock(t, async () => {
    await settle(ctx(fakeApi({ endAt: 30_000 }), { told: new Set() }));
    return Date.now();
  });
  assert.ok(took >= 30_000, `waited until the turn ended (${took} ms)`);
});

// The tester’s wait action (testerWait). In the delivery run of 30 October the tester waited 20 s while three agents
// worked; the next step waits on their turns anyway, so a wait past them only holds the run.
const phaseWaits = (name) => parseScenario(readFileSync(new URL(`uat/e2e/scenarios/${name}.md`, import.meta.url), 'utf8')).phases.map((p) => namedWait(p.text));
const room = () => ['th_main'];

test('a phase’s own waits are read from its text, and send_then_stop’s delay isn’t one', () => {
  assert.deepEqual(phaseWaits('hostwakes'), [0, 180, 120]);
  assert.deepEqual(phaseWaits('remotehosts'), [70, 0, 0, 0, 0, 180, 0, 0, 0]);
  assert.deepEqual(phaseWaits('hostexpiry'), [70, 0]);
  assert.equal(phaseWaits('p0').at(-1), 60, 'twice, a minute apart');
  assert.deepEqual(phaseWaits('geminiroom'), [0, 0]);
  assert.equal(namedWait('Leave it open, then wait 10 minutes.'), WAIT_MAX_S);
});

test('a wake due in two minutes is a wait the phase asks for, whether its number is a word or digits', () => {
  // delivery.md’s phase 6: only a wait lets the wake come due, and a wait ended at 3 s burned the phase’s steps.
  assert.equal(phaseWaits('delivery')[5], 120);
  assert.equal(namedWait('Ask @developer to schedule a wake for itself in two minutes.'), 120);
  assert.equal(namedWait('Ask @developer to schedule a wake for itself in 2 minutes.'), 120);
  assert.equal(namedWait('Then, before you ask anything, use a wait of 180 seconds.'), 180);
  assert.equal(namedWait('Ask it twice, a minute apart.'), 60);
  assert.equal(namedWait('Drop the link for 30 seconds, every 5 seconds for 3 minutes.'), 0);
});

test('a wait the tester chooses runs at most TESTER_WAIT_S while agents work, and says so', async (t) => {
  const r = await onFakeClock(t, async () => {
    const said = await testerWait({ seconds: 60 }, { named: 0, api: fakeApi({ askAt: null }), threadsUnderTest: room });
    return { said, took: Date.now() };
  });
  assert.equal(TESTER_WAIT_S, 30);
  assert.ok(r.took >= 30_000 && r.took < 31_000, `waited ${r.took} ms`);
  assert.equal(r.said, 'Waited 30 s. You asked for 60 s; the run waits at most 30 s unless the phase asks for longer.');
});

test('a wait the tester chooses ends once no agent is working', async (t) => {
  const r = await onFakeClock(t, async () => {
    const said = await testerWait({ seconds: 20 }, { named: 0, api: fakeApi({ askAt: null, endAt: 8000 }), threadsUnderTest: room });
    return { said, took: Date.now() };
  });
  assert.ok(r.took >= 8000 && r.took < 12_000, `ended at ${r.took} ms, not 20 s`);
  assert.match(r.said, /^Waited \d+ s of 20: no agent was working, so the wait ended early\.$/);
});

test('a wait the phase asks for runs in full, though nobody works', async (t) => {
  const r = await onFakeClock(t, async () => {
    const said = await testerWait({ seconds: 180 }, { named: 180, api: fakeApi({ askAt: null, endAt: 0 }), threadsUnderTest: room });
    return { said, took: Date.now() };
  });
  assert.ok(r.took >= 180_000 && r.took < 181_000, `waited ${r.took} ms`);
  assert.equal(r.said, '');
});

/**
 * Postbox’s state as the gitpush scenario’s sixth run recorded it: @developer’s card for `git add notes.md` opens
 * (seq 81) and its session goes to `needs` (seq 82). Then a parallel call of the same turn starts, and the session
 * reads `tool` again (seq 86) while the card still waits. The turn can’t end until the card is answered.
 */
function cardThenParallelCall({ cardAt = 5000, toolAt = 6500 } = {}) {
  return async () => {
    const now = Date.now();
    const needs = now >= cardAt ? { kind: 'permission', itemId: 'it_N9XrmZiC', text: '@developer asks to run git add notes.md' } : null;
    // `needs` from the card until the parallel call starts, then `tool`, with the card still open.
    const state = needs && now < toolAt ? 'needs' : 'tool';
    const se = { id: 'se_1Uxk4bfz', handle: 'developer', threadId: 'th_main', state, needs };
    return { state: { threads: { th_main: { id: 'th_main', members: [se.id] } }, sessions: { [se.id]: se }, apps: {}, items: { th_main: [] } } };
  };
}

test('a card that waits while a parallel call of its turn runs ends the wait, rather than holding it to the time limit', async (t) => {
  const r = await onFakeClock(t, async () => {
    const out = await settle(ctx(cardThenParallelCall(), { told: new Set(), handBack: true }));
    return { out, took: Date.now() };
  });
  assert.equal(r.out, null, 'not a turn past the time limit');
  assert.ok(r.took < 5000 + BLOCK_GRACE_MS + 2000, `the tester had the card at ${r.took} ms, not when the run timed out`);
});

// #980: after the budget stopped the run, its last wait (`settle()`, no hand-back) sat on @developer’s open card, with
// its session reading `tool`, until the turn limit, so the run never ended. A card waits on the person, so it holds no wait.
test('the run’s last wait, after a budget stop, isn’t held by a card left open', async (t) => {
  const d = fakeDriver();
  const r = await onFakeClock(t, async () => {
    const out = await settle(ctx(cardThenParallelCall({ cardAt: 0, toolAt: 0 }), { d }));
    return { out, took: Date.now() };
  });
  assert.equal(r.out, null, 'not a turn past the time limit');
  assert.ok(r.took < 10_000, `the wait ended at ${r.took} ms, not at the 900 s limit`);
  assert.equal(d.at.stop, null, 'and it pressed no Stop');
});

/**
 * #1664: the Kiro wall-time run of batch 4 (uat-runs/2026-11-23T06-31-18-b4-trial-kiro). The bound stopped @researcher
 * while it fixed its app, the app stayed “fixing” with the agent idle, and the wait sat on it for the whole turn
 * timeout, then pressed Stop on a page that had none and threw, so the run wrote no report.
 */
function fixingApp() {
  return async () => {
    const se = { id: 'se_uMs2hiO8', handle: 'researcher', threadId: 'th_main', state: 'idle' };
    const apps = { app_woirjn7q: { id: 'app_woirjn7q', threadId: 'th_main', check: { status: 'fixing', attempt: 1 } } };
    return { state: { threads: { th_main: { id: 'th_main', members: [se.id] } }, sessions: { [se.id]: se }, apps, items: { th_main: [] } } };
  };
}

test('#1664 once the run’s bound has stopped it, the wait isn’t held by an app left fixing', async (t) => {
  const d = fakeDriver();
  const r = await onFakeClock(t, async () => {
    const out = await settle(ctx(fixingApp(), { d, stopped: () => true }));
    return { out, took: Date.now() };
  });
  assert.equal(r.out, null, 'not a turn past the time limit');
  assert.ok(r.took < 10_000, `the wait ended at ${r.took} ms, not at the 900 s limit`);
  assert.equal(d.at.stop, null, 'and it pressed no Stop');
});

test('#1664 a wait past its time limit with no Stop on screen says so, rather than failing the run', async (t) => {
  const d = fakeDriver({ doneAt: 0 });
  const out = await onFakeClock(t, () => settle(ctx(fixingApp(), { d, opt: { 'turn-timeout': '60' } })));
  assert.match(out, /after 60 s/);
  assert.match(out, /No Stop control is visible/);
});
