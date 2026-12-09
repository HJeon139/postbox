// The reducer's contract (#609, designs/508/609-reducer-throw.md): a handler that throws leaves the state as it was, so
// an event the store holds as rejected changed nothing, on the server, on its replay and on the page. The inputs are
// derived, not listed: one valid payload per type, then that payload with each key left out at every depth, and
// `undefined`, `null` and `{}`. Each valid payload is the shape the reducer's own case reads, as the existing specs
// emit it (tests/state.test.mjs and the specs of each producer).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { snapshotLines } from '../server/store-snapshot-lines.mjs';
import { SnapshotView } from '../server/store-snapshot-view.mjs';
import { apply, EVENTS, emptyState, map } from '../shared/state.mjs';
import { observeWrites, setField } from '../shared/state-writes.mjs';

const sha = (/** @type {string} */ c) => c.repeat(64);
const version = (/** @type {number} */ v, /** @type {string} */ c) => ({
  v,
  sha256: sha(c),
  size: 1,
  type: 'text/plain',
  isText: true,
  author: 'dev',
  at: v,
  base: v - 1 || null,
});

/**
 * A state holding what the valid payloads below name: a thread `t` with an item, a work entry, a session, and an asset
 * `as` in its room with version 1, made through the reducer so the room’s index is as the store keeps it.
 */
function base() {
  const s = emptyState();
  s.threads.t = { id: 't', members: [] };
  s.items.t = [{ id: 'i', kind: 'agent', text: 'a', activity: { steps: [{ id: 'st', state: 'running' }] } }];
  s.work.t = [{ id: 'w', kind: 'turn', status: 'running' }];
  s.sessions.se = { id: 'se', threadId: 't', handle: 'dev' };
  s.inbox.se = [{ id: 'en', state: 'waiting' }];
  s.glossary.t = map({ k: { key: 'k', term: 'K', definition: 'a k' } });
  s.hosts.h = { id: 'h', name: 'host' };
  apply(s, 'asset', { id: 'as', room: 't', name: 'a.md', created: 1 });
  apply(s, 'asset.version', { id: 'as', version: version(1, 'a'), prunes: [], released: [] });
  return s;
}

/** One valid payload for every event type the reducer applies on `main`. */
export const VALID = {
  settings: { theme: 'dark' },
  project: { id: 'p', name: 'P' },
  persona: { id: 'pe', handle: 'pe' },
  person: { id: 'pn', identity: { provider: 'unix', issuer: 'unix:fixture', subject: 'robin' }, username: 'robin', name: 'Robin Example', profile: {} },
  boilerplate: { id: 'b', text: 'B' },
  thread: { id: 't2', members: [] },
  session: { id: 'se2', threadId: 't', handle: 'two' },
  'session.patch': { id: 'se', patch: { handle: 'dev2' }, unset: ['threadId'] },
  'session.reply': { id: 'se', reply: { turn: 'ht', id: 'call', ok: true, text: 'Done.' } },
  app: { id: 'a', title: 'A', versions: [] },
  'app.publish': { id: 'a', data: { n: 1 }, at: 1 },
  'app.note': { id: 'a', note: { action: 'x', values: {}, at: 1 } },
  'app.notes.dropped': { id: 'a' },
  'app.notes.read': { id: 'a', count: 1, dropped: 0 },
  file: { id: 'f', name: 'f.txt' },
  schedule: { id: 'sc', at: 1 },
  glossary: { threadId: 't', entry: { key: 'k2', term: 'K2', definition: 'a k2' } },
  'item.add': { threadId: 't', item: { id: 'i2', kind: 'user', text: 'b' } },
  'item.patch': { threadId: 't', id: 'i', patch: { text: 'c' }, activityStep: { id: 'st', state: 'done' } },
  'item.move': { threadId: 't', id: 'i', stub: { id: 'm', kind: 'moved', itemId: 'i' }, patch: { at: 2 } },
  'item.text': { threadId: 't', id: 'i', text: 'd' },
  'work.add': { convId: 't', entry: { id: 'w2', kind: 'command' } },
  'work.patch': { convId: 't', id: 'w', patch: { status: 'done' } },
  'entry.add': { sessionId: 'se', entry: { id: 'en2', state: 'waiting' } },
  'entry.patch': { sessionId: 'se', id: 'en', patch: { state: 'taken' } },
  'entry.put': { sessionId: 'se', id: 'en', entry: { id: 'en', state: 'waiting' } },
  remove: { kind: 'thread', id: 't' },
  notify: { text: 'hi' },
  host: { id: 'h2', name: 'host two' },
  'host.status': { id: 'h', status: { state: 'connected' } },
  'host.forget': { id: 'h', add: ['pe_1'], drop: ['pe_2'], stop: { turn: 'host-turn-1', personaId: 'pe_1', unconfirmed: false, at: 1 } },
  quota: { id: 'claude-code', backend: 'claude-code', host: null, status: 'ok', windows: [], seenAt: 1 },
  'turn.archive': {
    convId: 't',
    turnId: 'tu',
    sha256: 'a'.repeat(64),
    summary: { id: 'wa_tu', kind: 'turn-archive', turnId: 'tu', at: 1, sha256: 'a'.repeat(64), entryIds: ['w'] },
    items: [{ threadId: 't', id: 'i' }],
  },
  asset: { id: 'as', room: 't', name: 'b.md', created: 1 },
  'asset.version': { id: 'as', version: version(2, 'b'), prunes: [1], released: [sha('a')] },
  'asset.erase': { room: 't', at: 3 },
  'asset.released': { hashes: [sha('a')] },
  'clock.started': { sessionId: 'se', threadId: 't', budgetMs: 60_000, at: 1 },
  'clock.paused': { sessionId: 'se', at: 2 },
  'clock.resumed': { sessionId: 'se', at: 3 },
  'clock.turn': { sessionId: 'se', turnId: 'tu', elapsedMs: 1, budgetMs: 60_000, state: 'running', at: 2 },
  'clock.restored': { sessionId: 'se', elapsedMs: 90_000, budgetMs: 600_000, at: 5 },
  'clock.stopped': { sessionId: 'se', turn: 'host-turn-1', at: 6 },
  'clock.expired': { sessionId: 'se', elapsedMs: 60_000, budgetMs: 60_000, at: 4 },
  'clock.ended': { sessionId: 'se', elapsedMs: 12_000, budgetMs: 60_000, at: 4 },
};

