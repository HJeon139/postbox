// #1896: the reads in server/remote/ that decide a write read the session as written, held writes included (#623,
// designs/508/601-held-view.md, “a read that decides a write reads pending”). Each test writes behind a held commit
// what the read must see, reads it before the release, and fails if the read goes back to the published session.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionOfTurn } from '../server/remote/turns-shared.mjs';
import { askStop, busyOn } from '../server/remote/turns-stops.mjs';
import { FIXTURE_PROMPT } from './fake-daemon.mjs';
import { heldRig } from './remote-turns-held-fixture.mjs';
import { running, settled, starts, until } from './remote-turns-helpers.mjs';

/** A turn on the host, recorded on the session behind the held commit only. @param {any} r @param {any} [more] */
const heldTurn = (r, more = {}) =>
  r.rt.sessions.update(r.se().id, (se) => ({
    remoteTurn: { ...(se.remoteTurn ?? {}), hostId: r.host.id, turn: 'host-turn-held', threadId: r.t.id, state: 'waiting', at: 1, ...more },
  }));

test('a turn recorded behind a held commit keeps its host busy, so a rename is refused (#1896, busyOn)', async () => {
  const r = await heldRig();
  const release = await r.hold();
  heldTurn(r);
  assert.equal(r.store.state.sessions[r.se().id].remoteTurn, undefined, 'the turn is held, not published');
  assert.equal(busyOn(r.rt.remote, r.host.id), true);
  await release();
  await r.close();
});

test('a turn waiting to resume, recorded behind a held commit, keeps its host busy too (#1896, busyOn)', async () => {
  const r = await heldRig();
  const release = await r.hold();
  heldTurn(r, { state: 'interrupted', resume: { why: 'interrupted' } });
  assert.equal(busyOn(r.rt.remote, r.host.id), true);
  await release();
  await r.close();
});

test('a turn recorded behind a held commit is among what removing its host stops (#1896, sessionsOn)', async () => {
  const r = await heldRig();
  const release = await r.hold();
  heldTurn(r);
  assert.deepEqual(r.rt.remote.sessionsOn(r.host.id), [r.se().id]);
  await release();
  await r.close();
});

test('a host turn recorded behind a held commit is found by its id (#1896, sessionOfTurn)', async () => {
  const r = await heldRig();
  const release = await r.hold();
  heldTurn(r);
  assert.equal(sessionOfTurn(r.rt.remote, 'host-turn-held')?.id, r.se().id);
  await release();
  await r.close();
});

test('a stop asked for a session that joined behind a held commit keeps its persona (#1896, askStop, #1680)', async () => {
  const r = await heldRig();
  const release = await r.hold();
  const p = r.rt.createPersona({ handle: 'joiner', backend: 'claude-code' });
  const se = r.rt.ensureSession(r.t.id, p.id);
  assert.equal(r.store.state.sessions[se.id], undefined, 'the session is held, not published');
  askStop(r.rt.remote, se.id, r.host.id, 'host-turn-joiner', { send: false });
  assert.equal(r.rt.remote.stopping.get('host-turn-joiner')?.personaId, p.id);
  await release();
  await r.close();
});

test('the person’s Resume continues from the turn’s origin as written behind a held commit (#1896, resume, continuing)', async () => {
  const r = await heldRig();
  const turn = await running(r, 'the first ask');
  await until(() => r.se().backendState?.claudeSessionId, 'the session ID');
  r.hosts.state = 'reconnecting';
  r.d.interrupt(turn);
  await settled(r);
  const release = await r.hold();
  // The origin the turn continues, rewritten behind the held commit: Resume must continue from this one.
  r.rt.sessions.update(r.se().id, (se) => {
    const o = se.remoteTurn.origin;
    const m = o.message;
    return {
      remoteTurn: {
        ...se.remoteTurn,
        origin: { ...o, message: { ...m, text: 'the held ask', messages: m.messages.map((x) => ({ ...x, text: 'the held ask' })) } },
      },
    };
  });
  r.rt.remote.resume(r.se().id);
  r.hosts.state = null;
  r.hosts.emit('status', r.host.id, { state: 'connected' });
  await until(() => starts(r.d).length === 2, 'the resumed turn');
  // The resumed turn goes on as the turn it continues: what it was asked is the origin’s, which Retry reads back.
  assert.equal(r.rt.turns.get(r.se().id)?.asked?.message?.text, 'the held ask');
  await release();
  r.d.end(starts(r.d)[1].turn);
  await settled(r);
  await r.close();
});

test('a card waited on again after a restart offers its need from the session as written behind a held commit (#1896, waitOn)', async () => {
  const r = await heldRig();
  const turn = await running(r);
  const id = r.d.prompt(turn, FIXTURE_PROMPT);
  const card = () => r.store.items(r.t.id).find((i) => i.kind === 'permission' && i.remote?.prompt === id);
  await until(() => card() && r.rt.permissionWaits.has(card().id), 'the prompt’s card, waited on');
  // As after a restart: the card is open, and nothing here waits on it.
  r.rt.permissionWaits.delete(card().id);
  r.rt.sessions.update(r.se().id, { needs: null, state: 'tool' });
  const release = await r.hold();
  r.rt.sessions.update(r.se().id, { handle: 'renamed' });
  r.link.hear({ type: 'prompt', turn, id, entry: card().remote?.entry, request: FIXTURE_PROMPT });
  await until(() => r.rt.permissionWaits.has(card().id), 'the card waited on again');
  assert.match(r.store.pending.session(r.se().id).needs?.text ?? '', /^@renamed asks to/);
  await release();
  r.rt.permissionWaits.get(card().id)?.resolve({ behavior: 'deny', message: 'test' });
  r.d.end(turn);
  await settled(r);
  await r.close();
});

test('a live host turn’s session is found as written behind a held commit (#1896, sessionOfTurn, byTurn)', async () => {
  const r = await heldRig();
  const turn = await running(r);
  assert.ok(r.rt.remote.byTurn.has(turn), 'the turn is live here');
  const release = await r.hold();
  r.rt.sessions.update(r.se().id, { handle: 'renamed' });
  assert.equal(sessionOfTurn(r.rt.remote, turn)?.handle, 'renamed');
  await release();
  r.d.end(turn);
  await settled(r);
  await r.close();
});

test('an ended host turn’s session is found as written behind a held commit (#1896, sessionOfTurn, endedTurns)', async () => {
  const r = await heldRig();
  const turn = await running(r);
  r.d.end(turn);
  await settled(r);
  assert.ok(r.rt.remote.endedTurns.has(turn) && !r.rt.remote.byTurn.has(turn), 'the turn ended, and is remembered');
  const release = await r.hold();
  r.rt.sessions.update(r.se().id, { handle: 'renamed' });
  assert.equal(sessionOfTurn(r.rt.remote, turn)?.handle, 'renamed');
  await release();
  await r.close();
});
