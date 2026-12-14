import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publicEvent, publicFrame, publicState } from '../server/public-state.mjs';
import { apply, EVENTS, emptyState, LAZY_STATE_KEYS, map, PRIVATE_STATE_KEYS, PUBLIC_EVENT_TYPES, PUBLIC_STATE_KEYS, RESERVED } from '../shared/state.mjs';
import { keepEvent } from '../tools/uat/room-events.mjs';

// The event types on main when the table was made, every one public. Adding, removing or hiding a type is a reviewed
// change to this list (designs/architecture/security-boundaries.md, “What reaches the browser”).
const TYPES = [
  'settings',
  'project',
  'persona',
  // A person and their profile (#558): on this computer, the one person’s own.
  'person',
  'boilerplate',
  'thread',
  'session',
  'session.patch',
  // One kept reply of a host turn (#2083).
  'session.reply',
  'app',
  'file',
  'schedule',
  'glossary',
  'item.add',
  'item.patch',
  'item.move',
  'item.text',
  'work.add',
  'work.patch',
  'remove',
  'notify',
  'host',
  'host.status',
  'host.forget',
  'quota',
  // A conversation’s assets (#516 S3): metadata only, never an asset’s contents.
  'asset',
  'asset.version',
  'asset.erase',
  'asset.released',
  // What an erased conversation held, and the files it released in the blob folder (#2230): private.
  'file.erase',
  'file.release',
  'file.released',
  // An old turn leaving the state (#305): its summary entry and its replies’ step counts, none of the moved detail.
  'turn.archive',
  // Each agent's inbox (designs/rooms-at-scale.md, “What an entry is”): ids, states and times, and only the own text of
  // an entry with no item, which reaches the page today as an item or an event.
  'entry.add',
  'entry.patch',
  'entry.put',
  // What an app published for its agent (#1478): private, since only read_app reads it.
  'app.publish',
  // A note an app sent its agent without a click, and the agent reading them (#1488): private, read only by read_app.
  'app.note',
  'app.notes.dropped',
  'app.notes.read',
  // An agent’s run clock (shared/run-clock.mjs, #1526): budgets and server times, which the person sees.
  'clock.started',
  'clock.paused',
  'clock.resumed',
  'clock.turn',
  'clock.restored',
  'clock.stopped',
  'clock.expired',
  'clock.ended',
];
/** The types the page may not see: each reaches it as a cursor (designs/architecture/security-boundaries.md). */
const PRIVATE_TYPES = ['app.publish', 'app.note', 'app.notes.dropped', 'app.notes.read', 'file.erase', 'file.release', 'file.released'];

test('the event table has exactly the known types, each with a handler and a public flag, public but for the private ones', () => {
  assert.deepEqual(Object.keys(EVENTS).sort(), [...TYPES].sort());
  for (const [type, entry] of Object.entries(EVENTS)) {
    assert.equal(typeof entry.apply, 'function', type);
    assert.equal(entry.public, !PRIVATE_TYPES.includes(type), type);
  }
});

test('the page’s event types are derived from the table: every public entry, and nothing else', () => {
  assert.deepEqual(
    PUBLIC_EVENT_TYPES,
    Object.keys(EVENTS).filter((t) => EVENTS[t].public),
  );
  assert.deepEqual([...PUBLIC_EVENT_TYPES].sort(), TYPES.filter((t) => !PRIVATE_TYPES.includes(t)).sort());
});

test('the stream’s own frame names are never event types', () => {
  assert.deepEqual([...RESERVED].sort(), ['cursor', 'epoch', 'header', 'live', 'resync', 'status']);
  for (const name of RESERVED) assert.equal(Object.hasOwn(EVENTS, name), false, name);
});

test('every key of the state is either public or private, never both and never neither', () => {
  // With the keys an event makes later (LAZY_STATE_KEYS): a run clock’s, which an empty state doesn’t carry (#1526).
  const keys = [...Object.keys(emptyState()), ...LAZY_STATE_KEYS];
  assert.deepEqual([...PUBLIC_STATE_KEYS, ...PRIVATE_STATE_KEYS].sort(), [...keys].sort());
  for (const k of PUBLIC_STATE_KEYS) assert.equal(PRIVATE_STATE_KEYS.includes(k), false, k);
  assert.equal(PUBLIC_STATE_KEYS.length, 25); // with people (#558), and hostStops (#1796)
  assert.deepEqual(LAZY_STATE_KEYS, ['clocks']);
  assert.deepEqual(PRIVATE_STATE_KEYS, ['published', 'appNotes', 'erased', 'fileReleases', 'incomplete']);
});

test('the public state keeps the public keys, as the store’s own values, and drops any other key', () => {
  const state = { ...emptyState(), clocks: map(), records: { r1: { parts: [{ text: 'private words' }] } } };
  const out = publicState(state);
  assert.deepEqual(Object.keys(out), PUBLIC_STATE_KEYS);
  // A state no clock has started in carries no clocks key, so it sends the page nothing for one (#1526).
  assert.equal(Object.hasOwn(publicState(emptyState()), 'clocks'), false);
  assert.equal(out.items, state.items, 'shallow: the same objects, no copy');
  assert.doesNotMatch(JSON.stringify(out), /private words|records/);
});

test('a public event goes to the page as it is; any other becomes a cursor with only its seq', () => {
  const ev = { seq: 4, type: 'item.add', data: { threadId: 't', item: { id: 'i' } } };
  assert.equal(publicEvent(ev), ev);
  assert.deepEqual(publicEvent({ seq: 5, type: 'no.such.type', data: { text: 'x' } }), { seq: 5, type: 'cursor', data: {} });
  const table = { ...EVENTS, secret: { apply: () => {}, public: false } };
  assert.deepEqual(publicEvent({ seq: 6, type: 'secret', data: { words: 'private' } }, table), { seq: 6, type: 'cursor', data: {} });
  assert.equal(publicFrame({ seq: 6, type: 'secret', data: { words: 'private' } }, table), 'id: 6\nevent: cursor\ndata: {}\n\n');
  assert.equal(publicFrame(ev), `id: 4\nevent: item.add\ndata: ${JSON.stringify(ev.data)}\n\n`);
});

test('the reducer refuses a type with no entry, including the names of Object’s own members', () => {
  for (const type of ['no.such.type', 'toString', '__proto__', 'cursor']) assert.throws(() => apply(emptyState(), type, {}), /Unknown store event/, type);
});

test('the table and its entries are frozen, so a type can’t change its flag at run time', () => {
  assert.equal(Object.isFrozen(EVENTS), true);
  for (const [type, entry] of Object.entries(EVENTS)) assert.equal(Object.isFrozen(entry), true, type);
});

test('the checks’ history keeps no event of a type the page may not see', () => {
  const ev = { threadId: 't', item: { id: 'i', text: 'x' } };
  assert.deepEqual(keepEvent(1, 'item.add', ev), { seq: 1, type: 'item.add', data: ev });
  const table = { ...EVENTS, 'item.add': { ...EVENTS['item.add'], public: false } };
  assert.equal(keepEvent(1, 'item.add', ev, new Map(), table), null);
  assert.equal(keepEvent(2, 'no.such.type', {}), null);
});
