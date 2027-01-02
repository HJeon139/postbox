// #2146 (designs/architecture/background-processes.md, “Writes between turns”, “Grants are checked when the call is
// made”): a process’s token outlives a settings save, so a call between turns runs from the tool list Runtime.toolsFor
// builds at the call, from the persona as it is then, never from the turn that settled. And the agent’s removal revokes
// the token at once, so a call after it is refused.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { callerOf } from '../server/mcp-caller.mjs';
import { between, call } from './between-turns-room.mjs';
import { until } from './live-process-room.mjs';

test('#2146 a call between turns runs from the tool list built at the call, from the persona saved since the turn ended', { timeout: 15_000 }, async () => {
  const { rt, store, t, se, persona, token, go } = await between();
  // A save that narrows nothing, so the process runs on with its token, as a grant a later step reads (#1610) would be.
  rt.updatePersona(persona.id, { tools: ['web.fetch'] });
  assert.ok(callerOf(rt, se.id, token)?.between, 'the save left the process its token');
  // What each tool list built from now on was for, and the persona’s Tools as they were then.
  const built = /** @type {{ turn: any, tools: string[] }[]} */ ([]);
  const toolsFor = rt.toolsFor.bind(rt);
  rt.toolsFor = (/** @type {string} */ sessionId, /** @type {any} */ turn, /** @type {any} */ o) => {
    built.push({ turn, tools: [...(rt.persona(rt.session(sessionId).personaId)?.tools ?? [])] });
    return toolsFor(sessionId, turn, o);
  };
  const r = await call(rt, se.id, 'define_term', { term: 'Sweep', definition: 'The job.' }, token);
  assert.equal(r.result?.isError, false, r.result?.content[0].text);
  assert.equal(built.length, 1, 'the call’s tool list was built at the call');
  assert.equal(built[0].turn, null, 'for no turn, not the one that settled');
  assert.deepEqual(built[0].tools, ['web.fetch'], 'from the persona as saved after the turn ended');
  assert.ok(store.state.glossary[t.id]?.sweep, 'and the write landed');
  go();
  await until(() => !rt.running.executionOf(se.id), 'the process exited');
});

test('#2146 a call between turns after the agent’s removal is refused, its token revoked', { timeout: 15_000 }, async () => {
  const { rt, store, t, se, token } = await between();
  // Another agent stays, so the conversation does.
  rt.ensureSession(t.id, rt.createPersona({ handle: 'helper', backend: 'claude-code' }).id);
  rt.deleteSession(se.id, { keepConversation: true });
  assert.equal(callerOf(rt, se.id, token), null, 'the token is no one’s from the removal, before the process exits');
  const r = await call(rt, se.id, 'define_term', { term: 'Sweep', definition: 'The job.' }, token);
  assert.ok(r.error, `refused: ${JSON.stringify(r)}`);
  assert.deepEqual(store.state.glossary[t.id] ?? {}, {}, 'nothing written');
  await until(() => !rt.running.executionOf(se.id), 'the process exited');
});