/** Every key path of a payload, as arrays. */
const paths = (v, at = []) => (v && typeof v === 'object' ? Object.keys(v).flatMap((k) => [[...at, k], ...paths(v[k], [...at, k])]) : []);
/** The payload with the key at `path` left out. */
function without(v, path) {
  const out = structuredClone(v);
  let o = out;
  for (const p of path.slice(0, -1)) o = o[p];
  if (Array.isArray(o)) o.splice(Number(path.at(-1)), 1);
  else delete o[path.at(-1)];
  return out;
}

test('VALID has a payload for every EVENTS type, so a new type fails here until it has one (#702)', () => {
  assert.deepEqual(Object.keys(VALID).sort(), Object.keys(EVENTS).sort());
});

test('every event type has a valid payload here, which applies without a throw', () => {
  for (const [type, d] of Object.entries(VALID)) assert.doesNotThrow(() => apply(base(), type, structuredClone(d)), type);
});

test('each reducer event leaves a snapshot in progress at its original sequence', () => {
  for (const [type, data] of Object.entries(VALID)) {
    const s = base();
    apply(s, 'app.note', VALID['app.note']);
    apply(s, 'boilerplate', VALID.boilerplate);
    apply(s, 'boilerplate', { id: 'b2', text: 'Second' });
    apply(s, 'clock.started', VALID['clock.started']);
    if (type === 'clock.resumed' || type === 'clock.stopped') {
      apply(s, 'clock.paused', { ...VALID['clock.paused'], stopping: ['host-turn-1'] });
    }
    const cut = { ...s };
    const before = [...snapshotLines(s)];
    const view = new SnapshotView();
    observeWrites(view.remember, () => apply(s, type, structuredClone(data)));
    assert.deepEqual([...snapshotLines(cut, view)], before, type);
  }
});

