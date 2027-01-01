// An agent whose session resumes after Postbox’s tools changed is told which ones changed and what each takes now,
// once, in its backend’s words (server/tools-changed.mjs; #2491, #2533). A resumed Claude Code agent kept start_agent’s
// schema from before an upgrade and made one call per task (the long room, 18 December 2026). The session keeps one
// short hash and a fixed-size fingerprint that names no tool, since every session reaches the page.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import { saveBackendState, takenBack } from '../server/store-outage.mjs';
import { fingerprints, TOOLS_EACH, TOOLS_HASH, toolsChangedNote, toolsSeenLost, withToolsChanged } from '../server/tools-changed.mjs';
import { TOOL_DEFS } from '../shared/mcp-tools.mjs';
import * as arrange from './arrange.mjs';

const message = { kind: 'user', text: 'Go' };
const reload = 'Load them again before you use them.';
const offered = TOOL_DEFS.filter((d) => d.name !== 'permission_prompt');
const startAgent = /** @type {any} */ (offered.find((d) => d.name === 'start_agent'));
/** What a session on an older build saw: these tools, as fingerprints. @param {any[]} defs */
const sawBefore = (defs) => ({ backendState: { sessionId: 's1', toolsHash: 'older', toolsEach: fingerprints(defs) } });
const general = `[Postbox] Postbox’s tools changed since your last turn, so what you have of them is out of date. ${reload}`;

test('a session on this build’s tools hears nothing; one on an older build hears they changed, in its backend’s words', () => {
  assert.equal(toolsChangedNote({ backendState: { sessionId: 's1', toolsHash: TOOLS_HASH } }, message, reload), '');
  const note = toolsChangedNote({ backendState: { sessionId: 's1', toolsHash: 'older' } }, message, reload);
  assert.equal(note, '[Postbox] Postbox’s tools changed since your last turn, so what you have of them is out of date. Load them again before you use them.');
});

test('a session that ran before Postbox kept a hash hears that its tools may have changed; a new one hears nothing', () => {
  assert.match(toolsChangedNote({ backendState: { sessionId: 's1' } }, message, reload), /may have changed since your session started/);
  for (const se of [{}, { backendState: {} }, { backendState: undefined }]) assert.equal(toolsChangedNote(se, message, reload), '');
});

test('a backend given the whole list at each process start, and a command, carry no note', () => {
  assert.equal(toolsChangedNote({ backendState: { sessionId: 's1' } }, message, null), '');
  assert.equal(toolsChangedNote({ backendState: { sessionId: 's1' } }, { ...message, slash: true }, reload), '');
});

test('a turn on this build’s tools writes nothing, and a command neither', () => {
  /** @type {object[]} */
  const saved = [];
  const se = { id: 's1', backendState: { sessionId: 's1', toolsHash: TOOLS_HASH, toolsEach: TOOLS_EACH } };
  assert.equal(
    withToolsChanged(se, message, reload, (p) => saved.push(p)),
    message,
  );
  const older = { id: 's1', backendState: { sessionId: 's1' } };
  assert.equal(withToolsChanged(older, { ...message, slash: true }, reload, (p) => saved.push(p)).slash, true);
  assert.deepEqual(saved, []);
});

test('the hash is a short string, so a session carries no list of tools', () => {
  assert.match(TOOLS_HASH, /^[0-9a-f]{12}$/);
});

test('a session whose tools changed hears which ones, and what each takes now', () => {
  const old = offered.map((d) => (d === startAgent ? { ...d, inputSchema: { ...d.inputSchema, properties: { task: {} } } } : d));
  assert.equal(
    toolsChangedNote(sawBefore(old), message, reload),
    '[Postbox] Postbox’s tools changed since your last turn, and what you have of these is out of date: start_agent, which now takes task, tasks, message, agent, here, stay, thread, computer, harness and model. Call them as they are now, not as your earlier calls did. Load them again before you use them.',
  );
});

