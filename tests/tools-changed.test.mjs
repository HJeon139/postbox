// An agent whose session resumes after Postbox’s tools changed is told so, once, in its backend’s words
// (server/tools-changed.mjs). A resumed Claude Code agent kept start_agent’s schema from before an upgrade, with no
// `tasks`, said the tool “takes one task per call”, and made three calls (the long room, 18 December 2026); a new agent
// on the same build saw the new schema. Told only that its tools changed, a resumed agent still used the old one (0 of 3,
// against 3 of 3 fresh; #2533), so the note names the tools that changed and what each takes now. The session keeps one
// short hash and a fixed-size fingerprint of each tool, with no names, since every session reaches the page.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import { fingerprints, TOOLS_EACH, TOOLS_HASH, toolsChangedNote, withToolsChanged } from '../server/tools-changed.mjs';
import { TOOL_DEFS } from '../shared/mcp-tools.mjs';
import * as arrange from './arrange.mjs';

const message = { kind: 'user', text: 'Go' };
const reload = 'Load them again before you use them.';

test('a session on this build’s tools hears nothing; one on an older build hears they changed, in its backend’s words', () => {
  assert.equal(toolsChangedNote({ backendState: { sessionId: 's1', toolsHash: TOOLS_HASH } }, message, reload), '');
  const note = toolsChangedNote({ backendState: { sessionId: 's1', toolsHash: 'older' } }, message, reload);
  assert.equal(note, '[Postbox] Postbox’s tools changed since your last turn, so what you have of them is out of date. Load them again before you use them.');
});

/** What a build with start_agent from before `tasks` would have kept. */
const beforeTasks = fingerprints(
  TOOL_DEFS.filter((d) => d.name !== 'permission_prompt').map((d) => {
    if (d.name !== 'start_agent') return d;
    const { tasks: _, ...properties } = /** @type {any} */ (d.inputSchema).properties;
    return { ...d, inputSchema: { ...d.inputSchema, properties } };
  }),
);

test('a session that kept each tool’s fingerprint hears which tools changed and what each takes now', () => {
  const se = { backendState: { sessionId: 's1', toolsHash: 'older', toolsEach: beforeTasks } };
  assert.equal(
    toolsChangedNote(se, message, reload),
    '[Postbox] These of Postbox’s tools changed since your last turn, so what you have of them is out of date: start_agent, which now takes task, tasks, message, agent, here, harness and model. Load them again before you use them.',
  );
});

test('a fingerprint that names no changed tool, as when one was only removed, gives the general note', () => {
  const se = { backendState: { sessionId: 's1', toolsHash: 'older', toolsEach: `${TOOLS_EACH}fffff` } };
  assert.match(toolsChangedNote(se, message, reload), /^\[Postbox\] Postbox’s tools changed since your last turn/);
});

test('a session that ran before Postbox kept a hash hears that its tools may have changed; a new one hears nothing', () => {
  assert.match(toolsChangedNote({ backendState: { sessionId: 's1' } }, message, reload), /may have changed since your session started/);
  for (const se of [{}, { backendState: {} }, { backendState: undefined }]) assert.equal(toolsChangedNote(se, message, reload), '');
});

test('a backend given the whole list at each process start, and a command, carry no note', () => {
  assert.equal(toolsChangedNote({ backendState: { sessionId: 's1' } }, message, null), '');
  assert.equal(toolsChangedNote({ backendState: { sessionId: 's1' } }, { ...message, slash: true }, reload), '');
});

test('a session on this build’s hash without fingerprints keeps them once, and is told nothing', () => {
  /** @type {object[]} */
  const saved = [];
  const se = { id: 's1', backendState: { sessionId: 's1', toolsHash: TOOLS_HASH } };
  assert.equal(
    withToolsChanged(se, message, reload, (p) => saved.push(p)),
    message,
  );
  assert.deepEqual(saved, [{ toolsEach: TOOLS_EACH }]);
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

test('the session carries a short hash and five hex digits a tool, with no names', () => {
  assert.match(TOOLS_HASH, /^[0-9a-f]{12}$/);
  assert.match(TOOLS_EACH, /^(?:[0-9a-f]{5})+$/);
  assert.equal(TOOLS_EACH.length, 5 * (TOOL_DEFS.length - 1));
});

/** A runtime with one agent whose session ran on an older Postbox; its turns record what they were sent. */
function room({ toolsReload = /** @type {string | null} */ (reload), state = /** @type {object} */ ({ sessionId: 'from-an-older-build' }) } = {}) {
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
  arrange.setSession(rt, se.id, { backendState: state });
  const turn = async (/** @type {string} */ text) => {
    rt.sendMessage(t.id, { text });
    for (let i = 0; i < 200 && (arrange.liveTurns(rt) || arrange.exitingTurns(rt)); i++) await new Promise((r) => setTimeout(r, 5));
  };
  const noted = (/** @type {number} */ i) => (sent[i]?.context ?? []).some((/** @type {string} */ x) => /Postbox’s tools (may have )?changed/.test(x));
  const backendState = () => store.state.sessions[se.id].backendState;
  return { rt, store, se, sent, fail, turn, noted, backendState };
}

test('in a turn: told once, and the session keeps the hash and the fingerprints', async () => {
  const r = room();
  await r.turn('Go.');
  assert.equal(r.noted(0), true);
  assert.equal(r.backendState().toolsHash, TOOLS_HASH);
  assert.equal(r.backendState().toolsEach, TOOLS_EACH);
  await r.turn('Again.');
  assert.equal(r.noted(1), false);
});

test('a turn that never reached its agent gives the note back, so the next turn carries it', async () => {
  const r = room();
  r.fail.next = true;
  await r.turn('Go.');
  assert.equal(r.noted(0), true, 'sent, but the agent never got it');
  assert.equal(r.backendState().toolsHash, null, 'given back');
  assert.equal(r.backendState().toolsEach, null, 'given back');
  await r.turn('Again.');
  assert.equal(r.noted(1), true, 'told in the turn that ran');
  assert.equal(r.backendState().toolsHash, TOOLS_HASH);
});

test('a turn that never reached its agent gives back the fingerprints it held, so the next turn names the tools', async () => {
  const r = room({ state: { sessionId: 's1', toolsHash: 'older', toolsEach: beforeTasks } });
  r.fail.next = true;
  await r.turn('Go.');
  assert.equal(r.backendState().toolsEach, beforeTasks, 'given back as it was');
  await r.turn('Again.');
  assert.match(r.sent[1].context[0], /start_agent, which now takes/);
  assert.equal(r.backendState().toolsEach, TOOLS_EACH);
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
