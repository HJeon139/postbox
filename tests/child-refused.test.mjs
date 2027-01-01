// #2889: a temporary agent whose turn ended after a refused step, with nothing said, tells its parent which step and why
// (server/child-refused.mjs); and the refusal doesn’t name a cause Postbox can’t know (server/adapters/agy-refusals.mjs).

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { createAgyMapper } from '../server/adapters/antigravity-cli.mjs';
import { closeChild } from '../server/child-close.mjs';
import { refusedStep } from '../server/child-refused.mjs';
import { stays } from '../server/child-stay.mjs';
import { agyErrorLine } from '../server/remote/host/agy-error-line.mjs';
import { FELL_BACK } from '../shared/agy-fell-back.mjs';
import { hostPaths, message, TURN_FILES } from '../shared/remote-protocol.mjs';
import { ledRoom } from './review-left-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

// The wording agy 1.6.6 has for stderr, taken from its program. Its own log file words the same event as FELL_BACK_LOG.
const STDERR = 'warning: --mode auto is not available: AppArmor restricts unprivileged user namespaces; continuing in the default mode.\n';
const FELL_BACK_LOG = 'Print mode: --mode auto is unavailable (AppArmor restricts unprivileged user namespaces), continuing in the default mode\n';

/**
 * A recorded agy stream replayed for an Auto persona, then the turn’s end given the stderr agy kept. Returns the steps
 * as the turn’s record keeps them: the last state of each.
 * @param {string} name @param {string} stderr
 */
function replay(name, stderr) {
  /** @type {Map<string, any>} */
  const kept = new Map();
  const ctx = {
    persona: { handle: 'gem', model: 'gemini-3.8-flash-high', permissionMode: 'auto', tools: [] },
    state: {},
    saveState: () => {},
    text: () => {},
    activity: (/** @type {any} */ a) => kept.set(a.id, { ...kept.get(a.id), ...a }),
    status: () => {},
    reported: () => {},
  };
  const m = createAgyMapper(ctx, { now: () => 1000 });
  const lines = readFileSync(new URL(`fixtures/antigravity-cli/${name}.jsonl`, import.meta.url), 'utf8')
    .trim()
    .split('\n');
  for (const l of lines) m.push(JSON.parse(l));
  m.close();
  m.rewordRefusals(stderr);
  return [...kept.values()];
}

/** What the parent’s result adds for a child whose turn recorded these steps. @param {any[]} recorded */
function added(recorded) {
  return said({ th_c: [{ turnId: 't1', activity: { steps: recorded } }] }, 't1');
}

/**
 * The same, from each thread’s replies and the turn the child had last.
 * @param {Record<string, any[]>} threads @param {string} lastTurnId
 */
function said(threads, lastTurnId) {
  const turnItems = (/** @type {string} */ id, /** @type {string} */ turnId) =>
    threads[id].filter((i) => i.turnId === turnId).map((i) => ({ kind: 'agent', sessionId: 'se_c', ...i }));
  const rt = { store: { pending: { turnItems } }, threads: { conversationThreads: () => Object.keys(threads) } };
  return refusedStep(rt, { id: 'se_c', threadId: 'th_c', lastTurnId });
}

test('the parent’s result names the refused last step and the refusal’s detail, from a recorded stream', () => {
  const text = added(replay('auto-unavailable', ''));
  assert.match(text, /^\n\nIts turn ended after a refused step: “Ran echo hi > out\.txt”\. Antigravity refused this call in the mode it ran in/);
});

test('a turn with no step refused adds nothing', () => {
  assert.equal(added([{ label: 'Ran ls', state: 'done' }]), '');
  assert.equal(added([{ label: 'Read a', state: 'failed', detail: 'file does not exist' }]), '');
});

// #2914: agy ran the rest of the model’s calls after the refused one, so the refusal wasn’t the last step.
test('the parent hears of a refused read and the missing file read after it, from a recorded stream', () => {
  const text = added(replay('refused-git-then-missing', ''));
  assert.match(text, /^\n\nIts turn ended after a refused step: “Read \.git”\. Antigravity refused this call in the mode it ran in/);
  assert.match(text, /\n\nAfter it, “Read run\.sh” \(file_path: \/work\/olive-wren\/casetables\/2791c\/run\.sh\) failed: file does not exist\.$/);
  const later = [
    { label: 'Ran ls', state: 'denied', detail: 'no' },
    { label: 'Read a', state: 'done' },
  ];
  assert.match(added(later), /refused step: “Ran ls”\. no$/);
});

