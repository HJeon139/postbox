// A child may do no more than its parent, also after the person takes something from the parent in this conversation
// (#1614, found in review of #2375): its running work is asked about as its parent’s is (server/narrow-save.mjs), and the
// copy of the folder’s saved rules in its worktree follows them.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setup, start, until } from './child-room.mjs';

/** A context as Claude Code’s arguments carry it, for the parts these saves change. @param {any} ctx */
const args = (ctx) => ['--settings', JSON.stringify({ permissions: ctx.rules }), ...ctx.addDirs.flatMap((/** @type {string} */ d) => ['--add-dir', d])];

/** A child, and one of its own, each at work in a process that runs on past its turn; their parent has none. */
async function atWork() {
  const r = setup();
  Object.assign(r.rt, { readsRules: () => true });
  const parent = /** @type {any} */ (Object.values(r.store.state.sessions).find((/** @type {any} */ s) => s.handle === 'planner'));
  r.rt.sessions.update(parent.id, { rules: { allow: ['Bash(ls)'], ask: [], deny: [] }, addDirs: [tmpdir()] });
  // Its process goes with its turn, as a stopped one does.
  const held = (/** @type {any} */ c) =>
    new Promise((_, no) =>
      c.signal.addEventListener('abort', () => {
        const se = Object.values(r.store.state.sessions).find((/** @type {any} */ s) => s.personaId === c.persona.id);
        const execution = se && r.rt.running.executionOf(se.id);
        r.rt.running.closeExecution(se?.id, execution);
        execution?.exit();
        no(c.signal.reason);
      }),
    );
  r.play.child.push(async (c) => {
    await c.tools.start_agent({ task: 'Go deeper' });
    await held(c);
  }, held);
  start(r);
  await until(() => r.turns.filter((x) => x.who === 'child').length === 2 && !r.rt.turns.has(parent.id), 'both at work, their parent done');
  const inside = r.turns.filter((x) => x.who === 'child').map((x) => x.c);
  const kids = Object.values(r.store.state.sessions).filter((/** @type {any} */ s) => r.store.state.personas[s.personaId].child);
  for (const se of kids) {
    const execution = r.rt.running.executionOf(se.id) ?? r.rt.running.openExecution(se.id);
    execution.outlived = true;
    const mine = inside.find((c) => c.persona.id === se.personaId);
    execution.control.grant = (/** @type {any} */ _se, /** @type {any[]} */ ...ctxs) => ({ now: args(mine), next: ctxs.map(args) });
  }
  return { ...r, parent, kids };
}
const refusal = (/** @type {Promise<unknown>} */ save) =>
  save.then(
    () => null,
    (e) => e,
  );

test('a rule or a folder taken from an agent asks about each child’s running work first, and changes nothing until confirmed', async () => {
  const r = await atWork();
  const saves = {
    'a rule denied': () => r.rt.changePermissionRule({ sessionId: r.parent.id, behavior: 'deny', rule: 'Bash(git push:*)', where: 'conversation' }),
    'a rule no longer allowed': () =>
      r.rt.changePermissionRule({ sessionId: r.parent.id, behavior: 'allow', rule: 'Bash(ls)', where: 'conversation', remove: true }),
    'a folder removed': () => r.rt.changePermissionFolder({ sessionId: r.parent.id, path: tmpdir(), remove: true }),
  };
  const before = structuredClone(r.store.state.sessions[r.parent.id]);
  // The panel answers only for an agent that reads rules; what this room runs its turns with is scripted either way.
  const target = r.rt.panelTarget.bind(r.rt);
  r.rt.panelTarget = async (/** @type {any} */ who) => {
    const found = await target(who);
    return { ...found, persona: { ...found.persona, backend: 'claude-code' } };
  };
  for (const [what, save] of Object.entries(saves)) {
    const e = await refusal(save());
    assert.equal(e?.code, 'narrows', what);
    for (const se of r.kids) assert.ok(e.userMessage.includes(`@${se.handle}’s running work`), `${what}: ${e.userMessage}`);
  }
  const { rules, addDirs } = r.store.state.sessions[r.parent.id];
  assert.deepEqual([rules, addDirs], [before.rules, before.addDirs], 'nothing saved');
  await r.rt.changePermissionRule({ sessionId: r.parent.id, behavior: 'deny', rule: 'Bash(git push:*)', where: 'conversation', confirmStop: true });
  // Only their permission changed: each goes on with its task, told why its work stopped, and finishes it.
  await until(() => r.results().length === 1, 'the result');
  for (const se of r.kids) {
    const told = r.turns.filter((x) => x.c.persona.id === se.personaId && JSON.stringify(x.m).includes('changed what you may do'));
    assert.equal(told.length, 1, se.handle);
  }
  assert.match(r.results()[0], new RegExp(`"${r.kids[0].handle} finished the task you gave it`));
});

