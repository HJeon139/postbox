// #2880 with real processes: a stand-in agy that gives up and hangs is stopped by process group (SIGINT then SIGKILL),
// waits for its group to exit, keeps tracked leftovers visible, and leaves no hung process behind.

import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AdapterRegistry } from '../../server/adapters/adapter.mjs';
import { commandLeftovers } from '../../server/adapters/agy-leftovers.mjs';
import { AntigravityCliAdapter } from '../../server/adapters/antigravity-cli.mjs';
import { Runtime } from '../../server/runtime.mjs';
import { Store } from '../../server/store.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { sleep } from './child-room.mjs';

async function waitFor(ok, what, ms = 10_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = ok();
    if (v) return v;
    await sleep(10);
  }
  return assert.fail(`timed out waiting for ${what}`);
}

const AGY = fileURLToPath(new URL('../fixtures/antigravity-cli/agy-hang-standin.mjs', import.meta.url));
chmodSync(AGY, 0o755);

/** Every PID started in tests, cleaned up if anything fails. @type {Set<number>} */
const started = new Set();
const alive = (/** @type {number} */ pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
after(() => {
  for (const pid of started) if (alive(pid)) process.kill(pid, 'SIGKILL');
});

function room(giveUpWaitMs = 150) {
  const dir = tempDir('pb-agy-hang-');
  const store = new Store(null);
  const agy = new AntigravityCliAdapter({
    bin: AGY,
    workRoot: join(dir, 'work'),
    settingsFile: join(dir, 'settings.json'),
    version: '1.6.0',
    hookProbe: async () => true,
    giveUpWaitMs,
  });
  const config = /** @type {any} */ ({ origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0, workRoot: join(dir, 'work'), home: dir });
  const rt = new Runtime({ store, adapters: new AdapterRegistry().register(agy), config });
  const folder = tempDir('pb-agy-hang-project-');
  store.emit('project', { id: 'p1', name: 'P', folder });
  const gem = rt.createPersona({ handle: 'gem', backend: 'antigravity-cli', permissionMode: 'auto', tools: ['shell'] });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [gem.id] });
  const se = () => /** @type {any} */ (Object.values(store.state.sessions)[0]);
  const reply = () => store.items(t.id).findLast((i) => i.kind === 'agent' && i.sessionId === se().id);
  const run = async (/** @type {string} */ text, timeoutMs = 8000) => {
    rt.sendMessage(t.id, { text });
    await waitFor(() => rt.turns.size, 'its turn', timeoutMs);
    await waitFor(() => !rt.turns.size && !rt.exiting.size, 'its turn to end', timeoutMs);
    return reply();
  };
  return { dir, rt, store, gem, t, se, run };
}

test('#2880 real process: hung agy with a SIGINT-ignoring child and tool shell is stopped and leaves no process alive', async () => {
  const r = room(120);
  const pidFile = join(r.dir, 'child.pid');
  try {
    const it = await r.run(`mode:hang-with-child pidfile:${pidFile}`, 10_000);
    assert.equal(it?.status, 'failed');
    assert.match(it.error, /couldn’t reach the network or the model/);
    const [childPid, shellPid] = readFileSync(pidFile, 'utf8').trim().split(' ').map(Number);
    started.add(childPid);
    started.add(shellPid);
    assert.equal(alive(childPid), false, 'child in agy’s process group is gone before the turn fails');
    await waitFor(() => !alive(shellPid), 'detached tool shell under agy to exit', 2000);
  } finally {
    await r.rt.stopTurns({ graceMs: 100 });
    await r.store.close();
  }
});

test('#2880 real process: hung agy that writes a result on SIGINT uses its error', async () => {
  const r = room(120);
  try {
    const it = await r.run('mode:hang-with-result', 5000);
    assert.equal(it?.status, 'failed');
    assert.match(it.error, /agent executor error: request failed/);
  } finally {
    await r.rt.stopTurns({ graceMs: 100 });
    await r.store.close();
  }
});

test('#2880 real process: hung agy after a command left a background process still tracks the leftover job and cleans up its temp folder', async () => {
  const r = room(120);
  const pidFile = join(r.dir, 'left.pid');
  const groupsFile = join(r.dir, 'groups.dir');
  // A concurrent turn’s own commandLeftovers folder stays in tmpdir while this test runs.
  const other = commandLeftovers({ job() {} }, { list: async () => [] });
  try {
    const it = await r.run(`mode:hang-with-leftover pidfile:${pidFile} groupsfile:${groupsFile}`, 6000);
    assert.equal(it?.status, 'failed');
    assert.match(it.error, /couldn’t reach the network or the model/);
    const leftPid = Number(readFileSync(pidFile, 'utf8'));
    started.add(leftPid);
    const groupsDir = readFileSync(groupsFile, 'utf8').trim();
    assert.ok(groupsDir.startsWith(tmpdir()) && groupsDir !== other.env.POSTBOX_AGY_GROUPS, 'received its own groups folder');
    assert.equal(alive(leftPid), true, 'detached command process stays tracked as a kept job');
    assert.equal(r.se().jobs.length, 1);
    assert.equal(r.se().jobs[0].kept, true);
    assert.equal(existsSync(groupsDir), false, 'this stand-in’s postbox-agy-* temp folder was removed');
    assert.equal(existsSync(other.env.POSTBOX_AGY_GROUPS), true, 'concurrent turn’s folder was left untouched');
    await r.rt.stopJob(r.se().id, r.se().jobs[0].id);
    await waitFor(() => !alive(leftPid), 'kept job to end', 8000);
  } finally {
    await other.over();
    await r.rt.stopTurns({ graceMs: 100 });
    await r.store.close();
  }
});

test('#2880 real process: agy that gives up and exits, keeps retrying slowly, or continues after the step behaves normally', async () => {
  const r = room(120);
  try {
    const exited = await r.run('mode:giveup-exit', 5000);
    assert.equal(exited?.status, 'failed');
    assert.match(exited.error, /The model stopped this turn: agent executor error: gave up/);

    const retried = await r.run('mode:slow-retry', 5000);
    assert.equal(retried?.status, 'done');
    assert.match(retried.text, /Recovered\./);

    const continued = await r.run('mode:continue-after', 5000);
    assert.equal(continued?.status, 'done');
    assert.match(continued.text, /Continued\./);
  } finally {
    await r.rt.stopTurns({ graceMs: 100 });
    await r.store.close();
  }
});
