// #2889: a temporary agent whose turn ended at a refused step, with nothing said, tells its parent which step and why
// (server/child-refused.mjs); and the refusal doesn’t name a cause Postbox can’t know (server/adapters/agy-refusals.mjs).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FELL_BACK } from '../server/adapters/agy-refusals.mjs';
import { createAgyMapper } from '../server/adapters/antigravity-cli.mjs';
import { closeChild } from '../server/child-close.mjs';
import { refusedLast } from '../server/child-refused.mjs';
import { ledRoom } from './review-left-fixture.mjs';

const STDERR = 'Print mode: --mode auto is unavailable (AppArmor restricts unprivileged user namespaces), continuing in the default mode\n';

/** The steps a recorded agy stream reports for an Auto persona, given what agy wrote to stderr. @param {string} name @param {string} stderr */
function steps(name, stderr) {
  /** @type {any[]} */
  const out = [];
  const ctx = {
    persona: { handle: 'gem', model: 'gemini-3.8-flash-high', permissionMode: 'auto', tools: [] },
    state: {},
    saveState: () => {},
    text: () => {},
    activity: (/** @type {any} */ a) => out.push(a),
    status: () => {},
    reported: () => {},
  };
  const m = createAgyMapper(ctx, { now: () => 1000, fellBack: () => FELL_BACK.test(stderr) });
  const lines = readFileSync(new URL(`fixtures/antigravity-cli/${name}.jsonl`, import.meta.url), 'utf8')
    .trim()
    .split('\n');
  for (const l of lines) m.push(JSON.parse(l));
  return out.filter((s) => s.state === 'denied');
}

/** What the parent’s result adds for a child whose turn recorded these steps. @param {any[]} recorded */
function added(recorded) {
  const rt = { store: { pending: { items: () => [{ kind: 'agent', sessionId: 'se_c', turnId: 't1', activity: { steps: recorded } }] } } };
  return refusedLast(rt, { id: 'se_c' }, { topicId: 'th_c' });
}

test('the parent’s result names the refused last step and the refusal’s detail', () => {
  const text = added(steps('auto-unavailable', ''));
  assert.match(text, /^\n\nIts turn ended at a refused step: “Ran echo hi > out\.txt”\. Antigravity asks before this/);
  assert.match(text, /Run everything allows it\.$/);
});

test('a step that wasn’t refused, or one a later step followed, adds nothing', () => {
  assert.equal(added([{ label: 'Ran ls', state: 'done' }]), '');
  assert.equal(
    added([
      { label: 'Ran ls', state: 'denied', detail: 'no' },
      { label: 'Read a', state: 'done' },
    ]),
    '',
  );
});

test('a fall back from Auto says so, and points at the host’s problem', () => {
  const [step] = steps('auto-unavailable', STDERR);
  assert.match(step.detail, /Auto was asked for, but agy couldn’t use it on this computer and went on in its default mode/);
  assert.match(step.detail, /#2888/);
  assert.doesNotMatch(step.detail, /account doesn’t offer/);
});

test('a refusal with no known cause says the mode agy ran in, and guesses no cause', () => {
  const [step] = steps('auto-unavailable', '');
  assert.match(step.detail, /can’t tell which mode agy ran in/);
  assert.doesNotMatch(step.detail, /account doesn’t offer|sandbox|AppArmor/);
});

test('agy’s own line about falling back from Auto is what says so', () => {
  assert.ok(FELL_BACK.test(STDERR));
  assert.ok(!FELL_BACK.test('Print mode: using --mode auto\n'));
});

test('a refusal an earlier turn ended on isn’t how its last turn ended', () => {
  const item = (/** @type {string} */ turnId, /** @type {any[]} */ steps) => ({ kind: 'agent', sessionId: 'se_c', turnId, activity: { steps } });
  const rt = { store: { pending: { items: () => [item('t1', [{ label: 'Ran ls', state: 'denied' }]), item('t2', [])] } } };
  assert.equal(refusedLast(rt, { id: 'se_c' }, { topicId: 'th_c' }), '');
});

test('closing the agent sends its parent the refused step in its result', async () => {
  const { s, lead } = ledRoom();
  await s.settle();
  const author = s.se('author');
  const persona = s.store.pending.persona(author.personaId);
  s.store.emit('persona', { ...persona, child: { ...persona.child, topicId: s.t.id, replyTo: s.t.id } });
  const steps = [{ id: 's1', label: 'Ran echo hi > out.txt', state: 'denied', detail: 'Antigravity asks before this, so it was refused.' }];
  s.rt.threads.addItem(s.t.id, { kind: 'agent', sessionId: author.id, turnId: 'tr1', text: '', status: 'done', activity: { steps } });
  /** @type {any[]} */
  const sent = [];
  const send = s.rt.delivery.send.bind(s.rt.delivery);
  s.rt.delivery.send = (/** @type {any} */ e) => {
    sent.push(e);
    return send(e);
  };
  await closeChild(s.rt, author, s.store.pending.persona(author.personaId), 'done');
  const result = sent.find((e) => e.sessionId === lead.id && e.from === author.handle);
  assert.match(result?.text ?? '', /It said nothing\.\n\nIts turn ended at a refused step: “Ran echo hi > out\.txt”\. Antigravity asks before this/);
  await s.done();
});
