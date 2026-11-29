// #2003: a card answered twice behind one held commit, as a double click or a second tab can, takes effect once. Each
// answer route reads the card the person sees from published state; the first answer’s write is still behind the commit
// when the second arrives, so each route also reads the card as written, held writes included, and refuses a repeat.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act } from '../server/blocks.mjs';
import { resolveDenial, resolvePermission } from '../server/permission-cards.mjs';
import { dismissPermission } from '../server/permission-expiry.mjs';
import { resolveToolAsk } from '../server/tool-ask.mjs';
import { resolveViewAsk } from '../server/view-app/consent.mjs';
import { attachViewApp } from '../server/view-app/view-of.mjs';
import { resolveHop } from '../server/wake-cards.mjs';
import * as arrange from './arrange.mjs';
import { heldStore, setup } from './stop-reply-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

/**
 * A room on a store whose next commit the test holds, and a card in it. `answer` runs twice while the commit is held;
 * the result is each answer’s outcome, the voice lines the room gained and the notes sent to the agent.
 * @param {(f: any) => any} card @param {(f: any, it: any) => any} answer
 */
async function twiceBehindHeld(card, answer) {
  const h = await heldStore();
  const f = await setup(async () => {}, h.store);
  const it = card(f);
  /** @type {any[]} */
  const notes = [];
  const send = f.rt.delivery.send.bind(f.rt.delivery);
  f.rt.delivery.send = (/** @type {any} */ d) => {
    notes.push(d);
    return send(d);
  };
  const voices = () => f.rt.store.pending.items(f.t.id).filter((/** @type {any} */ i) => i.kind === 'voice').length;
  await h.store.flush();
  const before = voices();
  h.hold();
  const commit = h.store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  const outcomes = [];
  for (let n = 0; n < 2; n++) {
    try {
      outcomes.push({ ok: await answer(f, it) });
    } catch (e) {
      outcomes.push({ status: /** @type {any} */ (e).status, code: /** @type {any} */ (e).code, message: /** @type {any} */ (e).message });
    }
  }
  const lines = voices() - before;
  h.release();
  await commit;
  await h.store.flush();
  await h.store.close();
  return { outcomes, lines, notes };
}

test('#2003 a refusal allowed once twice behind a held commit is allowed once: one room line, one note', async () => {
  const r = await twiceBehindHeld(
    (f) =>
      arrange.post(f.rt, f.t.id, {
        kind: 'denial',
        sessionId: f.se.id,
        handle: f.se.handle,
        turnId: 'turn_last',
        summary: 'run npm test',
        status: 'open',
        rules: { once: 'Bash(npm test)', always: 'Bash(npm test)', alwaysWords: 'npm test', why: null },
      }),
    (f, it) => resolveDenial(f.rt, f.t.id, it.id, 'once'),
  );
  assert.deepEqual(r.outcomes[0], { ok: { ok: true } });
  assert.equal(r.outcomes[1].status, 409, 'the second answer is refused');
  assert.match(r.outcomes[1].message, /already answered/);
  assert.equal(r.outcomes[1].code, 'answered');
  assert.equal(r.lines, 1, 'one “Allowed once” line');
  assert.equal(r.notes.length, 1, 'one note to the agent');
});

test('#2003 a permission request allowed twice behind a held commit is allowed once: one room line', async () => {
  const r = await twiceBehindHeld(
    (f) => {
      const it = arrange.post(f.rt, f.t.id, { kind: 'permission', sessionId: f.se.id, handle: f.se.handle, summary: 'run ls', status: 'open' });
      f.rt.permissionWaits.set(it.id, { threadId: f.t.id, sessionId: f.se.id, timer: null, resolve: () => {} });
      return it;
    },
    (f, it) => resolvePermission(f.rt, f.t.id, it.id, 'allow'),
  );
  assert.equal(r.outcomes[1].status, 409, 'the second answer is refused');
  assert.equal(r.outcomes[1].code, 'answered', 'a repeat, so the page shows no error');
  assert.equal(r.lines, 1, 'one “Allowed” line');
  assert.equal(r.notes.length, 0, 'the answer goes to the waiting tool call, not as a note');
});

