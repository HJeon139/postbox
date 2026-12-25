// What an Antigravity command leaves running (#1606), with real processes: a stand-in agy runs the command, and Postbox
// finds what stays, shows it as a job, and ends it when its agent goes.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AdapterRegistry } from '../../server/adapters/adapter.mjs';
import { AntigravityCliAdapter } from '../../server/adapters/antigravity-cli.mjs';
import { endLeft } from '../../server/kept-jobs.mjs';
import { Runtime } from '../../server/runtime.mjs';
import { Store } from '../../server/store.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { setup, start, until } from './child-room.mjs';

const AGY = fileURLToPath(new URL('../fixtures/antigravity-cli/agy-runs.mjs', import.meta.url));
/** Every process a test started and left, by id. @type {Set<number>} */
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

/** An Antigravity agent in a room, over the stand-in. say: one message, and the id of what its command left, if anything. */
function room(permissionMode = 'auto') {
  const dir = tempDir('pb-agy-left-');
  const store = new Store(null);
  const agy = new AntigravityCliAdapter({
    bin: AGY,
    workRoot: join(dir, 'work'),
    settingsFile: join(dir, 'settings.json'),
    version: '1.6.0',
    hookProbe: async () => true,
  });
  const config = /** @type {any} */ ({ origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0, workRoot: join(dir, 'work'), home: dir });
  const rt = new Runtime({ store, adapters: new AdapterRegistry().register(agy), config });
  const folder = tempDir('pb-agy-left-project-');
  store.emit('project', { id: 'p1', name: 'P', folder });
  // In Auto, and in Run everything with Web off, the hook runs and adds the line that writes a command’s group down.
  const gem = rt.createPersona({ handle: 'gem', backend: 'antigravity-cli', permissionMode, tools: ['shell'] });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [gem.id] });
  const se = () => /** @type {any} */ (Object.values(store.state.sessions)[0]);
  const note = join(dir, 'pid');
  const say = async (/** @type {string} */ command) => {
    rt.sendMessage(t.id, { text: `run: ${command}` });
    await until(() => rt.turns.size, 'its turn');
    await until(() => !rt.turns.size && !rt.exiting.size, 'its turn to end');
    const pid = existsSync(note) ? Number(readFileSync(note, 'utf8')) : null;
    if (pid) started.add(pid);
    return pid;
  };
  return { rt, store, gem, t, se, say, left: `nohup sleep 300 > /dev/null 2>&1 & echo $! > '${note}'` };
}

test('what a command left running is a job you can see, the agent hears of it, and it ends when the agent is deleted', async () => {
  const r = room();
  const pid = /** @type {number} */ (await r.say(r.left));
  assert.ok(pid && alive(pid), 'it runs on after the turn');
  const [job, ...more] = r.se().jobs;
  assert.deepEqual(more, []);
  assert.equal(job.kept, true);
  assert.ok(job.command.startsWith('nohup sleep 300'), job.command);
  assert.match(r.se().context.join('\n'), /is still running: a command of yours left it running in the background/);
  r.rt.deletePersona(r.gem.id);
  await until(() => !alive(pid), 'it to end with its agent');
  await r.store.close();
});

test('in Run everything too, what a command left is a job', async () => {
  const r = room('bypass');
  const pid = /** @type {number} */ (await r.say(r.left));
  assert.ok(pid && alive(pid), 'it runs on after the turn');
  assert.equal(r.se().jobs.length, 1);
  await r.rt.stopJob(r.se().id, r.se().jobs[0].id);
  await until(() => !alive(pid), 'it to end');
  await r.store.close();
});

test('what a command left wakes its agent once when it ends, and its Stop wakes no one (#1614)', async () => {
  const r = room();
  const note = join(tempDir('pb-agy-left-end-'), 'pid');
  await r.say(`nohup sleep 2 > /dev/null 2>&1 & echo $! > '${note}'`);
  const pid = Number(readFileSync(note, 'utf8'));
  started.add(pid);
  assert.match(r.se().context.join('\n'), /You’re woken once when it ends/);
  const first = r.se().jobs[0].id;
  await until(() => !alive(pid), 'it to end');
  await r.rt.pollKept();
  assert.deepEqual(r.se().jobs ?? [], []);
  // Its note that it still runs is taken back, so the turn its end starts doesn’t read both.
  const notes = r.se().context ?? [];
  assert.equal(
    notes.some((/** @type {string} */ x) => x.includes(`job ${first} (`) && x.includes('is still running')),
    false,
  );
  // Its end goes to the agent as a check, which starts a turn: no waiting for the person or a timed wake.
  await until(() => r.rt.turns.size, 'the turn its end starts');
  await until(() => !r.rt.turns.size && !r.rt.exiting.size, 'that turn to end');
  const sent = JSON.stringify(r.store.state).split('Background job ended').length - 1;
  assert.equal(sent, 1, 'its end was sent once, as a check');

  const s = room();
  const left = /** @type {number} */ (await s.say(s.left));
  await s.rt.stopJob(s.se().id, s.se().jobs[0].id);
  await until(() => !alive(left), 'it to end');
  await s.rt.pollKept();
  assert.equal(JSON.stringify(s.store.state).includes('Background job ended'), false, 'a job the person stopped wakes no one');
  await r.store.close();
  await s.store.close();
});

/** The notes a job’s end left for the agent's next turn. @param {any} r @param {string} id */
const endNotes = (r, id) => (r.se().context ?? []).filter((/** @type {string} */ x) => x.includes(`job ${id} (`) && !x.includes('is still running')).length;

