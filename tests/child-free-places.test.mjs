// What each turn tells an agent of the places free for temporary agents on each computer (server/child-queue.mjs,
// freePlaces; designs/architecture/child-sessions.md, “A cap on children at once”). An agent started 8 helpers where 4 run
// at once, and the rest waited, since nothing in its turn said how many places were free (#2650).

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { turnFacts } from '../server/adapters/guide.mjs';
import { startBatch } from '../server/child-batch.mjs';
import { freeElsewhere, freePlaces, placesText } from '../server/child-queue.mjs';
import { startedAnswer } from '../server/child-started.mjs';
import { Placement } from '../server/remote/placement.mjs';

/**
 * A runtime with `busy` children at work here, `queued` waiting here, and one host, dev-box, that runs Claude Code only.
 * @param {{ busy?: number, queued?: number, cap?: number }} o
 */
function rt({ busy = 0, queued = 0, cap } = {}) {
  /** @type {Record<string, any>} */
  const sessions = {};
  /** @type {Record<string, any>} */
  const personas = {};
  const add = (/** @type {string} */ id, /** @type {any} */ child) => {
    sessions[id] = { id, personaId: `p-${id}` };
    personas[`p-${id}`] = { id: `p-${id}`, remote: null, child };
  };
  for (let i = 0; i < busy; i++) add(`busy${i}`, { queued: null, firstTurnDone: false });
  for (let i = 0; i < queued; i++) add(`queued${i}`, { queued: { at: i } });
  return {
    s: { settings: cap === undefined ? {} : { helpersAtOnce: cap }, hosts: { h1: { id: 'h1', name: 'dev-box.example' } } },
    store: { pending: { sessions: () => sessions, persona: (/** @type {string} */ id) => personas[id] } },
    running: { busy: (/** @type {string} */ id) => id.startsWith('busy') },
    delivery: { leaving: new Set(), waiting: () => [] },
    adapters: { runsHere: (/** @type {string} */ b) => b === 'claude-code' || b === 'codex' },
    placement: { placement: (/** @type {any} */ _remote, /** @type {string} */ b) => (b === 'claude-code' ? {} : null) },
  };
}

const parent = { handle: 'lead', backend: 'claude-code', remote: null, tools: ['shell'] };
const machine = () => 'mac.local';

test('#2650 an agent with 4 places here and 1 in use reads “this computer 3”', () => {
  const places = freePlaces(rt({ busy: 1 }), parent, machine);
  assert.deepEqual(places, [
    { computer: '', name: 'this computer', free: 3, harnesses: ['Claude Code', 'Codex'] },
    { computer: 'h1', name: 'dev-box', free: 4, harnesses: ['Claude Code'] },
  ]);
  assert.equal(
    placesText(places),
    'Places free for temporary agents now, by computer (one started past them waits): this computer 3; dev-box 4 (Claude Code).',
    'this computer’s harnesses go unnamed, as the headroom lines name them',
  );
});

test('#2650 with one computer the line is the free count alone, which sizes how many to start', () => {
  const r = rt({ busy: 1 });
  r.s.hosts = {};
  assert.equal(placesText(freePlaces(r, parent, machine)), 'Places free for temporary agents now: 3; one started past them waits.');
});

test('#2650 the free places close “Work over a minute”, after the headroom', () => {
  const places = placesText(freePlaces(rt({ busy: 1 }), parent, machine));
  const facts = turnFacts({ persona: parent, handles: ['lead'], headroom: '- Claude Code: no usage reading', places, setup: false });
  const section = facts.slice(facts.indexOf('## Work over a minute')).split('\n## ')[0].trimEnd();
  assert.ok(section.endsWith(`- Claude Code: no usage reading\n\n${places}`), section);
});

test('#2650 one waiting takes a place as one at work does, and a full computer reads 0', () => {
  assert.equal(freePlaces(rt({ busy: 3, queued: 2 }), parent, machine)[0].free, 0);
  assert.equal(freePlaces(rt({ busy: 1, cap: 2 }), parent, machine)[0].free, 1, 'the number this computer sets');
});

test('#2650 an agent on a host reads its host as this computer, and Postbox’s own by its name', () => {
  const places = freePlaces(rt(), { ...parent, remote: { hostId: 'h1' } }, machine);
  assert.deepEqual(
    places.map((p) => p.name),
    ['mac', 'this computer'],
  );
});

test('#2650 a computer where no harness runs is left out', () => {
  const r = rt();
  r.placement.placement = () => null;
  assert.deepEqual(
    freePlaces(r, parent, machine).map((p) => p.name),
    ['this computer'],
  );
});

