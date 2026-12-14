// A data folder that already holds a need with nothing to go to is repaired as Postbox starts (#2294;
// server/restart-sweep.mjs), so updating and starting the new version is all the person does. An older Postbox left such
// a need on the reply a host turn’s replay replaced, as a failure or a mention, and left the reply marked as asking them.
// Each test stores one, closes the folder, and opens it again through the real start.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { settleInterrupted } from '../server/restart-sweep.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { restarted, rig, settled, startUp, until } from './remote-turns-helpers.mjs';
import { tempDir } from './temp-dirs.mjs';

process.env.POSTBOX_BACKENDS = 'mock';
const { start } = await import('../server/index.mjs');

const QUESTION = { id: 'pick', type: 'choice', version: 1, title: 'Pick', fallback: 'Pick', prompt: 'Pick', options: [{ id: 'a', label: 'A' }] };

/** A folder of its own with one agent in a conversation, and what opens it again, as the next start does. */
async function folder() {
  const dir = tempDir('pb-stuck-needs-');
  const options = { port: 4467, dataDir: dir, demo: false, quiet: true, claudeHome: dir, listen: false };
  const first = await start({ ...options, fresh: true });
  first.store.emit('project', { id: 'p1', name: 'P', folder: dir });
  const t = first.rt.createThread({ projectId: 'p1', title: 'T', personaIds: [first.rt.createPersona({ handle: 'coder', backend: 'mock' }).id] });
  const { id } = arrange.agentIn(first.rt, t.id);
  const post = (/** @type {any} */ item) => arrange.post(first.rt, t.id, { sessionId: id, handle: 'coder', turnId: 'turn_old', ...item });
  const stored = {
    /** The reply a replay replaced, as an older Postbox left it: it kept its mark of asking the person. */
    replaced: () => post({ kind: 'agent', text: '', status: 'replaced', asks: [] }),
    question: () => post({ kind: 'block', valid: true, block: QUESTION }),
    failed: () => post({ kind: 'agent', text: '', status: 'failed', error: 'It failed.' }),
    wake: () => post({ kind: 'hop', join: true, fromSessionId: id, from: 'coder', to: 'other', status: 'open', text: 'please' }),
    mention: () => post({ kind: 'agent', text: 'Ready, @you', status: 'done', asks: [] }),
  };
  const set = (/** @type {any} */ patch) => arrange.setSession(first.rt, id, { lastTurnId: 'turn_old', ...patch });
  /** Opens the folder, reads it, and closes it. */
  const open = async () => {
    const app = await start(options);
    try {
      return structuredClone({ se: app.store.state.sessions[id], items: app.store.items(t.id) });
    } finally {
      await app.close();
    }
  };
  return {
    ...stored,
    set,
    open,
    close: () => first.close(),
    read: () => structuredClone({ se: first.store.state.sessions[id], items: first.store.items(t.id) }),
  };
}

/** Each stuck need an older Postbox could leave, and each state its agent could be in. */
const STUCK = /** @type {const} */ ([
  ['mention', 'needs', 'an idle agent’s mention on a replaced reply'],
  ['mention', 'think', 'a mention on a replaced reply, with the replay still running as Postbox closed'],
  ['failed', 'failed', 'a failure on a replaced reply'],
  ['gone', 'needs', 'a need on an item that isn’t there'],
]);

for (const [kind, state, what] of STUCK) {
  test(`#2294 ${what} is gone once the folder is opened again, and nothing on the reply counts`, async () => {
    const f = await folder();
    const reply = f.replaced();
    const itemId = kind === 'gone' ? 'it_gone' : reply.id;
    f.set({ state, needs: { kind: kind === 'gone' ? 'block' : kind, itemId, text: '' }, asked: [{ itemId: reply.id, threadId: 'th', for: [] }] });
    await f.close();
    const { se, items } = await f.open();
    assert.deepEqual([se.needs, se.state, se.needsAt ?? null, se.asked ?? []], [null, 'idle', null, []]);
    assert.ok(!items.find((/** @type {any} */ i) => i.id === reply.id).asks, 'the replaced reply asks no one');
  });

  for (const [waits, next, after] of /** @type {const} */ ([
    ['question', 'block', 'needs'],
    ['failed', 'failed', 'failed'],
    ['wake', 'hop', 'needs'],
    ['mention', 'mention', 'needs'],
  ]))
    test(`#2294 ${what} gives way to a ${waits} that still waits`, async () => {
      const f = await folder();
      const card = f[waits]();
      const itemId = kind === 'gone' ? 'it_gone' : f.replaced().id;
      f.set({ state, needs: { kind: kind === 'gone' ? 'block' : kind, itemId, text: '' } });
      await f.close();
      const { se } = await f.open();
      assert.deepEqual([se.needs?.kind, se.needs?.itemId, se.state], [next, card.id, after]);
    });
}

