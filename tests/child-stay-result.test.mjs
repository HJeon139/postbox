// A staying temporary agent’s result (#2594, server/child-stay.mjs): it says it stays, and where its work goes on: a
// folder its starter can read, or one on another computer, which its starter can’t.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leavesText, stays } from '../server/child-stay.mjs';

/**
 * The result a staying agent sends as it first settles, with `back` set for one moved to another computer.
 * @param {unknown} back @param {boolean} [temporaryStarter]  its starter is a temporary agent too
 */
function resultOf(back, temporaryStarter = false) {
  /** @type {any[]} */
  const sent = [];
  const place = { folder: '/work/children/snowy-pond', branch: 'postbox/snowy-pond' };
  const persona = { id: 'pe_1', child: { by: 'se_parent', stay: true, place, ...(back ? { back } : {}) } };
  const se = { id: 'se_1', handle: 'snowy-pond', personaId: persona.id, threadId: 'th_1' };
  const starter = { id: 'pe_starter', ...(temporaryStarter ? { child: { by: 'se_lead' } } : {}) };
  const sessions = { [se.id]: se, se_parent: { id: 'se_parent', personaId: starter.id } };
  const personas = { [persona.id]: persona, [starter.id]: starter };
  const rt = {
    store: {
      pending: {
        session: (/** @type {string} */ id) => sessions[id],
        persona: (/** @type {string} */ id) => personas[id],
        item: () => null,
      },
    },
    personas: { markChild: (/** @type {string} */ _id, /** @type {any} */ patch) => Object.assign(persona.child, patch) },
    delivery: { send: (/** @type {any} */ e) => sent.push(e) },
    threads: { conversationToWrite: () => 'th_1', patchItem: () => {} },
  };
  stays(rt, se, persona, false, () => ({ said: 'The design holds.' }));
  return sent[0];
}

test('its result says it stays, and its starter can read its folder until it leaves', () => {
  const e = resultOf(null);
  assert.equal(e.source, 'result');
  assert.equal(e.sessionId, 'se_parent');
  assert.match(e.text, /^snowy-pond finished the task you gave it, and stays in the room/);
  assert.match(e.text, /The design holds\./);
  assert.ok(
    e.text.includes('It works on in its own folder, /work/children/snowy-pond. What it changes there comes to you on the branch postbox/snowy-pond'),
    e.text,
  );
  assert.match(e.text, /Until then you can read it there\.$/);
});

test('on another computer, its result says its folder is there, and not that its starter can read it', () => {
  const { text } = resultOf({ hostId: null });
  assert.ok(text.includes('It works on in its own folder, /work/children/snowy-pond, on the computer it works on.'), text);
  assert.doesNotMatch(text, /you can read it there/);
});

test('its result says to keep it only with a planned use, and, to a temporary starter, that it leaves with it', () => {
  const room = resultOf(null).text;
  assert.match(room, /Keep it only while you have a planned further use for it: with none, end it with stop_agent\./);
  assert.match(room, /It leaves by itself after a day with no turn\./);
  assert.match(resultOf(null, true).text, /It leaves by itself when you leave, or after a day with no turn\./);
});

// The owner, 25 December 2026: one that stays may keep the harness, model and effort it was started with, “but it can also
// choose to switch if needed”. No tool of an agent’s changes a running agent’s model, so its starter switches by starting another.
test('#2742 its start and its result tell its starter how to switch a staying agent’s model: end it and start one that fits', () => {
  const SWITCH = /If a later task needs another harness, model or effort than it runs with, end it with stop_agent and start one that fits\./;
  assert.match(resultOf(null).text, SWITCH);
  assert.match(leavesText(true), SWITCH);
  assert.doesNotMatch(leavesText(false), SWITCH, 'not for one that leaves after its result');
});