test('#2650 each turn’s facts carry the free places, for an agent that can start a temporary one only', () => {
  const places = placesText(freePlaces(rt({ busy: 1 }), parent, machine));
  assert.match(turnFacts({ persona: parent, handles: ['lead'], places }), /this computer 3; dev-box 4/);
  for (const persona of [
    { ...parent, child: { parent: 'p-x' } },
    { ...parent, backend: 'mock' },
  ])
    assert.doesNotMatch(turnFacts({ persona, handles: ['lead'], places }), /this computer 3/, persona.backend);
  assert.doesNotMatch(turnFacts({ persona: parent, handles: ['lead'] }), /this computer/, 'and say nothing when none are given');
});

test('#2650 a start that waits names the computers with a place free now', () => {
  const r = rt({ busy: 4 });
  const child = { remote: null, child: {} };
  assert.equal(
    freeElsewhere(r, parent, child),
    ' Free now elsewhere: dev-box 4 (Claude Code). One started with `computer` naming one starts at once, and stop_agent ends one that waits.',
  );
  r.placement.placement = () => null;
  assert.equal(freeElsewhere(r, parent, child), '', 'and nothing when no other computer has one');
});

test('#2650 a start waiting on a host says to leave `computer` out for its starter’s own computer', () => {
  const r = rt({ busy: 0 });
  const child = { remote: { hostId: 'h1' }, child: {} };
  assert.equal(
    freeElsewhere(r, parent, child),
    ' Free now elsewhere: this computer 4. One started on this computer with `computer` left out starts at once, and stop_agent ends one that waits.',
    '“this computer” isn’t a name `computer` takes',
  );
});

/** The real Placement, with one host whose link is in `state` and whose program found Claude Code. @param {string} state */
function onRealPlacement(state) {
  const r = rt();
  const adapters = { names: () => ['claude-code'], get: () => ({ capabilities: { remote: true } }) };
  const welcome = { harnesses: [{ name: 'claude-code', path: '/usr/bin/claude' }] };
  r.placement = /** @type {any} */ (
    new Placement({ store: { state: r.s }, midTurn: () => false, adapters: /** @type {any} */ (adapters), hosts: { status: () => ({ state, welcome }) } })
  );
  return freePlaces(r, parent, machine).map((p) => p.name);
}

test('#2650 a host only the person can repair is left out, and one that’s reconnecting stays', () => {
  assert.deepEqual(onRealPlacement('failed'), ['this computer']);
  assert.deepEqual(onRealPlacement('not-installed'), ['this computer']);
  assert.deepEqual(onRealPlacement('reconnecting'), ['this computer', 'dev-box'], 'a start there waits for it');
  assert.deepEqual(onRealPlacement('connected'), ['this computer', 'dev-box']);
});

test('#2650 a host’s free places count against its own number', () => {
  const r = rt();
  r.s.hosts.h1.settings = { helpersAtOnce: 2 };
  assert.equal(freePlaces(r, parent, machine)[1].free, 2);
});

test('#2650 the answer to a start that waits says where a place is free', () => {
  const said = startedAnswer(
    /** @type {any} */ ({ s: { sessions: {} }, persona: () => null, store: { pending: { sessions: () => ({}) } }, delivery: { leaving: new Set() } }),
    {
      name: 'kid',
      backend: 'claude-code',
      place: null,
      here: true,
      se: { id: 's' },
      child: { id: 'c' },
      ahead: 0,
      atOnce: 4,
      elsewhere: ' Free now elsewhere: x.',
    },
  );
  assert.match(said.message, /the most at once\. Free now elsewhere: x\.$/);
});

test('#2650 the answer to a batch that waits says where a place is free', async () => {
  const member = (/** @type {string} */ name, /** @type {boolean} */ waits) => ({
    ok: true,
    name,
    on: '',
    place: null,
    here: true,
    waits,
    atOnce: 4,
    elsewhere: waits ? ' Free now elsewhere: x.' : '',
  });
  let n = 0;
  const said = await startBatch(/** @type {any} */ ({}), 's', { threadId: 't' }, { tasks: ['a', 'b'] }, async () => member(`kid${n}`, n++ > 0));
  assert.match(said.message, /each starts once one frees\. Free now elsewhere: x\./);
});

test('#2650 every adapter that builds a turn’s facts passes the free places on', () => {
  const dir = new URL('../server/adapters/', import.meta.url);
  const calls = readdirSync(dir)
    .filter((f) => f.endsWith('.mjs'))
    .flatMap((f) => [...readFileSync(new URL(f, dir), 'utf8').matchAll(/turnGuide\(message, \{[\s\S]*?\}\)/g)].map((m) => ({ f, call: m[0] })));
  assert.ok(calls.length >= 6, `found ${calls.length}`);
  for (const { f, call } of calls) assert.match(call, /\.\.\.ctx\b|places: ctx\.places/, f);
});
