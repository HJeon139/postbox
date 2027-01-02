// A real Runtime and the real host manager over a fake ssh whose attach exits 127 until the install has run, and then
// reaches tests/fake-daemon.mjs: a host with this Postbox’s token but not its version (#464-b2b). Nothing starts a
// process or opens a connection. Used by tests/remote-e2e-auto-install.test.mjs.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { ClaudeCodeAdapter } from '../server/adapters/claude-code.mjs';
import { createHostManager } from '../server/remote/hosts.mjs';
import { installCommand, tokenCommand, tokenFile } from '../server/remote/install.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import { createFakeDaemon, FAKE_TOKEN } from './fake-daemon.mjs';
import { fakeSsh } from './fake-ssh.mjs';
import { VERSION } from './remote-hosts-fixtures.mjs';
import { installs, NOT_INSTALLED } from './remote-hosts-update-fixtures.mjs';
import { tempDir } from './temp-dirs.mjs';

const never = () => {
  throw new Error('A remote turn used this computer’s processes.');
};

/**
 * A spawn whose attach exits 127 until an install has run, then reaches the daemon. runs: the install runs. fail: an
 * install’s exit and stderr, after which the version is still missing, as the older one is still there. held: the first
 * attach exits only once it settles.
 * @param {ReturnType<typeof createFakeDaemon>} d
 * @param {{ hang?: boolean, fail?: { code: number, stderr: string } | null, held?: Promise<void> | null }} [o]
 */
export function hostWithoutVersion(d, { hang = false, fail = null, held = null } = {}) {
  const ssh = fakeSsh({ daemon: d });
  const plain = fakeSsh({ script: (/** @type {any} */ child) => child.plan(child) });
  const t = { installed: false, runs: /** @type {any[]} */ ([]), dials: 0 };
  /** @type {import('../server/remote/ssh.mjs').SpawnLike} */
  const spawn = (program, args, options) => {
    const last = args.at(-1);
    const attach = last !== installCommand(VERSION) && last !== tokenCommand(VERSION);
    if (attach) t.dials++;
    if (attach && t.installed) return ssh.spawn(program, args, options);
    const child = /** @type {any} */ (plain.spawn(program, args, options));
    const wait = attach && t.dials === 1 ? held : null;
    if (attach) child.plan = (/** @type {any} */ c) => (wait ? wait.then(() => c.fail(127, NOT_INSTALLED)) : c.fail(127, NOT_INSTALLED));
    else if (last === tokenCommand(VERSION)) {
      child.plan = (/** @type {any} */ c) => {
        c.stdout.write(`${FAKE_TOKEN}\n`);
        c.exit(0);
      };
    } else {
      t.runs.push(child);
      child.plan = (/** @type {any} */ c) => {
        if (hang) return;
        if (fail) return c.fail(fail.code, fail.stderr);
        t.installed = true;
        installs(c);
      };
    }
    return child;
  };
  return Object.assign(t, { spawn });
}

/**
 * A Postbox with one Claude Code persona placed on a host that has this Postbox’s token but not its version. hang: the
 * install never ends, until Postbox closes; fail and held: hostWithoutVersion’s.
 * @param {{ hang?: boolean, fail?: { code: number, stderr: string } | null, held?: Promise<void> | null }} [o]
 */
export function postbox({ hang = false, fail = null, held = null } = {}) {
  const d = createFakeDaemon({ autoEnd: false });
  const host = hostWithoutVersion(d, { hang, fail, held });
  const dataDir = tempDir('pbe-auto-');
  const store = new Store(null);
  const claude = new ClaudeCodeAdapter({ bin: 'claude', workRoot: '/tmp/pb-remote-never', spawnImpl: never, kill: never, listProcesses: async () => never() });
  /** @type {Runtime} */
  let rt;
  const hosts = createHostManager({ getHost: (id) => rt.s.hosts?.[id] ?? null, dataDir, version: VERSION, spawn: host.spawn, delay: () => 5 });
  rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register(claude),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0, build: { version: VERSION } },
    hosts,
  });
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const h = rt.addHost({ name: 'host.example.com' });
  mkdirSync(join(dataDir, 'remote-tokens'), { recursive: true, mode: 0o700 });
  writeFileSync(tokenFile(dataDir, h.id), `${FAKE_TOKEN}\n`, { mode: 0o600 });
  const p = rt.createPersona({ handle: 'coder', backend: 'claude-code', remote: { hostId: h.id } });
  store.emit('persona', { ...rt.persona(p.id), permissionMode: 'ask' });
  const thread = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [p.id] });
  const done = async () => {
    await rt.stopTurns({ graceMs: 50 });
    hosts.close();
  };
  return { rt, store, d, host, hosts, hostId: h.id, threadId: thread.id, dataDir, done };
}