test('an added tool is named; a removed one, or only a new order, leaves the general note', () => {
  assert.match(toolsChangedNote(sawBefore(offered.filter((d) => d !== startAgent)), message, reload), /: start_agent, which now takes task, tasks/);
  assert.equal(toolsChangedNote(sawBefore([...offered, { name: 'gone', inputSchema: {} }]), message, reload), general);
  assert.equal(toolsChangedNote(sawBefore([...offered].reverse()), message, reload), general);
});

test('a session with only the old hash, or a fingerprint it can’t read, hears the general note', () => {
  assert.equal(toolsChangedNote({ backendState: { sessionId: 's1', toolsHash: 'older' } }, message, reload), general);
  assert.equal(toolsChangedNote({ backendState: { sessionId: 's1', toolsHash: 'older', toolsEach: 42 } }, message, reload), general);
});

test('many changed tools: the note names five and counts the rest, so it stays short', () => {
  const note = toolsChangedNote(sawBefore(offered.map((d) => ({ ...d, description: `${d.description} Old.` }))), message, reload);
  const named = offered.slice(0, 5).map((d) => d.name);
  for (const name of named) assert.match(note, new RegExp(`${name}, which now takes`));
  assert.doesNotMatch(note, new RegExp(`${offered[5].name}, which`));
  assert.match(note, new RegExp(`and ${offered.length - 5} more\\.`));
  assert.ok(note.length <= 600, `${note.length} characters`);
});

test('the fingerprint is a fixed size and names no tool', () => {
  assert.match(TOOLS_EACH, /^[0-9a-f]+$/);
  assert.equal(TOOLS_EACH.length, 5 * offered.length);
  assert.ok(TOOLS_EACH.length <= 160, `${TOOLS_EACH.length} characters`);
  for (const d of offered) assert.equal(TOOLS_EACH.includes(d.name), false, d.name);
  assert.equal(fingerprints(offered), TOOLS_EACH);
});

test('a session already on this build’s tools keeps the fingerprint once, saying nothing', () => {
  /** @type {object[]} */
  const saved = [];
  const se = { id: 's1', backendState: { sessionId: 's1', toolsHash: TOOLS_HASH } };
  assert.equal(
    withToolsChanged(se, message, reload, (p) => saved.push(p)),
    message,
  );
  assert.deepEqual(saved, [{ toolsEach: TOOLS_EACH }]);
  const kept = { id: 's1', backendState: { ...se.backendState, toolsEach: TOOLS_EACH } };
  withToolsChanged(kept, message, reload, (p) => saved.push(p));
  assert.equal(saved.length, 1);
});

test('what a turn took is given back whole, only while the session still holds this build’s', () => {
  /** @type {object[]} */
  const saved = [];
  const took = { was: 'older', each: 'abcde' };
  toolsSeenLost({ backendState: { toolsHash: TOOLS_HASH, toolsEach: TOOLS_EACH } }, took, (p) => saved.push(p));
  assert.deepEqual(saved, [{ toolsHash: 'older', toolsEach: 'abcde' }]);
  toolsSeenLost({ backendState: { toolsHash: 'newer' } }, took, (p) => saved.push(p));
  assert.equal(saved.length, 1);
});

