// A room whose agent can start temporary ones, for the tests of them (#1614): a scripted backend and a real repository.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AdapterRegistry } from '../../server/adapters/adapter.mjs';
import { folderOf } from '../../server/adapters/folder.mjs';
import { Runtime } from '../../server/runtime.mjs';
import { Store } from '../../server/store.mjs';
import { tempDir } from '../temp-dirs.mjs';

export const git = (/** @type {string} */ cwd, /** @type {string[]} */ ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });
export const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
/** @param {() => any} ok @param {string} what */
export async function until(ok, what) {
  for (let i = 0; i < 1000; i++) {
    const v = ok();
    if (v) return v;
    await sleep(5);
  }
  return assert.fail(`timed out waiting for ${what}`);
}

/** A room with @planner and @critic in a repository with uncommitted work. Each turn runs `play[handle]`, in order. */
export function setup() {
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
export function start(/** @type {any} */ r, task = 'Add a line to a.txt') {
  /** @type {any} */
  const said = {};
  r.play.planner.unshift(async (/** @type {any} */ c) => {
    Object.assign(said, await c.tools.start_agent({ task }));
    c.text('On it.');
  });
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  return said;
}