/** @type {Record<string, { setup?: [string, any][], event: [string, any] }>} */
const SNAPSHOT_BRANCHES = {
  'a pause with a host turn still stopping': {
    setup: [['clock.started', VALID['clock.started']]],
    event: ['clock.paused', { ...VALID['clock.paused'], stopping: ['host-turn-1'] }],
  },
  'a forced clock stop with a reason': {
    setup: [['clock.started', VALID['clock.started']]],
    event: ['clock.stopped', { ...VALID['clock.stopped'], forced: true, why: 'the host disconnected' }],
  },
  'the release of the last copy of an asset file': {
    event: ['asset.version', { id: 'as', version: { v: 2, at: 2, sha256: null }, prunes: [1], released: [sha('a')] }],
  },
  'an asset tombstone that takes its live name out of the room index': {
    event: ['asset.version', { id: 'as', version: { v: 2, at: 2, sha256: null } }],
  },
  'a reply whose finished steps lose their live details': {
    setup: [['item.patch', { threadId: 't', id: 'i', activityStep: { id: 'st', input: 'live detail' } }]],
    event: ['item.patch', { threadId: 't', id: 'i', foldSteps: true }],
  },
  'removal of a session that has a clock': {
    setup: [['clock.started', VALID['clock.started']]],
    event: ['remove', { kind: 'session', id: 'se' }],
  },
  'removal of a host that has an unconfirmed stop': {
    setup: [['host.forget', VALID['host.forget']]],
    event: ['host', { id: 'h', removed: true }],
  },
};
for (const [name, { setup = [], event }] of Object.entries(SNAPSHOT_BRANCHES)) {
  test(`snapshot lines keep their original cut through ${name}`, () => {
    const s = base();
    for (const [type, data] of setup) apply(s, type, structuredClone(data));
    const expected = [...snapshotLines(structuredClone(s))];
    const view = new SnapshotView();
    const lines = snapshotLines({ ...s }, view);
    const header = lines.next().value;
    observeWrites(view.remember, () => apply(s, event[0], structuredClone(event[1])));
    assert.notDeepEqual([...snapshotLines(s)], expected, 'the event must actually change the state');
    assert.deepEqual([header, ...lines], expected);
  });
}

function drawFrom(seed) {
  let value = seed;
  return (size) => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return Math.floor((value / 2 ** 32) * size);
  };
}

test('mixed reducer events between snapshot pulls preserve a deep copy of the cut', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 400; seed++) {
    const s = base();
    for (const type of ['app.note', 'boilerplate', 'clock.started', 'host.forget']) apply(s, type, structuredClone(VALID[type]));
    const expected = [...snapshotLines(structuredClone(s))];
    const view = new SnapshotView();
    const lines = snapshotLines({ ...s }, view);
    const draw = drawFrom(seed);
    const left = Object.entries(VALID);
    for (const line of expected) {
      assert.equal(lines.next().value, line, `seed ${seed}`);
      for (let count = draw(4); count > 0 && left.length; count--) {
        const [[type, data]] = left.splice(draw(left.length), 1);
        // An erased asset cannot get a version, and an archived reply cannot receive a live step.
        if (type === 'asset.version' && s.assets?.as?.head !== data.version.v - 1) continue;
        if (type === 'item.patch' && s.items.t?.some((item) => item.id === data.id && item.activity?.archived)) continue;
        observeWrites(view.remember, () => apply(s, type, structuredClone(data)));
        seen.add(type);
      }
    }
    assert.equal(lines.next().done, true, `seed ${seed}`);
  }
  assert.deepEqual([...seen].sort(), Object.keys(EVENTS).sort());
});

test('a failed nested reducer call restores the enclosing snapshot observer', () => {
  const record = { phase: 'initial' };
  const outer = [];
  const inner = [];
  observeWrites(
    (_, key) => outer.push(key),
    () => {
      setField(record, 'phase', 'before');
      assert.throws(() => {
        observeWrites(
          (_, key) => inner.push(key),
          () => {
            setField(record, 'phase', 'inside');
            throw new Error('rejected event');
          },
        );
      }, /rejected event/);
      setField(record, 'phase', 'after');
    },
  );
  setField(record, 'phase', 'outside');
  assert.deepEqual(outer, ['phase', 'phase']);
  assert.deepEqual(inner, ['phase']);
});

test('a handler that throws leaves the state byte-equal: each key left out, and undefined, null and {}', () => {
  const broken = [];
  for (const [type, d] of Object.entries(VALID)) {
    const inputs = [undefined, null, {}, ...paths(d).map((p) => without(d, p))];
    for (const input of inputs) {
      const s = base();
      const before = JSON.stringify(s);
      try {
        apply(s, type, structuredClone(input));
      } catch {
        if (JSON.stringify(s) !== before) broken.push(`${type} ${JSON.stringify(input)}`);
      }
    }
  }
  assert.deepEqual(broken, [], 'each of these changed the state and then threw');
});
