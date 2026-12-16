// A temporary agent on any harness (#1614, server/child-harness.mjs and child-asks.mjs): each starts one, on its own or on
// another, with its parent’s permissions, and nobody is asked for it. The harnesses here are stand-ins with the real ones’
// capabilities; the pull request’s real runs check the CLIs.

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { AGY_CAPABILITIES } from '../../server/adapters/agy-capabilities.mjs';
import { CLAUDE_CODE_CAPABILITIES } from '../../server/adapters/claude-code-remote.mjs';
import { CODEX_CAPABILITIES } from '../../server/adapters/codex-remote.mjs';
import { KIRO_CAPABILITIES } from '../../server/adapters/kiro-cli-remote.mjs';
import { DEFAULT_EFFORT, DEFAULT_MODEL } from '../../server/adapters/setup.mjs';
import { allowAlways } from '../../server/permission-cards.mjs';
import { AGY_DEFAULT_MODEL } from '../../shared/agent-facts.mjs';
import { childSession, sessionOf, setup, start, turnsOf, until } from './child-room.mjs';

// As Postbox starts: none has listed its models yet, but Codex, which always offers auto (codex.mjs).
const REAL = {
  'claude-code': CLAUDE_CODE_CAPABILITIES,
  codex: { ...CODEX_CAPABILITIES, models: ['auto'] },
  'kiro-cli': KIRO_CAPABILITIES,
  'antigravity-cli': AGY_CAPABILITIES,
};
/** The model each starts with then, which its CLI takes. */
const DEFAULTS = { 'claude-code': DEFAULT_MODEL, codex: 'auto', 'kiro-cli': 'auto', 'antigravity-cli': AGY_DEFAULT_MODEL };
/** A room whose agents run on `own`, with every harness here. @param {string} own */
const roomOn = (own) => setup({ harnesses: { [own]: /** @type {any} */ (REAL)[own], ...REAL } });

for (const own of Object.keys(REAL))
  for (const on of Object.keys(REAL))
    test(`an agent on ${own} starts one on ${own === on ? 'its own harness' : on}, and gets its result`, async () => {
      const r = roomOn(own);
      r.rt.updatePersona(r.planner.id, { effort: 'high', usesHostSetup: true });
      const said = start(r, 'Add a line', own === on ? {} : { harness: on });
      await until(() => turnsOf(r, 'child').length, 'its turn');
      assert.equal(said.ok, true, said.message);
      const { persona } = turnsOf(r, 'child')[0].c;
      assert.equal(persona.backend, on);
      assert.deepEqual([persona.permissionMode, persona.tools], ['auto', ['shell', 'web.fetch']], 'its parent’s permissions');
      assert.notEqual(persona.folder, r.folder, 'a worktree of its own');
      const parent = r.store.state.personas[r.planner.id];
      if (own === on) assert.deepEqual([persona.model, persona.effort], [parent.model, 'high'], 'as its parent runs');
      else assert.deepEqual([persona.model, persona.effort], [/** @type {any} */ (DEFAULTS)[on], DEFAULT_EFFORT], 'that harness’s own');
      await r.gone();
      await until(() => r.results().length === 1, 'the result');
    });

test('a harness that isn’t here, or that nobody has heard of, starts none, and the agent is told which are', async () => {
  const r = setup({ harnesses: { 'claude-code': REAL['claude-code'], codex: REAL.codex } });
  for (const [harness, why] of /** @type {const} */ ([
    ['kiro-cli', /Kiro CLI isn’t on this computer.*Here: claude-code, codex\./],
    ['mock', /There’s no harness called “mock”/],
  ])) {
    const said = start(r, 'Go', { harness });
    await until(() => said.message, 'the answer');
    assert.equal(said.ok, false);
    assert.match(said.message, why);
    await until(() => !r.rt.turns.has(sessionOf(r, 'planner').id), 'its turn to end');
  }
  assert.equal(r.child(), undefined);
});

