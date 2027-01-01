// A room whose agent can start temporary ones, for the tests of them (#1614): a scripted backend and a real repository.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AdapterRegistry } from '../../server/adapters/adapter.mjs';
import { folderOf } from '../../server/adapters/folder.mjs';
import { Runtime } from '../../server/runtime.mjs';
import { Store } from '../../server/store.mjs';
import { plainTurn } from '../plain-turn.mjs';
import { tempDir } from '../temp-dirs.mjs';

export const git = (/** @type {string} */ cwd, /** @type {string[]} */ ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });
export const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
/**
 * Waits until ok() holds. Starting agents runs many git commands, slow on a busy computer, so the limit is well past what
 * they take. @param {() => any} ok @param {string} what
 */
export async function until(ok, what) {
  const end = Date.now() + 30_000;
  while (Date.now() < end) {
    const v = ok();
    if (v) return v;
    await sleep(5);
  }
  return assert.fail(`timed out waiting for ${what}`);
}

/**
 * A room with @planner and @critic in a repository with uncommitted work. Each turn runs `play[handle]`, in order.
 * harnesses: stand-ins for real ones, each scripted the same, with its real capabilities; the first is @planner’s and @critic’s.
 * hosts: a host manager, for a room whose agents reach hosts (tests/remote-stand-in-host.mjs).
 * @param {{ harnesses?: Record<string, any>, hosts?: any }} [o]
 */
export function setup({ harnesses = {}, hosts } = {}) {
  const folder = tempDir('pb-children-');
  git(folder, 'init', '-q', '-b', 'main');
  writeFileSync(join(folder, 'a.txt'), 'one\n');
  git(folder, 'add', '-A');
  git(folder, 'commit', '-q', '-m', 'first');
  writeFileSync(join(folder, 'a.txt'), 'one\ntwo\n');
  const store = new Store(null);
  const adapter = /** @type {any} */ ({
    name: 'mock',
    // As Claude Code’s: a resumed agent is told when Postbox’s tools changed (server/tools-changed.mjs).
    toolsReload: 'Load them again before you use them.',
    folderFor: async (/** @type {any} */ p, /** @type {any} */ project) => folderOf(p, project, tempDir('pb-children-work-')),
  });
  const config = { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0, workRoot: join(tempDir('pb-children-data-'), 'workspaces') };
  const registry = new AdapterRegistry().register(adapter);
  const standIns = Object.entries(harnesses).map(([name, capabilities]) => ({ ...adapter, name, capabilities }));
  for (const a of standIns) registry.register(a);
  const home = tempDir('pb-children-home-');
  const rt = new Runtime({ store, adapters: registry, config: /** @type {any} */ ({ ...config, home }), hosts });
  store.emit('project', { id: 'p1', name: 'P', folder });
  const [planner, critic] = ['planner', 'critic'].map((handle) =>
    rt.createPersona({ handle, backend: standIns[0]?.name ?? 'mock', tools: ['shell', 'web.fetch'] }),
  );
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [planner.id, critic.id] });
  /** @type {Record<string, ((c: any, m: any) => Promise<void>)[]>} what each agent’s next turns do; a child’s are under `child` */
  const play = { planner: [], critic: [], child: [] };
  /** @type {{ who: string, c: any, m: any }[]} */
  const turns = [];
  adapter.deliver = async (/** @type {any} */ se, /** @type {any} */ m, /** @type {any} */ c) => {
    const who = c.persona.child ? 'child' : c.persona.handle;
    turns.push({ who, c, m });
    await (play[who].shift() ?? plainTurn(rt, se.id, m, 'Fine.'))(c, m);
  };
  for (const a of standIns) a.deliver = adapter.deliver;
  const people = () => Object.values(store.state.sessions).map((/** @type {any} */ s) => s.handle);
  const child = () => /** @type {any} */ (Object.values(store.state.personas).find((/** @type {any} */ p) => p.child));
  const line = () =>
    Object.keys(store.state.threads)
      .flatMap((id) => store.items(id))
      .find((/** @type {any} */ i) => i.variant === 'child');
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
export function start(/** @type {any} */ r, task = 'Add a line to a.txt', /** @type {any} */ more = {}) {
  /** @type {any} */
  const said = {};
  r.play.planner.unshift(async (/** @type {any} */ c) => {
    Object.assign(said, await c.tools.start_agent({ task, ...more }));
    c.text('On it.');
  });
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  return said;
}

/** @param {any} r @param {string} who */
export const sessionOf = (r, who) => /** @type {any} */ (Object.values(r.store.state.sessions).find((/** @type {any} */ s) => s.handle === who));
export const childSession = (/** @type {any} */ r) => sessionOf(r, r.child().handle);
export const turnsOf = (/** @type {any} */ r, /** @type {string} */ who) => r.turns.filter((/** @type {any} */ x) => x.who === who);
/** The child has ended its first turn, and is still here a moment later. */
export async function waits(/** @type {any} */ r) {
  await until(() => turnsOf(r, 'child').length && r.child() && !r.rt.turns.has(childSession(r).id), 'its turn to end');
  await sleep(60);
  assert.ok(r.child() && !r.rt.delivery.leaving.has(childSession(r).id), 'it is still here, and not leaving');
}
export const parentIdle = (/** @type {any} */ r) => until(() => !r.rt.turns.has(sessionOf(r, 'planner').id), 'its parent’s turn to end');
/** What its parent was told of its waiting, in its inbox. */
export const told = (/** @type {any} */ r) =>
  r.rt.delivery.inbox(sessionOf(r, 'planner').id).filter((/** @type {any} */ e) => e.source === 'notice' && /waits for/.test(e.text ?? ''));