test('a refusal an earlier turn ended on isn’t how its last turn ended', () => {
  const refused = { turnId: 't1', activity: { steps: [{ label: 'Ran ls', state: 'denied' }] } };
  assert.equal(said({ th_c: [refused, { turnId: 't2', activity: { steps: [] } }] }, 't2'), '');
  // Its last turn can be in another thread of the conversation, where the person @-mentioned it.
  const read = { turnId: 't2', activity: { steps: [{ label: 'Read a', state: 'done' }] } };
  assert.equal(said({ th_c: [refused], th_main: [read] }, 't2'), '');
  assert.match(said({ th_c: [{ ...read, turnId: 't0' }], th_main: [refused] }, 't1'), /ended after a refused step: “Ran ls”/);
});

test('a turn that answered after the refusal, in any thread, didn’t end at it', () => {
  const steps = [{ label: 'Ran ls', state: 'denied' }];
  assert.equal(said({ th_c: [], th_main: [{ turnId: 't2', text: 'I couldn’t run ls; here’s my answer.', activity: { steps } }] }, 't2'), '');
});

test('the command and the cause keep their underscores', () => {
  const text = added([{ label: 'Ran ./run_all_tests.sh', state: 'denied', detail: 'kernel.apparmor_restrict_unprivileged_userns = 1' }]);
  assert.match(text, /“Ran \.\/run_all_tests\.sh”\. kernel\.apparmor_restrict_unprivileged_userns = 1/);
});

test('a note on how agy’s turn ended, or a thought, after the refused step doesn’t hide it', () => {
  assert.match(added(replay('retried-then-refused', '')), /ended after a refused step: “Ran find \. -maxdepth 4”/);
  assert.match(added(replay('error-after-refusal', '')), /ended after a refused step: “Read package\.json”/);
  assert.match(
    added([
      { label: 'Ran ls', state: 'denied' },
      { label: 'Hm', state: 'done', kind: 'thought' },
    ]),
    /“Ran ls”/,
  );
});

test('a turn that failed for another reason, or that was stopped, didn’t end at the step refused before it', () => {
  const ended = (/** @type {any} */ how) => said({ th_c: [{ turnId: 't1', activity: { steps: [{ label: 'Ran ls', state: 'denied' }] }, ...how }] }, 't1');
  assert.equal(ended({ status: 'failed', error: 'The model isn’t available.' }), '');
  assert.equal(ended({ status: 'stopped' }), '');
  // One that ended with no reply failed for that alone, and keeps its raw ending (server/empty-reply.mjs).
  const empty = { status: 'failed', error: '@gem’s turn ended without a reply.', rawEnding: { backend: 'antigravity-cli', lines: [] } };
  assert.match(ended(empty), /ended after a refused step: “Ran ls”/);
});

test('a fall back from Auto says so, and gives the cause agy gave', () => {
  const step = replay('auto-unavailable', STDERR).find((s) => s.state === 'denied');
  assert.match(step.detail, /Auto was asked for, but agy ran in its default mode\. It said: “.*AppArmor restricts unprivileged user namespaces/);
  assert.doesNotMatch(step.detail, /account doesn’t offer|would have asked/);
  assert.match(added(replay('auto-unavailable', STDERR)), /ran in its default mode/);
});

test('a fall back for the account’s sake doesn’t blame the computer, and a long cause is cut', () => {
  const detail = (/** @type {string} */ line) => replay('auto-unavailable', line).find((s) => s.state === 'denied').detail;
  const account = detail('warning: --mode auto is not available for this account; continuing in the default mode.\n');
  assert.match(account, /It said: “.*not available for this account/);
  assert.doesNotMatch(account, /computer|sandbox/);
  const long = detail(`warning: --mode auto is not available: ${'x'.repeat(900)}; continuing in the default mode.\n`);
  assert.ok(long.length < 400, 'the parent’s result holds it whole (child-refused.mjs)');
});

test('a refusal with no known cause says the mode agy ran in, and guesses no cause', () => {
  const step = replay('auto-unavailable', 'unrelated words\n').find((s) => s.state === 'denied');
  assert.match(step.detail, /refused this call in the mode it ran in/);
  assert.match(step.detail, /can’t tell which mode it ran in/);
  assert.doesNotMatch(step.detail, /account doesn’t offer|sandbox|AppArmor|default mode/);
});

test('agy’s own line about falling back from Auto is what says so', () => {
  assert.ok(FELL_BACK.test(STDERR));
  assert.ok(FELL_BACK.test(FELL_BACK_LOG));
  // Recorded on stderr (agy 1.6.6).
  assert.ok(FELL_BACK.test('warning: --mode auto is not available for this account; continuing in the default mode.\n'));
  assert.ok(!FELL_BACK.test('Print mode: using --mode auto\n'));
});