test('#2003 a block answered twice behind a held commit is answered once: one room line, one answer delivered', async () => {
  const r = await twiceBehindHeld(
    (f) =>
      arrange.post(f.rt, f.t.id, {
        kind: 'block',
        sessionId: f.se.id,
        handle: f.se.handle,
        turnId: 'turn_last',
        valid: true,
        block: { id: 'pick-1', type: 'choice', version: 1, fallback: 'Pick', prompt: 'Pick', options: [{ id: 'a', label: 'A' }] },
      }),
    (f, it) => act(f.rt, f.t.id, it.id, 'choose', { selected: ['a'] }),
  );
  assert.equal(r.outcomes[1].status, 409, 'the second answer is refused');
  assert.match(r.outcomes[1].message, /already answered/);
  assert.equal(r.lines, 1, 'one “Chose” line');
  assert.equal(r.notes.length, 1, 'one answer delivered to the agent');
});

test('#2003 a permission card dismissed twice behind a held commit is dismissed once', async () => {
  const r = await twiceBehindHeld(
    (f) => arrange.post(f.rt, f.t.id, { kind: 'permission', sessionId: f.se.id, handle: f.se.handle, summary: 'run ls', status: 'allowed' }),
    (f, it) => dismissPermission(f.rt, f.t.id, it.id),
  );
  assert.deepEqual(r.outcomes[0], { ok: { ok: true } });
  assert.equal(r.outcomes[1].status, 409, 'the second Dismiss is refused');
  assert.match(r.outcomes[1].message, /already dismissed/);
  assert.equal(r.outcomes[1].code, 'answered');
  assert.deepEqual([r.lines, r.notes.length], [0, 0], 'a Dismiss adds no line and tells no one');
});

// The same class on the other cards the person answers (§9 of the sprint’s contract: a fix covers its siblings).
const siblings = [
  {
    name: 'a tool request turned off',
    once: { lines: 1, notes: 1 },
    card: (/** @type {any} */ f) =>
      arrange.post(f.rt, f.t.id, {
        kind: 'toolask',
        sessionId: f.se.id,
        personaId: f.se.personaId,
        handle: f.se.handle,
        label: 'Shell',
        tool: 'shell',
        turnId: 'turn_last',
        status: 'open',
      }),
    answer: (/** @type {any} */ f, /** @type {any} */ it) => resolveToolAsk(f.rt, f.t.id, it.id, 'off'),
  },
  {
    name: 'a wake request declined',
    once: { lines: 1, notes: 1 },
    card: (/** @type {any} */ f) =>
      arrange.post(f.rt, f.t.id, { kind: 'hop', join: true, fromSessionId: f.se.id, from: f.se.handle, to: 'beta', status: 'open', text: 'please' }),
    answer: (/** @type {any} */ f, /** @type {any} */ it) => resolveHop(f.rt, f.t.id, it.id, false),
  },
  {
    name: 'a proposal dismissed',
    once: { lines: 1, notes: 0 },
    card: (/** @type {any} */ f) => arrange.post(f.rt, f.t.id, { kind: 'proposal', handle: f.se.handle, proposal: { handle: 'delta' }, status: 'open' }),
    answer: (/** @type {any} */ f, /** @type {any} */ it) => f.rt.resolveProposal(f.t.id, it.id, 'dismiss'),
  },
  {
    name: 'a download card declined',
    once: { lines: 0, notes: 1 },
    card: (/** @type {any} */ f) => {
      // A view_app whose browser never installs: Decline needs only its folder, to keep the answer.
      attachViewApp(f.rt, /** @type {any} */ ({ dir: tempDir('pb-card-held-view-'), browser: { install: async () => ({ ok: false }) } }));
      return arrange.post(f.rt, f.t.id, { kind: 'viewask', sessionId: f.se.id, handle: f.se.handle, turnId: 'turn_last', status: 'open' });
    },
    answer: (/** @type {any} */ f, /** @type {any} */ it) => resolveViewAsk(f.rt, f.t.id, it.id, 'decline'),
  },
];

for (const { name, once, card, answer } of siblings)
  test(`#2003 ${name} twice behind a held commit takes effect once, and the second is refused`, async () => {
    const r = await twiceBehindHeld(card, answer);
    assert.equal(r.outcomes[0].ok !== undefined, true, `the first answer goes through: ${JSON.stringify(r.outcomes[0])}`);
    assert.equal(r.outcomes[1].status, 409, 'the second answer is refused');
    assert.equal(r.outcomes[1].code, 'answered', 'as an answer already given, which the page shows no alarm for');
    assert.deepEqual({ lines: r.lines, notes: r.notes.length }, once, 'the answer’s room lines and notes, once');
  });

