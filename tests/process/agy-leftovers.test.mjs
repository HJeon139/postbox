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
import { ownFolderFor } from '../../server/adapters/agent-own-folder.mjs';
import { AntigravityCliAdapter } from '../../server/adapters/antigravity-cli.mjs';
import { turnFacts } from '../../server/adapters/guide.mjs';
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
  const say = async (/** @type {string} */ command, late = 0) => {
    rt.sendMessage(t.id, { text: `late:${late}\nrun: ${command}` });
    await until(() => rt.turns.size, 'its turn');
    await until(() => !rt.turns.size && !rt.exiting.size, 'its turn to end');
    const pid = existsSync(note) ? Number(readFileSync(note, 'utf8')) : null;
    if (pid) started.add(pid);
    return pid;
  };
  return { rt, store, gem, t, se, say, dir, folder, left: `nohup sleep 300 > /dev/null 2>&1 & echo $! > '${note}'` };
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

test('#1614 a long command started as the guide says wakes its agent though it fails at once, with its output kept', { timeout: 30_000 }, async () => {
  const facts = turnFacts({ persona: { handle: 'gem', backend: 'antigravity-cli', tools: ['shell'] }, handles: ['gem'], jobsWake: 'nohup' });
  const form = /`(mkdir [^`]*nohup [^`]*)`/.exec(facts)?.[1] ?? '';
  const r = room();
  // agy may say the command ended a while after its shell did, when a mistyped one has long ended.
  await r.say(form.replace('<command>', 'no-such-command-here').replace('<name>', 'check'), 250);
  assert.equal(r.se().jobs?.length, 1, 'Postbox saw it');
  await until(() => !r.rt.turns.size, 'its turn to end');
  await until(() => {
    void r.rt.pollKept();
    return saysEnded(r);
  }, 'its end to wake the agent');
  assert.match(
    readFileSync(join(ownFolderFor(join(r.dir, 'work'), { id: 'p1', folder: r.folder }, r.gem), '.postbox-output', 'check.txt'), 'utf8'),
    /not found[\s\S]*exit 127/,
  );
  await r.store.close();
});

/** The notes a job’s end left for the agent’s next turn. @param {any} r @param {string} id */
const endNotes = (r, id) => (r.se().context ?? []).filter((/** @type {string} */ x) => x.includes(`job ${id} (`) && !x.includes('is still running')).length;

/** The stopped-work wake waiting in a session’s inbox, if any. @param {any} r */
const stoppedWake = (r) => r.rt.delivery.inbox(r.se().id).find((/** @type {any} */ e) => e.state === 'waiting' && e.message?.stoppedJobs);

/** Has an agent’s command leave a process that ends by itself, and waits for that. @param {any} r */
async function leftAndEnded(r) {
  const note = join(tempDir('pb-agy-left-ended-'), 'pid');
  await r.say(`nohup sleep 1 > /dev/null 2>&1 & echo $! > '${note}'`);
  const pid = Number(readFileSync(note, 'utf8'));
  started.add(pid);
  await until(() => !alive(pid), 'it to end by itself');
}

/** Whether the store holds a wake for a job’s end. @param {any} r */
const saysEnded = (r) => JSON.stringify(r.store.state).includes('Background job ended');

/** What a shutdown does with the kept jobs (server/shutdown-turns.mjs). @param {any} r */
const shutDown = (r) => {
  r.rt.running.close();
  return r.rt.stopKeptJobs(Object.keys(r.store.state.sessions), 'Postbox stopped it as it shut down.');
};

test('one stopped as its agent leaves wakes no one, nor does one that had ended by then (#1614)', async () => {
  const r = room();
  const pid = /** @type {number} */ (await r.say(r.left));
  await endLeft(r.rt, r.se().id);
  await until(() => !alive(pid), 'it to end');
  await r.rt.pollKept();
  assert.equal(stoppedWake(r), undefined);
  assert.equal(saysEnded(r), false);

  const gone = room();
  await leftAndEnded(gone);
  await endLeft(gone.rt, gone.se().id);
  assert.equal(saysEnded(gone), false);
  await Promise.all([r.store.close(), gone.store.close()]);
});

test('a shutdown waits for the one it stopped to go, and its agent is woken once after the start (#1614)', async () => {
  const r = room();
  const pid = /** @type {number} */ (await r.say(r.left));
  const job = r.se().jobs[0].id;
  await shutDown(r);
  // Started with `&`, it ignores SIGINT, and Postbox would exit before the SIGKILL.
  assert.equal(alive(pid), false, 'it ended before Postbox went on shutting down');
  assert.deepEqual(stoppedWake(r)?.message.stoppedJobs, [job], 'the agent promised a wake hears it was stopped');
  assert.match(stoppedWake(r).message.text, /Postbox shut down while your background work ran/);
  assert.equal(endNotes(r, job), 0, 'the wake is its one word of it, with no note beside it');
  await r.store.close();
});

test('one that ended by itself just before a shutdown wakes its agent as ended, not as stopped (#1614)', async () => {
  const r = room();
  await leftAndEnded(r);
  await shutDown(r);
  assert.equal(stoppedWake(r), undefined, 'not told it was stopped');
  const waiting = r.rt.delivery.inbox(r.se().id).filter((/** @type {any} */ e) => e.state === 'waiting');
  assert.ok(waiting.some((/** @type {any} */ e) => e.message?.text?.includes('has ended')));
  await r.store.close();
});

test('a start after a crash wakes the agent once, and says the job may still run (#1614)', async () => {
  const r = room();
  const pid = /** @type {number} */ (await r.say(r.left));
  const job = r.se().jobs[0].id;
  r.rt.expireStaleJobs();
  assert.deepEqual(stoppedWake(r)?.message.stoppedJobs, [job]);
  assert.match(stoppedWake(r).message.text, /may still be running/);
  assert.equal(endNotes(r, job), 0, 'the wake is its one word of it, with no note beside it');
  assert.ok(alive(pid));
  await r.store.close();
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