test('#2294 an agent waiting to try its turn again keeps waiting as its stuck need goes', async () => {
  const f = await folder();
  const autoRetry = { tries: 1, at: Date.now() + 3_600_000, threadId: 'th', itemId: f.failed().id };
  f.set({ state: 'failed', autoRetry, needs: { kind: 'mention', itemId: f.replaced().id, text: '' } });
  await f.close();
  const { se } = await f.open();
  assert.deepEqual([se.needs, se.state, se.autoRetry], [null, 'failed', autoRetry]);
});

test('#2294 a second start changes nothing more', async () => {
  const f = await folder();
  f.wake();
  f.set({ state: 'failed', needs: { kind: 'failed', itemId: f.replaced().id, text: '' } });
  await f.close();
  const healed = await f.open();
  assert.equal(healed.se.needs.kind, 'hop');
  assert.deepEqual(await f.open(), healed);
});

for (const [waits, kind, state] of /** @type {const} */ ([
  ['question', 'block', 'needs'],
  ['failed', 'failed', 'failed'],
  ['wake', 'hop', 'needs'],
  ['mention', 'mention', 'needs'],
]))
  test(`#2294 a need on a ${waits} that still waits is left exactly as it was`, async () => {
    const f = await folder();
    const card = f[waits]();
    const asked = waits === 'mention' ? { asked: [{ itemId: card.id, threadId: 'th', for: [] }] } : {};
    f.set({ state, needs: { kind, itemId: card.id, text: 'It waits' }, ...asked });
    const before = f.read();
    await f.close();
    assert.deepEqual(await f.open(), before);
  });

for (const [kind, state] of [
  ['failed', 'failed'],
  ['mention', 'gen'],
])
  test(`#2294 a host turn still running is attached as ever once its agent’s stuck ${kind} is gone`, async () => {
    const dir = tempDir('pb-stuck-host-');
    const { store, d } = restarted({ store: await new Store(dir).load() });
    const before = rig({ store, d });
    const { id, remoteTurn } = before.se();
    // As an older Postbox left it, closed during the replay: the first reply replaced, the need on it.
    const reply = arrange.post(before.rt, before.t.id, {
      kind: 'agent',
      sessionId: id,
      handle: 'coder',
      turnId: 'turn_first',
      text: '',
      status: 'replaced',
      asks: [],
    });
    const origin = { kind: 'agent', movesOn: false, from: 'lead', woke: { by: 'lead' }, message: null };
    const needs = { kind, itemId: reply.id, text: '' };
    arrange.setSession(before.rt, id, { state, lastTurnId: 'turn_old', needs, remoteTurn: { ...remoteTurn, state: 'running', origin } });
    for (const it of store.items(before.t.id)) if (it.kind === 'permission') arrange.setItem(before.rt, before.t.id, it.id, { status: 'expired' });
    before.rt.remote.close();
    await store.close();

    const again = await new Store(dir).load();
    const r = rig({ store: again, d });
    settleInterrupted(r.rt);
    assert.deepEqual([r.se().needs, r.store.item(r.t.id, reply.id).asks ?? null], [null, null], 'healed before the host answers');
    assert.deepEqual([r.se().remoteTurn.state, r.se().remoteTurn.turn], ['running', 'host-turn-1'], 'its host turn is untouched');
    startUp(r);
    await until(() => d.received.some((/** @type {any} */ m) => m.type === 'read' && m.turn === 'host-turn-1'), 'the attach’s read');
    assert.equal(r.se().needs, null);
    d.end('host-turn-1');
    await settled(r);
    const answer = r.store.items(r.t.id).find((/** @type {any} */ i) => i.kind === 'agent' && i.status === 'done' && i.text);
    assert.match(answer.text, /hello\.txt/);
    assert.deepEqual([r.se().needs, r.se().state, r.se().remoteTurn.state], [null, 'idle', 'done']);
    await again.close();
  });
