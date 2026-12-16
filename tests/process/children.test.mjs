// Temporary agents (#1614, server/children.mjs and child-close.mjs), through the runtime with a scripted backend and real
// git: one is started for a task, works in its own worktree, tells its parent once however it ends, and is gone.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { AdapterRegistry } from '../../server/adapters/adapter.mjs';
import { folderOf } from '../../server/adapters/folder.mjs';
import { sweepChildren } from '../../server/child-close.mjs';
import { Runtime } from '../../server/runtime.mjs';
import { Store } from '../../server/store.mjs';
import { tempDir } from '../temp-dirs.mjs';

const git = (/** @type {string} */ cwd, /** @type {string[]} */ ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
/** @param {() => any} ok @param {string} what */
async function until(ok, what) {
  for (let i = 0; i < 1000; i++) {
    const v = ok();
    if (v) return v;
    await sleep(5);
  }
  return assert.fail(`timed out waiting for ${what}`);
}

/** A room with @planner and @critic in a repository with uncommitted work. Each turn runs `play[handle]`, in order. */
function setup() {
  const folder = tempDir('pb-children-');
  git(folder, 'init', '-q', '-b', 'main');
  writeFileSync(join(folder, 'a.txt'), 'one\n');
  git(folder, 'add', '-A');
  git(folder, 'commit', '-q', '-m', 'first');
  writeFileSync(join(folder, 'a.txt'), 'one\ntwo\n');
  const store = new Store(null);
  const adapter = /** @type {any} */ ({
    name: 'mock',
    folderFor: async (/** @type {any} */ p, /** @type {any} */ project) => folderOf(p, project, tempDir('pb-children-work-')),
  });
  const config = { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0, workRoot: join(tempDir('pb-children-data-'), 'workspaces') };
  const rt = new Runtime({ store, adapters: new AdapterRegistry().register(adapter), config: /** @type {any} */ (config) });
  store.emit('project', { id: 'p1', name: 'P', folder });
  const [planner, critic] = ['planner', 'critic'].map((handle) => rt.createPersona({ handle }));
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [planner.id, critic.id] });
  /** @type {Record<string, ((c: any, m: any) => Promise<void>)[]>} what each agent’s next turns do; a child’s are under `child` */
  const play = { planner: [], critic: [], child: [] };
  /** @type {{ who: string, c: any, m: any }[]} */
  const turns = [];
  adapter.deliver = async (/** @type {any} */ _se, /** @type {any} */ m, /** @type {any} */ c) => {
    const who = c.persona.child ? 'child' : c.persona.handle;
    turns.push({ who, c, m });
    await (play[who].shift() ?? (async () => c.text('Fine.')))(c, m);
  };
  const people = () => Object.values(store.state.sessions).map((/** @type {any} */ s) => s.handle);
  const child = () => /** @type {any} */ (Object.values(store.state.personas).find((/** @type {any} */ p) => p.child));
  const line = () => store.items(t.id).find((/** @type {any} */ i) => i.variant === 'child');
  const gone = () => until(() => line() && !child() && line().state !== 'working', 'the child to leave');
  /** What @planner was given as results, from its turns. */
  const results = () =>
    turns
      .filter((x) => x.who === 'planner')
      .flatMap((x) => [JSON.stringify(x.m)])
      .filter((s) => /task you gave it/.test(s));
  return { rt, store, t, folder, play, turns, people, child, line, gone, results, planner };
}
/** @planner starts a child on `task` in its first turn, and says what the tool answered. */
function start(/** @type {any} */ r, task = 'Add a line to a.txt') {
  /** @type {any} */
  const said = {};
  r.play.planner.unshift(async (/** @type {any} */ c) => {
    Object.assign(said, await c.tools.start_agent({ task }));
    c.text('On it.');
  });
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  return said;
}

test('a child works from what its parent’s folder holds, in a worktree of its own, and its result wakes its parent once', async () => {
  const r = setup();
  /** @type {any} */
  let seen;
  r.play.child.push(async (c) => {
    seen = { folder: c.persona.folder, text: readFileSync(join(c.persona.folder, 'a.txt'), 'utf8'), people: r.people() };
    writeFileSync(join(c.persona.folder, 'a.txt'), `${seen.text}three\n`);
    c.text('Added a line.');
  });
  const said = start(r);
  await r.gone();
  assert.equal(said.ok, true);
  const name = r.line().handle;
  assert.match(said.message, new RegExp(`Started ${name} on it`));
  assert.match(name, /^[a-z]+-[a-z]+$/);
  assert.equal(seen.text, 'one\ntwo\n', 'uncommitted work included');
  assert.ok(seen.people.includes(name), 'it was in the room');
  assert.deepEqual(r.people(), ['planner', 'critic'], 'and has left it');
  await until(() => r.results().length === 1, 'the result');
  assert.match(r.results()[0], /finished the task you gave it/);
  assert.match(r.results()[0], /Added a line\./);
  assert.ok(r.results()[0].includes(`postbox/${name}`) && r.results()[0].includes('a.txt'));
  assert.equal(git(r.folder, 'show', `postbox/${name}:a.txt`), 'one\ntwo\nthree\n');
  assert.equal(readFileSync(join(r.folder, 'a.txt'), 'utf8'), 'one\ntwo\n', 'its parent’s folder is as it was');
  assert.equal(existsSync(seen.folder), false);
  assert.equal(r.line().state, 'done');
  await sleep(50);
  assert.equal(r.results().length, 1, 'once');
});

