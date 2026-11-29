// #2003, from the pre-review of #2051's rework: a repeat answer usually arrives after the first answer's write is
// published, with no commit held. Each answer route refuses it as answered already (code `answered`), which the page
// shows no error for, as the held case does (tests/card-answer-held.test.mjs). A card that's gone, or of another
// kind, is still a plain refusal.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act } from '../server/blocks.mjs';
import { resolveDenial, resolvePermission } from '../server/permission-cards.mjs';
import { resolveToolAsk } from '../server/tool-ask.mjs';
import { retry } from '../server/turn-run.mjs';
import { resolveViewAsk } from '../server/view-app/consent.mjs';
import { attachViewApp } from '../server/view-app/view-of.mjs';
import { resolveHop } from '../server/wake-cards.mjs';
import * as arrange from './arrange.mjs';
import { setup } from './stop-reply-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

/** Each card as the first answer leaves it, published, and the second answer to it. */
const answered = [
  {
    name: 'a refusal allowed once',
    card: (/** @type {any} */ f) =>
      arrange.post(f.rt, f.t.id, { kind: 'denial', sessionId: f.se.id, handle: f.se.handle, summary: 'run npm test', status: 'allowed-once' }),
    answer: (/** @type {any} */ f, /** @type {any} */ it) => resolveDenial(f.rt, f.t.id, it.id, 'once'),
  },
  {
    name: 'a permission request allowed',
    card: (/** @type {any} */ f) =>
      arrange.post(f.rt, f.t.id, { kind: 'permission', sessionId: f.se.id, handle: f.se.handle, summary: 'run ls', status: 'allowed' }),
    answer: (/** @type {any} */ f, /** @type {any} */ it) => resolvePermission(f.rt, f.t.id, it.id, 'allow'),
  },
  {
    name: 'a tool request turned off',
    card: (/** @type {any} */ f) =>
      arrange.post(f.rt, f.t.id, { kind: 'toolask', sessionId: f.se.id, personaId: f.se.personaId, handle: f.se.handle, tool: 'shell', status: 'off' }),
    answer: (/** @type {any} */ f, /** @type {any} */ it) => resolveToolAsk(f.rt, f.t.id, it.id, 'off'),
  },
  {
    name: 'a wake request declined',
    card: (/** @type {any} */ f) =>
      arrange.post(f.rt, f.t.id, { kind: 'hop', join: true, fromSessionId: f.se.id, from: f.se.handle, to: 'beta', status: 'declined', text: 'please' }),
    answer: (/** @type {any} */ f, /** @type {any} */ it) => resolveHop(f.rt, f.t.id, it.id, false),
  },
  {
    name: 'a proposal dismissed',
    card: (/** @type {any} */ f) => arrange.post(f.rt, f.t.id, { kind: 'proposal', handle: f.se.handle, proposal: { handle: 'delta' }, status: 'dismissed' }),
    answer: (/** @type {any} */ f, /** @type {any} */ it) => f.rt.resolveProposal(f.t.id, it.id, 'dismiss'),
  },
  {
    name: 'a download card declined',
    card: (/** @type {any} */ f) => {
      attachViewApp(f.rt, /** @type {any} */ ({ dir: tempDir('pb-card-repeat-view-'), browser: { install: async () => ({ ok: false }) } }));
      return arrange.post(f.rt, f.t.id, { kind: 'viewask', sessionId: f.se.id, handle: f.se.handle, status: 'declined' });
    },
    answer: (/** @type {any} */ f, /** @type {any} */ it) => resolveViewAsk(f.rt, f.t.id, it.id, 'decline'),
  },
  {
    name: 'a block chosen',
    card: (/** @type {any} */ f) =>
      arrange.post(f.rt, f.t.id, {
        ...{ kind: 'block', sessionId: f.se.id, handle: f.se.handle, valid: true, answered: true },
        block: { id: 'pick-r', type: 'choice', version: 1, fallback: 'Pick', prompt: 'Pick', options: [{ id: 'a', label: 'A' }] },
      }),
    answer: (/** @type {any} */ f, /** @type {any} */ it) => act(f.rt, f.t.id, it.id, 'choose', { selected: ['a'] }),
  },
  {
    name: 'a failed reply retried',
    card: (/** @type {any} */ f) => arrange.post(f.rt, f.t.id, { kind: 'message', sessionId: f.se.id, handle: f.se.handle, text: 'Oops', status: 'retried' }),
    answer: (/** @type {any} */ f, /** @type {any} */ it) => retry(f.rt, f.t.id, it.id),
  },
];

/** The error answering `card` throws, or null. */
async function refusalOf(/** @type {(f: any) => any} */ card, /** @type {(f: any, it: any) => any} */ answer) {
  const f = await setup(async () => {});
  const it = card(f);
  try {
    await answer(f, it);
    return null;
  } catch (e) {
    return /** @type {any} */ (e);
  }
}

for (const { name, card, answer } of answered)
  test(`#2003 ${name}, answered again once that's published, is refused as a repeat the page shows no error for`, async () => {
    const e = await refusalOf(card, answer);
    assert.equal(e?.status, 409, `refused: ${e?.message}`);
    assert.equal(e.code, 'answered');
  });

test('#2003 an answer to a card of another kind is still a plain refusal, not a repeat', async () => {
  const e = await refusalOf(
    (f) => arrange.post(f.rt, f.t.id, { kind: 'message', sessionId: f.se.id, handle: f.se.handle, text: 'Hi' }),
    (f, it) => resolveDenial(f.rt, f.t.id, it.id, 'once'),
  );
  assert.equal(e?.status, 409);
  assert.equal(e.code, undefined);
});