test('taken from an agent whose own work runs too, it leaves the children it started to go on', async () => {
  const r = await atWork();
  r.play.planner.push((c) => new Promise((_, no) => c.signal.addEventListener('abort', () => no(c.signal.reason))));
  r.rt.sendMessage(r.t.id, { text: '@planner run the tests' });
  await until(() => r.rt.turns.has(r.parent.id), 'its parent at work');
  const execution = r.rt.running.openExecution(r.parent.id);
  execution.outlived = true;
  execution.control.grant = (/** @type {any} */ _se, /** @type {any[]} */ ...ctxs) => ({ now: args(ctxs[0]), next: ctxs.map(args) });
  const change = { sessionId: r.parent.id, path: tmpdir(), remove: true };
  const e = await refusal(r.rt.changePermissionFolder(change));
  assert.match(e.userMessage, /@planner’s running work/);
  const after = r.rt.changePermissionFolder({ ...change, confirmStop: true });
  r.rt.running.closeExecution(r.parent.id, execution);
  execution.exit();
  await after;
  await until(() => r.results().length === 1, 'the result');
  assert.match(r.results()[0], new RegExp(`"${r.kids[0].handle} finished the task you gave it`));
});

test('a rule saved for the folder reaches the copy in each child’s worktree, and theirs', async () => {
  const r = await atWork();
  const local = (/** @type {string} */ dir) => join(dir, '.claude', 'settings.local.json');
  mkdirSync(join(r.folder, '.claude'));
  writeFileSync(local(r.folder), '{}');
  r.rt.panelTarget = async () => ({ se: r.parent, persona: { ...r.planner, backend: 'claude-code' }, folder: r.folder });
  const change = { sessionId: r.parent.id, behavior: 'deny', rule: 'Bash(git push:*)', where: 'local' };
  await r.rt.changePermissionRule(change);
  const folders = [r.folder, ...r.kids.map((se) => r.store.state.personas[se.personaId].child.place.dir)];
  assert.equal(folders.length, 3);
  const denied = () => folders.map((dir) => existsSync(local(dir)) && (JSON.parse(readFileSync(local(dir), 'utf8')).permissions?.deny ?? []));
  assert.deepEqual(denied(), [['Bash(git push:*)'], ['Bash(git push:*)'], ['Bash(git push:*)']]);
  await r.rt.changePermissionRule({ ...change, remove: true });
  assert.deepEqual(denied(), [[], [], []]);
  r.rt.stop(r.parent.id, { by: 'you' });
  await until(() => !r.child(), 'both to leave');
});

test('whether its requested writes run without a card is its parent’s setting, now and after a change', async () => {
  const r = setup();
  r.rt.updatePersona(r.planner.id, { allowRequested: true });
  r.play.child.push((c) => new Promise((_, no) => c.signal.addEventListener('abort', () => no(c.signal.reason))));
  start(r);
  const child = await until(() => r.turns.find((x) => x.who === 'child'), 'its turn');
  assert.equal(child.c.persona.allowRequested, true);
  r.rt.updatePersona(r.planner.id, { allowRequested: false });
  assert.equal(r.child().allowRequested, false);
  r.rt.stop(Object.values(r.store.state.sessions)[0].id, { by: 'you' });
  await r.gone();
});