test('on a host, the fall-back line at the start of agy’s log is sent with its end, past a long log, with the error line', async () => {
  const p = hostPaths(tempDir('pb-agy-fell-'), '0.10.0');
  mkdirSync(p.turn('t1'), { recursive: true });
  writeFileSync(p.turn('t1', TURN_FILES.start), JSON.stringify({ harness: 'antigravity-cli' }));
  writeFileSync(p.turn('t1', TURN_FILES.err), `${STDERR}${'x'.repeat(200_000)}\nAGY_ERROR: {"status":"X"}\n`);
  const sent = await agyErrorLine(/** @type {any} */ ({ p }), 't1');
  assert.equal(sent, `${STDERR.trim()}\nAGY_ERROR: {"status":"X"}`);
  // What the laptop does with it: the stderr its adapter reads, so the refusal is worded again.
  const step = replay('auto-unavailable', `${sent}\n`).find((s) => s.state === 'denied');
  assert.match(step.detail, /ran in its default mode/);
});

test('closing the agent sends its parent the refused step in its result', async () => {
  const { s, lead } = ledRoom();
  await s.settle();
  const author = s.se('author');
  const persona = s.store.pending.persona(author.personaId);
  s.store.emit('persona', { ...persona, child: { ...persona.child, topicId: s.t.id, replyTo: s.t.id } });
  const steps = replay('auto-unavailable', STDERR);
  s.rt.threads.addItem(s.t.id, { kind: 'agent', sessionId: author.id, turnId: 'tr1', text: '', status: 'done', activity: { steps } });
  /** @type {any[]} */
  const sent = [];
  const send = s.rt.delivery.send.bind(s.rt.delivery);
  s.rt.delivery.send = (/** @type {any} */ e) => {
    sent.push(e);
    return send(e);
  };
  s.store.emit('session.patch', { id: author.id, patch: { lastTurnId: 'tr1' } });
  await closeChild(s.rt, s.store.pending.session(author.id), s.store.pending.persona(author.personaId), 'done');
  const result = sent.find((e) => e.sessionId === lead.id && e.from === author.handle);
  assert.match(
    result?.text ?? '',
    /It said nothing\.\n\nIts turn ended after a refused step: “Ran echo hi > out\.txt”\. Antigravity refused this call, .*default mode/,
  );
  await s.done();
});

test('a staying agent’s first result carries the refused step too', () => {
  /** @type {any[]} */
  const sent = [];
  const persona = { id: 'pe_1', child: { by: 'se_parent', stay: true, topicId: 'th_c', replyTo: 'th_1' } };
  const se = { id: 'se_1', handle: 'snowy-pond', personaId: persona.id, threadId: 'th_1', lastTurnId: 't1' };
  const item = { kind: 'agent', sessionId: se.id, turnId: 't1', activity: { steps: replay('auto-unavailable', '') } };
  const rt = {
    store: { pending: { session: () => ({ personaId: 'pe_x' }), persona: () => ({}), item: () => null, turnItems: () => [item] } },
    personas: { markChild: (/** @type {string} */ _id, /** @type {any} */ patch) => Object.assign(persona.child, patch) },
    delivery: { send: (/** @type {any} */ e) => sent.push(e) },
    threads: { conversationToWrite: () => 'th_1', conversationThreads: () => ['th_1'], patchItem: () => {} },
  };
  stays(/** @type {any} */ (rt), se, persona, false, () => ({ said: '' }));
  assert.match(sent[0].text, /It said nothing\.\n\nIts turn ended after a refused step: “Ran echo hi > out\.txt”/);
});

test('a refusal agy reports as a tool error is worded again too', () => {
  const step = replay('refused', STDERR).find((s) => s.state === 'denied');
  assert.match(step.detail, /ran in its default mode/);
});

test('the field sent with a turn’s end is within the protocol’s limit, and a quota line that can’t share it goes alone, whole', async () => {
  for (const [n, together] of [
    [1900, false],
    [1500, true],
  ]) {
    const p = hostPaths(tempDir('pb-agy-fell-'), '0.10.0');
    mkdirSync(p.turn('t1'), { recursive: true });
    writeFileSync(p.turn('t1', TURN_FILES.start), JSON.stringify({ harness: 'antigravity-cli' }));
    const quota = `AGY_ERROR: {"status":"RESOURCE_EXHAUSTED","message":"${'q'.repeat(n)}"}`;
    writeFileSync(p.turn('t1', TURN_FILES.err), `${STDERR}${quota}\n`);
    const error = String(await agyErrorLine(/** @type {any} */ ({ p }), 't1'));
    assert.equal(error.endsWith(quota), true, 'the quota line is whole and last');
    assert.equal(error.includes('--mode auto'), together);
    // What the daemon builds with it (daemon-follow.mjs): refused if it were over the limit.
    assert.doesNotThrow(() => message('daemon-to-postbox', 'ended', { turn: 't1', exit: { code: 0, signal: null, at: 1 }, size: 1, error }));
  }
});
