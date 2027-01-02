// A room with a Codex agent whose app-server plays a recording (tests/fixtures/codex-app-server/background-terminal.jsonl):
// its first turn ends with a command of its own still running (#1614). For tests/codex-live.test.mjs.

import { readFileSync } from 'node:fs';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { CodexAdapter } from '../server/adapters/codex.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { fakeAppServer } from './codex-fixture.mjs';
import { until } from './live-process-room.mjs';
import { tempDir } from './temp-dirs.mjs';

const LINES = readFileSync(new URL('fixtures/codex-app-server/background-terminal.jsonl', import.meta.url), 'utf8')
  .trim()
  .split('\n');
const NOTES = LINES.filter((l) => JSON.parse(l).method);
const [FIRST_END, SECOND_END] = NOTES.flatMap((l, i) => (JSON.parse(l).method === 'turn/completed' ? [i + 1] : []));
export const FIRST = NOTES.slice(0, FIRST_END);
export const SECOND = NOTES.slice(FIRST_END, SECOND_END);
export const JOB_END = NOTES.slice(SECOND_END);
export const UNHEARD = readFileSync(new URL('fixtures/codex-app-server/ended-unheard.jsonl', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .filter((l) => JSON.parse(l).method);
export const JOB = 'exec-1';

/**
 * App-servers for the room: the first plays the recording’s turns, the second turn only as far as its start when
 * `secondWaits`, and later ones answer at once. The command’s shell is process 700, in a group of its own.
 * @param {boolean} secondWaits @param {string[]} [opening]  the first turn’s lines
 * @param {{ pid: number, command: string }[]} [shells]  the tool shells ps lists under the first app-server
 */
function appServers(secondWaits, opening = FIRST, shells = [{ pid: 700, command: '/bin/sh ./j.sh' }]) {
  const servers = /** @type {any[]} */ ([]);
  const killed = /** @type {any[]} */ ([]);
  const spawnImpl = () => {
    const seen = /** @type {any[]} */ ([]);
    const first = servers.length === 0;
    let turns = 0;
    const child = /** @type {any} */ (
      fakeAppServer(seen, {
        hold: first,
        beforeStarted: (/** @type {any} */ c, /** @type {() => void} */ answer) => {
          answer();
          if (!first) return;
          const play = [opening, secondWaits ? SECOND.slice(0, 1) : SECOND][turns++] ?? [];
          for (const l of play) c.stdout.write(`${l}\n`);
        },
      })
    );
    child.pid = 515_100 + servers.length; // made up, and never signalled for real (kill below)
    child.say = (/** @type {string[]} */ lines) => child.stdout.write(`${lines.join('\n')}\n`);
    child.seen = seen;
    servers.push(child);
    return child;
  };
  const kill = (/** @type {number} */ pid, /** @type {string | number} */ sig) => {
    const child = servers.find((c) => c.pid === Math.abs(pid));
    if (sig === 0) {
      if (!child || (child.ended && !child.lingers)) throw Object.assign(new Error('no such process'), { code: 'ESRCH' });
      return true;
    }
    killed.push([pid, sig]);
    if (child && !child.ended) {
      child.ended = true;
      setImmediate(() => {
        child.stdin.destroy();
        child.emit('exit', null, sig);
        child.emit('close', null, sig);
      });
    }
    return true;
  };
  const listProcesses = async () =>
    servers[0] && !servers[0].ended
      ? [
          { pid: servers[0].pid, ppid: 1, pgid: servers[0].pid, command: 'codex app-server' },
          ...shells.map((s) => ({ ...s, ppid: servers[0].pid, pgid: s.pid, leads: true })),
        ]
      : [{ pid: 700, ppid: 1, pgid: 700, command: '/bin/sh ./j.sh', leads: true }];
  return { servers, killed, spawnImpl: /** @type {any} */ (spawnImpl), kill: /** @type {any} */ (kill), listProcesses };
}

/**
 * A room with @gpt on Codex, on those app-servers.
 * @param {{ secondWaits?: boolean, opening?: string[], shells?: { pid: number, command: string }[] }} [o]
 */
export function room({ secondWaits = false, opening = undefined, shells = undefined } = {}) {
  const { servers, killed, spawnImpl, kill, listProcesses } = appServers(secondWaits, opening, shells);
  const store = new Store(null);
  const adapter = new CodexAdapter({
    workRoot: tempDir('pb-codex-live-'),
    spawnImpl: /** @type {any} */ (spawnImpl),
    kill: /** @type {any} */ (kill),
    listProcesses,
  });
  const rt = new Runtime({
    store,
    signalProcess: kill,
    listProcesses,
    adapters: new AdapterRegistry().register(adapter),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  store.emit('project', { id: 'p1', name: 'P', folder: tempDir('pb-codex-live-project-') });
  const persona = rt.createPersona({ handle: 'gpt', backend: 'codex', tools: ['shell', 'web.fetch'] });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [persona.id] });
  const [se] = arrange.sessionsIn(rt, t.id);
  const now = () => store.state.sessions[se.id];
  const starts = (/** @type {any} */ c) => c.seen.filter((/** @type {any} */ m) => m.method === 'turn/start');
  return { rt, store, persona, t, se, servers, killed, now, starts };
}

/** The room once its first turn has ended with its command running. @param {Parameters<typeof room>[0]} [o] */
export async function leftRunning(o) {
  const r = room(o);
  r.rt.sendMessage(r.t.id, { text: '@gpt run ./j.sh in the background' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && !r.rt.turns.has(r.se.id), 'the first turn ended, its app-server running on');
  return r;
}