/** The answer’s error when `close` writes behind a held commit just before it. */
async function answerAfterHeld(
  /** @type {(f: any) => any} */ card,
  /** @type {(f: any, it: any) => void} */ close,
  /** @type {(f: any, it: any) => any} */ answer,
) {
  const h = await heldStore();
  const f = await setup(async () => {}, h.store);
  const it = card(f);
  await h.store.flush();
  h.hold();
  const commit = h.store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  close(f, it);
  let error = null;
  try {
    await answer(f, it);
  } catch (e) {
    error = e;
  }
  h.release();
  await commit;
  await h.store.flush();
  await h.store.close();
  return /** @type {any} */ (error);
}

test('#2003 a block its agent withdrew behind a held commit says it was withdrawn, not answered', async () => {
  const e = await answerAfterHeld(
    (f) =>
      arrange.post(f.rt, f.t.id, {
        kind: 'block',
        sessionId: f.se.id,
        handle: f.se.handle,
        turnId: 'turn_last',
        valid: true,
        block: { id: 'pick-2', type: 'choice', version: 1, fallback: 'Pick', prompt: 'Pick', options: [{ id: 'a', label: 'A' }] },
      }),
    (f, it) => f.rt.threads.patchItem(f.t.id, it.id, { answered: true, closed: { by: 'agent', handle: f.se.handle, why: 'stale' } }),
    (f, it) => act(f.rt, f.t.id, it.id, 'choose', { selected: ['a'] }),
  );
  assert.equal(e?.status, 409);
  assert.match(e.message, /withdrew this/);
});

test('#2003 a wake request closed behind a held commit says why it closed, not that it was answered', async () => {
  const e = await answerAfterHeld(
    (f) => arrange.post(f.rt, f.t.id, { kind: 'hop', join: true, fromSessionId: f.se.id, from: f.se.handle, to: 'beta', status: 'open', text: 'please' }),
    (f, it) => f.rt.threads.patchItem(f.t.id, it.id, { status: 'closed', closedWhy: 'the agent was removed' }),
    (f, it) => resolveHop(f.rt, f.t.id, it.id, true),
  );
  assert.equal(e?.status, 409);
  assert.match(e.message, /closed: the agent was removed/);
});

test('#2003 a block answered at the revision before an update held behind a commit is refused as stale', async () => {
  const e = await answerAfterHeld(
    (f) =>
      arrange.post(f.rt, f.t.id, {
        kind: 'block',
        sessionId: f.se.id,
        handle: f.se.handle,
        turnId: 'turn_last',
        valid: true,
        revision: 1,
        block: { id: 'pick-3', type: 'choice', version: 1, fallback: 'Pick', prompt: 'Pick', options: [{ id: 'a', label: 'A' }] },
      }),
    (f, it) =>
      f.rt.threads.patchItem(f.t.id, it.id, {
        revision: 2,
        block: { id: 'pick-3', type: 'choice', version: 1, fallback: 'Pick again', prompt: 'Pick again', options: [{ id: 'a', label: 'A' }] },
      }),
    (f, it) => act(f.rt, f.t.id, it.id, 'choose', { selected: ['a'] }, 1),
  );
  assert.equal(e?.status, 409);
  assert.equal(e.code, 'stale');
  assert.match(e.message, /you answered revision 1, and it’s now revision 2/);
});

test('#2003 Decline then Download on a download card, behind a held commit, keeps the first answer and starts no install', async () => {
  let installs = 0;
  const r = await twiceBehindHeld(
    (f) => {
      attachViewApp(
        f.rt,
        /** @type {any} */ ({
          dir: tempDir('pb-card-held-view2-'),
          browser: {
            install: async () => {
              installs++;
              return { ok: false };
            },
          },
        }),
      );
      return arrange.post(f.rt, f.t.id, { kind: 'viewask', sessionId: f.se.id, handle: f.se.handle, turnId: 'turn_last', status: 'open' });
    },
    (() => {
      let n = 0;
      return (f, it) => resolveViewAsk(f.rt, f.t.id, it.id, n++ === 0 ? 'decline' : 'download');
    })(),
  );
  assert.ok(r.outcomes[0].ok, 'Decline goes through');
  assert.equal(r.outcomes[1].status, 409, 'Download after it is refused');
  assert.equal(installs, 0, 'no install started');
});
