// How much of the person’s Claude Code setup an agent loads (#2346, shared/claude-setup.mjs).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claudeArgs } from '../server/adapters/claude-code-args.mjs';
import { narrows } from '../server/adapters/claude-grant.mjs';
import { setupFor } from '../server/setup-context.mjs';
import { LEAN, setupChoice, WITHOUT_CLAUDE_AI } from '../shared/claude-setup.mjs';
import { setup } from './side-threads-fixture.mjs';

const argsOf = (/** @type {any} */ usesHostSetup) => claudeArgs({ persona: { model: 'mock', usesHostSetup }, sessionId: 's', resume: false, guide: 'g' });
const after = (/** @type {string[]} */ args, /** @type {string} */ flag) => args[args.indexOf(flag) + 1];

test('a lean agent loads the person’s own settings, and nothing claude.ai adds', () => {
  const args = argsOf(LEAN);
  assert.equal(after(args, '--setting-sources'), 'user,project,local', 'their rules, CLAUDE.md, hooks and skills');
  assert.ok(!args.includes('--strict-mcp-config'), 'and the MCP servers set up here or by the project');
  const settings = JSON.parse(after(args, '--settings'));
  for (const [key, value] of Object.entries(WITHOUT_CLAUDE_AI)) assert.equal(settings[key], value, key);
  for (const other of [true, undefined, false]) assert.equal(JSON.parse(after(argsOf(other), '--settings')).syncClaudeAiPlugins, undefined, String(other));
});

test('a new agent is lean, one from before keeps all of it, and an Isolated one stays Isolated', () => {
  const { rt, store } = setup();
  const p = rt.createPersona({ handle: 'newcomer' });
  assert.equal(store.state.personas[p.id].usesHostSetup, LEAN);
  assert.deepEqual(
    [undefined, true, false, LEAN].map((usesHostSetup) => setupChoice({ usesHostSetup })),
    [true, true, false, LEAN],
  );
  assert.equal(rt.personas.forSession({ personaId: p.id }).usesHostSetup, LEAN, 'and its turns read it');
  assert.throws(() => rt.personas.update(p.id, { usesHostSetup: 'some' }), /setup/);
  for (const choice of [true, false, LEAN]) assert.equal(rt.personas.update(p.id, { usesHostSetup: choice }).usesHostSetup, choice);
});

test('a live process isn’t kept for an agent made lean, since it may do more than its persona now', () => {
  assert.equal(narrows(argsOf(true), argsOf(LEAN)), true);
  assert.equal(narrows(argsOf(LEAN), argsOf(true)), false);
  assert.equal(narrows(argsOf(LEAN), argsOf(LEAN)), false);
});

test('a lean agent’s sheet isn’t shown the connectors an agent with everything loaded', () => {
  const server = { name: 'claude.ai Drive', source: 'claudeai' };
  const personas = { all: { id: 'all', usesHostSetup: true }, lean: { id: 'lean', usesHostSetup: LEAN }, other: { id: 'other' } };
  const s = {
    projects: {},
    threads: {},
    sessions: { a: { personaId: 'all', backend: 'claude-code', threadId: 't', mcpServers: { at: 1, servers: [server] } } },
  };
  const seen = (/** @type {string | null} */ id) => setupFor(s, (/** @type {string} */ x) => personas[/** @type {keyof typeof personas} */ (x)], id, null).seen;
  assert.deepEqual(seen('lean'), []);
  assert.deepEqual(seen(null), [], 'nor a new agent’s');
  assert.deepEqual(seen('other'), [server], 'one that loads everything is');
});
