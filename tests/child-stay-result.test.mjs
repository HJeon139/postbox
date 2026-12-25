// A staying temporary agent’s result (#2594, server/child-stay.mjs): it says it stays, and where its work goes on: a
// folder its starter can read, or one on another computer, which its starter can’t.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stays } from '../server/child-stay.mjs';

/** The result a staying agent sends as it first settles, with `back` set for one moved to another computer. @param {unknown} back */
function resultOf(back) {
  /** @type {any[]} */
  const sent = [];
  const place = { folder: '/work/children/snowy-pond', branch: 'postbox/snowy-pond' };
  const persona = { id: 'pe_1', child: { by: 'se_parent', stay: true, place, ...(back ? { back } : {}) } };
  const se = { id: 'se_1', handle: 'snowy-pond', personaId: persona.id, threadId: 'th_1' };
  const rt = {
    store: { pending: { session: () => se, persona: () => persona, item: () => null } },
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