/** A runtime with one agent whose session ran on an older Postbox; its turns record what they were sent. */
function room({ toolsReload = /** @type {string | null} */ (reload), seen = /** @type {object} */ ({}) } = {}) {
  const store = new Store(null);
  /** @type {any[]} */
  const sent = [];
  const fail = { next: false };
  const adapter = {
    name: 'mock',
    toolsReload,
    async folderFor() {
      return null;
    },
    async deliver(/** @type {any} */ _se, /** @type {any} */ m, /** @type {any} */ ctx) {
      sent.push(m);
      if (fail.next) {
        fail.next = false;
        // A CLI that couldn’t start: the turn never reached the agent.
        throw Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' });
      }
      ctx.text('Done.');
    },
  };
  const config = { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 };
  const rt = new Runtime({ store, adapters: new AdapterRegistry().register(adapter), config: /** @type {any} */ (config) });
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [rt.createPersona({ handle: 'developer' }).id] });
  const se = arrange.agentIn(rt, t.id);
  arrange.setSession(rt, se.id, { backendState: { sessionId: 'from-an-older-build', ...seen } });
  const turn = async (/** @type {string} */ text) => {
    rt.sendMessage(t.id, { text });
    for (let i = 0; i < 200 && (arrange.liveTurns(rt) || arrange.exitingTurns(rt)); i++) await new Promise((r) => setTimeout(r, 5));
  };
  const noted = (/** @type {number} */ i) => (sent[i]?.context ?? []).some((/** @type {string} */ x) => /Postbox’s tools (may have )?changed/.test(x));
  const backendState = () => store.state.sessions[se.id].backendState;
  return { rt, store, se, sent, fail, turn, noted, backendState };
}

test('in a turn: told once, and the session keeps the hash and fingerprints, no list of tools', async () => {
  const r = room();
  await r.turn('Go.');
  assert.equal(r.noted(0), true);
  assert.equal(r.backendState().toolsHash, TOOLS_HASH);
  assert.equal(r.backendState().toolsEach, TOOLS_EACH);
  assert.equal(Object.hasOwn(r.backendState(), 'toolsSeen'), false, 'no list of tools on the session');
  await r.turn('Again.');
  assert.equal(r.noted(1), false);
});

test('a turn that never reached its agent gives the note back, so the next turn carries it', async () => {
  const r = room();
  r.fail.next = true;
  await r.turn('Go.');
  assert.equal(r.noted(0), true, 'sent, but the agent never got it');
  assert.equal(r.backendState().toolsHash, null, 'given back');
  await r.turn('Again.');
  assert.equal(r.noted(1), true, 'told in the turn that ran');
  assert.equal(r.backendState().toolsHash, TOOLS_HASH);
});

test('a turn that never reached its agent gives back the fingerprint too, so the next turn names the same tools', async () => {
  const before = fingerprints(offered.filter((d) => d !== startAgent));
  const r = room({ seen: { toolsHash: 'older', toolsEach: before } });
  r.fail.next = true;
  await r.turn('Go.');
  assert.deepEqual([r.backendState().toolsHash, r.backendState().toolsEach], ['older', before], 'given back');
  await r.turn('Again.');
  assert.match(r.sent[1].context[0], /: start_agent, which now takes/);
  assert.equal(r.backendState().toolsEach, TOOLS_EACH);
});

test('while the store can’t be written, a turn that never reached its agent gives back what waits to be saved', () => {
  const r = room();
  r.store.writable = false;
  saveBackendState(r.rt, r.se.id, { toolsHash: TOOLS_HASH, toolsEach: TOOLS_EACH });
  takenBack(r.rt, r.se.id, { toolsSeenTaken: { was: 'older', each: 'abcde' } });
  const waiting = r.rt.backendWait.get(r.se.id);
  assert.deepEqual([waiting?.toolsHash, waiting?.toolsEach], ['older', 'abcde']);
});

test('a backend given its tools at each process start is told nothing, and keeps the hash', async () => {
  const r = room({ toolsReload: null });
  await r.turn('Go.');
  assert.equal(r.noted(0), false);
  assert.equal(r.backendState().toolsHash, TOOLS_HASH);
});

test('a command carries no note and keeps nothing, so the next turn is told', async () => {
  const r = room();
  r.rt.runAgentCommand(r.rt.s.sessions[r.se.id].threadId, { sessionId: r.se.id, text: '/compact' });
  for (let i = 0; i < 200 && (arrange.liveTurns(r.rt) || arrange.exitingTurns(r.rt)); i++) await new Promise((x) => setTimeout(x, 5));
  assert.equal(r.noted(0), false);
  assert.equal(r.backendState().toolsHash, undefined);
  await r.turn('Go.');
  assert.equal(r.noted(1), true);
});