test('its parent is free while it works, and anyone in the room can @-mention it', async () => {
  const r = setup();
  let finish = () => {};
  const held = new Promise((done) => {
    finish = () => done(undefined);
  });
  r.play.child.push(async (c) => {
    await held;
    c.text('Done.');
  });
  start(r);
  const name = (await until(() => r.child(), 'the child')).handle;
  await until(() => r.turns.some((x) => x.who === 'child') && !r.rt.turns.has(Object.values(r.store.state.sessions)[0].id), 'its parent’s turn to end');
  r.rt.sendMessage(r.t.id, { text: '@planner are you there?' });
  await until(() => r.turns.filter((x) => x.who === 'planner').length === 2, 'its parent answers meanwhile');
  r.rt.sendMessage(r.t.id, { text: `@${name} hello` });
  const se = Object.values(r.store.state.sessions).find((/** @type {any} */ s) => s.handle === name);
  assert.equal(r.rt.delivery.waiting(se.id).length, 1, 'it reached the child');
  finish();
  await r.gone();
  assert.equal(r.turns.filter((x) => x.who === 'child').length, 1, 'its task is done, so what waited starts nothing');
  assert.ok(
    r.store.items(r.t.id).some((/** @type {any} */ i) => i.variant === 'child-gone'),
    'and whoever wrote it is told',
  );
});

test('a later mention tells its author that it has left, and whom to ask', async () => {
  const r = setup();
  start(r);
  await r.gone();
  const name = r.line().handle;
  r.play.critic.push(async (c) => c.text(`@${name} one more thing`));
  r.rt.sendMessage(r.t.id, { text: '@critic ask it' });
  const told = await until(() => r.turns.find((x) => x.who === 'critic' && JSON.stringify(x.m).includes('has left the room')), 'the author hears');
  assert.match(JSON.stringify(told.m), /Ask @planner, who started it/);
  const turns = () => r.turns.filter((x) => JSON.stringify(x.m).includes('has left the room, so')).length;
  r.play.critic.push(async (c) => c.text(`@${name} has left, so I’ll do it.`));
  r.play.planner.push(async (c) => c.text(`@${name} did it.`));
  r.rt.sendMessage(r.t.id, { text: '@critic and @planner, go on' });
  await sleep(60);
  assert.equal(turns(), 1, 'an agent is told once of each, and its parent, whom the result told, not at all');
  r.rt.sendMessage(r.t.id, { text: `@critic and @${name}, look` });
  assert.ok(
    r.store.items(r.t.id).some((/** @type {any} */ i) => i.variant === 'child-gone'),
    'so does the person',
  );
});

test('a child that fails, or that the person stops, tells its parent which', async () => {
  const failed = setup();
  failed.play.child.push(async () => {
    throw new Error('The model broke.');
  });
  start(failed);
  await failed.gone();
  await until(() => failed.results().length === 1, 'the failure');
  assert.match(failed.results()[0], /failed before it finished the task you gave it/);
  const stopped = setup();
  stopped.play.child.push((c) => new Promise((_, no) => c.signal.addEventListener('abort', () => no(c.signal.reason))));
  start(stopped);
  const persona = await until(() => stopped.child(), 'the child');
  const se = await until(
    () => Object.values(stopped.store.state.sessions).find((/** @type {any} */ s) => s.personaId === persona.id && stopped.rt.turns.has(s.id)),
    'its turn',
  );
  stopped.rt.stop(se.id, { by: 'you' });
  await stopped.gone();
  await until(() => stopped.results().length === 1, 'the stop');
  assert.match(stopped.results()[0], /The person stopped /);
  assert.equal(stopped.line().state, 'stopped');
});

test('Stop on its parent stops it, and wakes no one; Send now doesn’t', async () => {
  const r = setup();
  r.play.child.push((c) => new Promise((_, no) => c.signal.addEventListener('abort', () => no(c.signal.reason))));
  start(r);
  await until(() => r.turns.some((x) => x.who === 'child'), 'the child’s turn');
  const parent = /** @type {any} */ (Object.values(r.store.state.sessions).find((/** @type {any} */ s) => s.handle === 'planner'));
  await until(() => !r.rt.turns.has(parent.id), 'its parent’s turn to end');
  r.rt.stop(parent.id, { by: 'you', sendNow: true });
  await sleep(30);
  assert.ok(r.child(), 'Send now leaves it');
  r.rt.stop(parent.id, { by: 'you' });
  await r.gone();
  await sleep(50);
  assert.equal(r.results().length, 0);
});