/** The stopped-work wake waiting in a session’s inbox, if any. @param {any} r */
const stoppedWake = (r) => r.rt.delivery.inbox(r.se().id).find((/** @type {any} */ e) => e.state === 'waiting' && e.message?.stoppedJobs);

test('one stopped as its agent leaves wakes no one, and a shutdown or a restart wakes its agent once after the start (#1614)', async () => {
  const leaving = room();
  const a = /** @type {number} */ (await leaving.say(leaving.left));
  await endLeft(leaving.rt, leaving.se().id);
  await until(() => !alive(a), 'it to end');
  await leaving.rt.pollKept();
  assert.equal(stoppedWake(leaving), undefined);
  assert.equal(JSON.stringify(leaving.store.state).includes('Background job ended'), false, 'a job stopped as its agent leaves wakes no one');

  const shut = room();
  const b = /** @type {number} */ (await shut.say(shut.left));
  const job = shut.se().jobs[0].id;
  shut.rt.running.close(); // Postbox is shutting down (turn-stop.mjs, stopTurns)
  await shut.rt.stopKeptJobs(Object.keys(shut.store.state.sessions), 'Postbox stopped it as it shut down.');
  // Gone before the shutdown goes on: started with `&`, it ignores SIGINT, and Postbox would exit before the SIGKILL.
  assert.equal(alive(b), false, 'it ended before Postbox went on shutting down');
  assert.deepEqual(stoppedWake(shut)?.message.stoppedJobs, [job], 'the agent promised a wake hears it was stopped');
  assert.match(stoppedWake(shut).message.text, /Postbox shut down while your background work ran/);
  assert.equal(endNotes(shut, job), 0, 'the wake is its one word of it, with no note beside it');

  // One that ended by itself since the last poll, just before the shutdown: its end, with its wake, not a stop.
  const done = room();
  const dnote = join(tempDir('pb-agy-left-done-'), 'pid');
  await done.say(`nohup sleep 1 > /dev/null 2>&1 & echo $! > '${dnote}'`);
  const d = Number(readFileSync(dnote, 'utf8'));
  started.add(d);
  await until(() => !alive(d), 'it to end by itself');
  done.rt.running.close();
  await done.rt.stopKeptJobs(Object.keys(done.store.state.sessions), 'Postbox stopped it as it shut down.');
  assert.equal(stoppedWake(done), undefined, 'not told it was stopped');
  assert.ok(
    done.rt.delivery.inbox(done.se().id).some((/** @type {any} */ e) => e.state === 'waiting' && e.message?.text?.includes('has ended')),
    'woken to hear it ended',
  );

  const crashed = room();
  const c = /** @type {number} */ (await crashed.say(crashed.left));
  const crashedJob = crashed.se().jobs[0].id;
  crashed.rt.expireStaleJobs(); // a start after a crash: the job may still run, and Postbox no longer follows it
  assert.deepEqual(stoppedWake(crashed)?.message.stoppedJobs, [crashedJob]);
  assert.match(stoppedWake(crashed).message.text, /may still be running/);
  assert.equal(endNotes(crashed, crashedJob), 0, 'the wake is its one word of it, with no note beside it');
  assert.ok(alive(c));
  process.kill(c, 'SIGKILL');
  await Promise.all([leaving.store.close(), shut.store.close(), done.store.close(), crashed.store.close()]);
});

test('its Stop ends it, and it leaves the list', async () => {
  const r = room();
  const pid = /** @type {number} */ (await r.say(r.left));
  await r.rt.stopJob(r.se().id, r.se().jobs[0].id);
  await until(() => !alive(pid), 'it to end');
  assert.deepEqual(r.se().jobs, []);
  await r.store.close();
});

test('a command that leaves nothing is no job, and the folder its group was written in goes', async () => {
  const before = new Set(readdirSync(tmpdir()).filter((n) => n.startsWith('postbox-agy-')));
  const r = room();
  await r.say('echo hello');
  assert.deepEqual(r.se().jobs ?? [], []);
  assert.deepEqual(
    readdirSync(tmpdir()).filter((n) => n.startsWith('postbox-agy-') && !before.has(n)),
    [],
  );
  await r.store.close();
});

test('a temporary agent’s ends before its folder goes', async () => {
  const r = setup();
  /** @type {any} */
  let seen;
  r.play.child.push(async (c) => {
    // Left in its shell’s group with the shell gone, as a command leaves one; it ignores the first signal.
    const shell = spawn('/bin/sh', ['-c', '(trap "" INT; exec sleep 300) > /dev/null 2>&1 & echo $!'], {
      cwd: c.persona.folder,
      detached: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const pid = Number(await new Promise((r) => shell.stdout.once('data', r)));
    started.add(pid);
    await until(() => shell.exitCode !== null, 'the shell to go');
    seen = { pid, folder: c.persona.folder, goneFirst: null };
    const watch = setInterval(() => {
      if (seen.goneFirst === null && !alive(seen.pid)) seen.goneFirst = existsSync(seen.folder);
      if (!existsSync(seen.folder)) clearInterval(watch);
    }, 5);
    watch.unref();
    c.job({ id: 'left-1', toolUseId: 'x', label: 'sleep', command: 'sleep 300', state: 'running' });
    c.job({ id: 'left-1', kept: true, left: true, groups: [{ pgid: shell.pid, command: null }] });
    c.text('Done.');
  });
  start(r);
  await r.gone();
  assert.ok(!alive(seen.pid));
  assert.equal(seen.goneFirst, true, 'the process went while its folder was still there');
  assert.ok(!existsSync(seen.folder));
});