test('a tool unticked for its parent is off for it: on Codex, which can’t turn one off, none starts', async () => {
  for (const [harness, patch, ok] of /** @type {const} */ ([
    ['codex', { tools: ['web.fetch'] }, false],
    ['codex', { tools: ['shell'], permissionMode: 'bypass' }, false],
    ['codex', { tools: ['shell'] }, true],
    ['kiro-cli', { tools: [] }, true],
    ['antigravity-cli', { tools: [] }, true],
  ])) {
    const r = roomOn('claude-code');
    r.rt.updatePersona(r.planner.id, patch);
    const said = start(r, 'Go', { harness });
    await until(() => said.message, 'the answer');
    assert.equal(said.ok, ok, `${harness} ${JSON.stringify(patch)}: ${said.message}`);
    if (ok) assert.deepEqual((await until(() => turnsOf(r, 'child')[0], 'its turn')).c.persona.tools, patch.tools);
  }
});

const CARDS = ['permission', 'toolask', 'proposal', 'hop', 'viewask'];
/** A child at work on `harness`. @param {string} harness @param {(r: any) => void} [before] */
async function atWork(harness, before = () => {}) {
  const r = roomOn('claude-code');
  before(r);
  let finish = () => {};
  r.play.child.push(
    () =>
      new Promise((done) => {
        finish = () => done(undefined);
      }),
  );
  start(r, 'Go', { harness });
  await until(() => turnsOf(r, 'child').length && !r.rt.turns.has(sessionOf(r, 'planner').id), 'it at work');
  const cards = () => Object.keys(r.store.state.threads).flatMap((id) => r.store.items(id).filter((/** @type {any} */ i) => CARDS.includes(i.kind)));
  const leave = () => {
    finish();
    return r.gone();
  };
  return { ...r, r, cards, leave, c: turnsOf(r, 'child')[0].c };
}

test('nobody is asked for it: what its harness leaves open goes back to its parent, as does a tool or an agent it lacks', async () => {
  const w = await atWork('codex');
  w.rt.createPersona({ handle: 'absent' });
  const id = childSession(w.r).id;
  // As Codex sends one: the command is in `detail` (codex-approval.mjs).
  const call = await w.rt.requestPermission(id, { tool: 'Bash', summary: 'run git push', detail: 'git push origin main' });
  assert.equal(call.allow, false);
  for (const said of [
    call,
    w.c.tools.ask_for_tool({ tool: 'agents.outside', why: 'x' }),
    w.c.tools.propose_agent({ handle: 'helper', description: 'd', instructions: 'i' }),
    w.rt.agentWake(id, 'absent', 'come'),
  ])
    assert.match(said.message, /Nobody is asked for a temporary agent\. .*say in your result what’s left/);
  assert.deepEqual(w.cards(), []);
  await w.leave();
});

test('it reads the folder its copy was made from, and what the person let its parent read, with no card', async () => {
  const w = await atWork('antigravity-cli');
  const read = (/** @type {string} */ file_path) => w.rt.requestPermission(childSession(w.r).id, { tool: 'Read', summary: 'read', input: { file_path } });
  assert.deepEqual(await read(join(w.folder, 'a.txt')), { allow: true });
  assert.equal((await read('/etc/hosts')).allow, false);
  await w.leave();
});

test('“Always allow” for it is saved in its parent’s folder, and in the copies at work now', async () => {
  const w = await atWork('claude-code');
  const local = (/** @type {string} */ dir) => join(dir, '.claude', 'settings.local.json');
  mkdirSync(join(w.folder, '.claude'), { recursive: true });
  writeFileSync(local(w.folder), '{}');
  const { child } = w.child();
  const it = { id: 'it_x', sessionId: childSession(w.r).id, always: { saves: 'Bash(npm test)', lines: [{ rule: 'Bash(npm test)' }] } };
  w.rt.permissionWaits.set(it.id, { resolve: () => {}, threadId: child.topicId, sessionId: it.sessionId });
  await allowAlways(w.rt, child.topicId, it, 'asked');
  w.rt.permissionWaits.delete(it.id); // the card is a stand-in, so nothing settled it
  for (const dir of [w.folder, child.place.dir]) assert.deepEqual(JSON.parse(readFileSync(local(dir), 'utf8')).permissions.allow, ['Bash(npm test)'], dir);
  await w.leave();
});
