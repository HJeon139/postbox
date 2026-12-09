// #2113: a turn’s end read every item of its thread’s lineage, and every app, to find the terms the person introduced
// and the words they wrote (introducedTerms, personSaid in server/checks.mjs), whatever the reply said. Those only
// matter for a coined term the reply uses, so a reply with none reads only its own thread.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkTurn } from '../server/turn-checks.mjs';

/** Checks over a room (th_room) and a topic thread in it (th_topic), counting which threads’ items and apps are read. */
function fakeChecks() {
  const reads = /** @type {string[]} */ ([]);
  const items = {
    th_room: [
      { kind: 'user', id: 'it_1', text: 'I think Step 2 should show a highlight, and the distractor setting is off.' },
      { kind: 'block', id: 'it_2', valid: true, block: { type: 'progress', title: 'Plan', steps: [{ id: 's', label: 'Run Q:7', state: 'done' }] } },
    ],
    th_topic: [{ kind: 'user', id: 'it_3', text: 'Go on.' }],
  };
  const checks = {
    store: {
      pending: {
        thread: () => null,
        items: (/** @type {'th_room' | 'th_topic'} */ id) => {
          reads.push(id);
          return items[id];
        },
        apps: () => {
          reads.push('apps');
          return {};
        },
        // The turn’s own items, through the turn index (#2113): not a walk of the room, so not counted.
        turnItems: (/** @type {'th_room' | 'th_topic'} */ id, /** @type {string} */ turnId) =>
          items[id].filter((/** @type {{ turnId?: string }} */ it) => it.turnId === turnId),
        session: () => null,
      },
    },
    threads: { lineage: () => ['th_room', 'th_topic'], glossaryFor: () => ({}) },
  };
  return { checks, reads };
}

const turn = (/** @type {string} */ said) => ({ id: 'tu_1', threadId: 'th_topic', said });
const se = { id: 'se_1' };

test('#2113 a reply with no coined term reads only its own thread, not the lineage or the apps', () => {
  const { checks, reads } = fakeChecks();
  checkTurn(/** @type {any} */ (checks), turn('Done: the tests pass and the page draws again.'), se);
  assert.deepEqual(reads, ['th_topic']);
});

test('#2113 a reply with a coined term still finds what the person introduced across the lineage', () => {
  const { checks, reads } = fakeChecks();
  const problems = checkTurn(/** @type {any} */ (checks), turn('Step 2 is done, Q:7 too, and R:31 is next.'), se);
  const terms = problems.filter((p) => p.code === 'undefined-term').map((p) => p.scope.term);
  assert.deepEqual(terms, ['R:31'], 'Step 2 the person said and Q:7 a block shows need no definition; R:31 does');
  assert.ok(reads.includes('th_room') && reads.includes('apps'), 'the lineage and the apps were read for it');
});