test('a child can do no more than its parent, also after its parent is changed, and rules come with it', async () => {
  const r = setup();
  r.rt.updatePersona(r.planner.id, { permissionMode: 'bypass', tools: ['shell'], mcpOff: ['search'] });
  const parent = /** @type {any} */ (Object.values(r.store.state.sessions).find((/** @type {any} */ s) => s.handle === 'planner'));
  r.rt.sessions.update(parent.id, { rules: { allow: [], ask: [], deny: ['Bash(rm:*)'] } });
  let finish = () => {};
  r.play.child.push(async (c) => {
    await new Promise((done) => {
      finish = () => done(undefined);
    });
    c.text('Done.');
  });
  start(r);
  const child = await until(() => r.turns.find((x) => x.who === 'child'), 'its turn');
  assert.deepEqual([child.c.persona.permissionMode, child.c.persona.tools, child.c.persona.mcpOff], ['bypass', ['shell'], ['search']]);
  assert.ok(child.c.rules.deny.includes('Bash(rm:*)'));
  assert.ok(child.c.rules.deny.includes(`Edit(/${realpathSync.native(r.folder)}/**)`), 'and it can’t edit its parent’s folder');
  r.rt.updatePersona(r.planner.id, { tools: [], description: 'Plans' });
  assert.deepEqual(r.child().tools, []);
  assert.notEqual(r.child().description, 'Plans', 'only what it may do');
  finish();
  await r.gone();
});

test('three levels, and no fourth; a child isn’t done while one of its own is at work', async () => {
  const r = setup();
  /** @type {any[]} */
  const said = [];
  const deeper = async (/** @type {any} */ c) => {
    said.push(await c.tools.start_agent({ task: 'Go deeper' }));
    c.text('Handed on.');
  };
  r.play.child.push(deeper, deeper, deeper);
  start(r);
  await until(() => said.length === 3, 'three levels');
  assert.deepEqual(
    said.map((s) => s.ok),
    [true, true, false],
  );
  assert.match(said[2].message, /3 levels down/);
  await until(() => !r.child(), 'all of them to leave');
  await until(() => r.results().length === 1, 'the first one’s result');
  assert.deepEqual(r.people(), ['planner', 'critic']);
});

test('an empty task, and a turn stopped while the worktree is made, start nothing and leave nothing', async () => {
  const r = setup();
  /** @type {any} */
  let said;
  r.play.planner.push(async (c) => {
    said = await c.tools.start_agent({ task: '  ' });
    c.text('Hm.');
  });
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  await until(() => said, 'the refusal');
  assert.equal(said.ok, false);
  const s = setup();
  let late;
  s.play.planner.push(async (c) => {
    late = c.tools.start_agent({ task: 'Go' });
    await new Promise((_, no) => c.signal.addEventListener('abort', () => no(c.signal.reason)));
  });
  s.rt.sendMessage(s.t.id, { text: '@planner go' });
  await until(() => Boolean(late), 'the call');
  const parent = /** @type {any} */ (Object.values(s.store.state.sessions)[0]);
  s.rt.stop(parent.id, { by: 'you' });
  assert.equal((await late).ok, false);
  assert.equal(s.child(), undefined);
  assert.equal(git(s.folder, 'branch').trim(), '* main');
});

test('a child whose task ended as Postbox stopped closes at the next start, and one whose parent is gone closes too', async () => {
  const r = setup();
  start(r);
  const child = await until(() => r.child(), 'the child');
  const se = /** @type {any} */ (Object.values(r.store.state.sessions).find((/** @type {any} */ s) => s.personaId === child.id));
  r.rt.delivery.leaving.add(se.id); // as if Postbox stopped before it could close it
  await until(() => r.turns.some((x) => x.who === 'child') && !r.rt.turns.has(se.id), 'its turn to end');
  await sleep(30);
  assert.ok(r.child(), 'still here');
  r.rt.delivery.leaving.clear();
  sweepChildren(r.rt);
  await r.gone();
  await until(() => r.results().length === 1, 'its parent hears once');

  const o = setup();
  o.play.child.push((c) => new Promise((_, no) => c.signal.addEventListener('abort', () => no(c.signal.reason))));
  start(o);
  await until(() => o.turns.some((x) => x.who === 'child'), 'the child’s turn');
  const parent = /** @type {any} */ (Object.values(o.store.state.sessions).find((/** @type {any} */ s) => s.handle === 'planner'));
  await until(() => !o.rt.turns.has(parent.id), 'its parent’s turn to end');
  o.rt.deleteSession(parent.id);
  await until(() => !o.child(), 'the child to leave with its parent');
  assert.deepEqual(o.people(), ['critic']);
  assert.equal(git(o.folder, 'worktree', 'list').trim().split('\n').length, 1);
});
