// The real command and server under the starter (bin/postbox.mjs, server/index.mjs’s `ready`;
// designs/architecture/live-update.md, “The starter” and “Going back by itself”).

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { finishTurns } from '../../server/finish-turns.mjs';
import { createProject } from '../../server/projects.mjs';
import { copyStore } from '../../server/update/before-update.mjs';
import * as arrange from '../arrange.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { freeHighPort } from './free-port.mjs';
import { updateSetup } from './update-stand-in.mjs';

process.env.POSTBOX_BACKENDS = 'mock';
const { start } = await import('../../server/index.mjs');
const REPO = fileURLToPath(new URL('../..', import.meta.url));
const { version } = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** Runs the command with a home, data folder and port of its own. @param {string} script @param {string[]} [args] */
async function command(script, args = []) {
  const home = tempDir('pb-update-real-');
  const data = join(home, 'data');
  const port = await freeHighPort();
  const child = spawn(process.execPath, [join(REPO, script), '--port', String(port), '--data', data, ...args], {
    env: { ...process.env, HOME: home },
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30_000,
    killSignal: 'SIGKILL',
  });
  let out = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (out += d));
  const ended = new Promise((r) => child.once('exit', (code, signal) => r({ code, signal })));
  return { child, data, port, ended, out: () => out };
}

/** The version the Postbox on this port says it is, or null with none there. @param {number} port */
const running = (port) =>
  fetch(`http://127.0.0.1:${port}/api/state`).then(
    async (r) => (await r.json()).config.build.version,
    () => null,
  );
/** How many conversations it has. @param {number} port */
const rooms = async (port) => Object.keys((await fetch(`http://127.0.0.1:${port}/api/state`).then((r) => r.json())).state.threads).length;
/** @param {() => Promise<boolean>} holds @param {string} what */
async function until(holds, what) {
  for (const end = performance.now() + 20_000; !(await holds()); await sleep(50)) assert.ok(performance.now() < end, what);
}

/** A program for each harness that notes what it’s asked, and answers only its version. Gives what was asked so far. */
function harnesses() {
  const folder = tempDir('pb-update-harnesses-');
  const log = join(folder, 'asked');
  writeFileSync(log, '');
  for (const name of ['CLAUDE', 'KIRO', 'AGY', 'CODEX']) {
    const bin = join(folder, name.toLowerCase());
    writeFileSync(bin, `#!/bin/sh\necho "${name} $*" >> "${log}"\n[ "$1" = --version ] && echo 99.0.0 || exit 1\n`, { mode: 0o755 });
    process.env[`POSTBOX_${name}_BIN`] = bin;
  }
  const asked = () => readFileSync(log, 'utf8').split('\n').filter(Boolean);
  return { asked, beyondVersion: () => asked().filter((line) => !/^\w+ --version$/.test(line)) };
}

test('until the starter says go, nothing starts, is asked for models, is given or listens; then each is, once', async () => {
  const harness = harnesses();
  const dataDir = tempDir('pb-update-ready-');
  const given = { dataDir, quiet: true, hosts: null, claudeHome: dataDir, port: await freeHighPort() };
  const before = await start({ ...given, listen: false });
  const ids = Object.keys(before.store.state.personas);
  for (const backend of ['claude-code', 'kiro-cli', 'antigravity-cli', 'codex'])
    before.store.emit('persona', { ...before.store.state.personas[ids[0]], id: `pe_${backend}`, handle: backend, backend });
  const project = await createProject(before.store, { name: 'P', folder: tempDir('pb-update-project-') });
  const t = before.rt.createThread({ projectId: project.id, title: 'T', personaIds: ids });
  const [waits, sleeps] = arrange.sessionsIn(before.rt, t.id);
  await finishTurns(before.rt); // so what comes now waits for the next start
  before.rt.sendMessage(t.id, { text: `@${before.store.state.personas[waits.personaId].handle} the question` });
  before.rt.schedule(sleeps.id, { inMs: 1000, note: 'look again' });
  await before.close();
  await sleep(1100);

  /** @type {any} */
  let seen;
  const after = await start({
    ...given,
    probes: {}, // the real harnesses too, each of which is a stand-in here
    ready: async () => {
      await sleep(500);
      seen = {
        listens: await running(given.port),
        events: readFileSync(join(dataDir, 'events-1.jsonl'), 'utf8'),
        asked: harness.asked(),
        beyond: harness.beyondVersion(),
      };
    },
  });
  try {
    assert.equal(seen.listens, null);
    assert.ok(seen.asked.length >= 4, 'each was asked for its version');
    assert.deepEqual(seen.beyond, [], 'and for nothing else');
    assert.ok(seen.events.includes('"type":"entry.add"'), 'the log is read after the room was made');
    assert.doesNotMatch(seen.events, /"type":"work\.add"/, 'no turn started');
    await until(async () => new Set(harness.beyondVersion().map((line) => line.split(' ')[0])).size === 4, 'each is asked for its models after go');
    const replied = (/** @type {any} */ se) => Object.values(after.store.items(t.id)).some((i) => i.kind === 'agent' && i.sessionId === se.id);
    await until(async () => replied(waits) && replied(sleeps), 'the message and the schedule reach their agents after go');
  } finally {
    await after.close();
  }
});

for (const [what, signal] of /** @type {const} */ ([
  ['Ctrl-C', 'SIGINT'],
  ['a closed terminal', 'SIGHUP'],
]))
  test(`the command starts Postbox under its starter, and ${what} closes both`, async () => {
    const c = await command('bin/postbox.mjs');
    await until(async () => (await running(c.port)) === version, c.out());
    assert.notEqual(Number(readFileSync(join(c.data, 'postbox.lock'), 'utf8')), c.child.pid, 'the build holds the folder, not the starter');
    c.child.kill(signal);
    assert.deepEqual(await c.ended, { code: 0, signal: null }, c.out());
    assert.equal(await running(c.port), null);
    for (const lock of ['postbox.lock', 'store.lock']) assert.equal(existsSync(join(c.data, lock)), false, lock);
  });

test('Postbox closes when its starter is killed', async () => {
  const c = await command('bin/postbox.mjs');
  await until(async () => (await running(c.port)) === version, c.out());
  c.child.kill('SIGKILL');
  await until(async () => (await running(c.port)) === null && !existsSync(join(c.data, 'postbox.lock')), 'the build closes');
  assert.equal(existsSync(join(c.data, 'store.lock')), false, 'it closed its store, and didn’t just exit');
});

test('a wrong port is refused with the command’s own words and exit code', async () => {
  const c = await command('bin/postbox.mjs', ['--port', 'none']);
  assert.deepEqual(await c.ended, { code: 2, signal: null });
  assert.match(c.out(), /--port takes a port number/);
});

test('--started without a starter is refused', async () => {
  const c = await command('bin/postbox.mjs', ['--started']);
  assert.deepEqual(await c.ended, { code: 1, signal: null });
  assert.match(c.out(), /--started is for Postbox’s own starter/);
});

test('--fresh and --demo reach the build', async () => {
  const c = await command('bin/postbox.mjs', ['--demo']);
  await until(async () => (await running(c.port)) === version, c.out());
  assert.ok((await rooms(c.port)) > 0);
  c.child.kill('SIGTERM');
  await c.ended;
  assert.match(c.out(), /Demo controls are on/);
  const again = spawn(process.execPath, [join(REPO, 'bin/postbox.mjs'), '--port', String(c.port), '--data', c.data, '--fresh'], {
    env: { ...process.env, HOME: join(c.data, '..') },
    stdio: 'ignore',
    timeout: 30_000,
  });
  const ended = new Promise((r) => again.once('exit', r));
  await until(async () => (await running(c.port)) === version, 'it starts again');
  const left = await rooms(c.port);
  again.kill('SIGTERM');
  await ended;
  assert.equal(left, 0, 'the demo’s conversations are gone');
});

test('a build whose starter is gone by the time it runs touches nothing in the folder', async () => {
  const home = tempDir('pb-update-gone-');
  const args = [join(REPO, 'bin/postbox.mjs'), '--started', '--port', String(await freeHighPort()), '--data', join(home, 'data')];
  const child = spawn(process.execPath, args, { env: { ...process.env, HOME: home }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], timeout: 30_000 });
  child.disconnect();
  assert.equal(await new Promise((r) => child.once('exit', r)), 1);
  assert.deepEqual(existsSync(join(home, 'data')) ? readdirSync(join(home, 'data')) : [], []);
});

test('a build that is loading without a pause when its starter dies still hears it before it opens the folder', async () => {
  const script = `
    import { readFile } from 'node:fs';
    import { underStarter } from ${JSON.stringify(new URL('../../server/update/channel.mjs', import.meta.url).href)};
    readFile(process.argv[1] ?? '/dev/null', async () => {
      process.send('loading');
      for (const end = performance.now() + 500; performance.now() < end; );
      await underStarter().stillThere();
      process.exit(7); // it would open the folder now
    });`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], timeout: 20_000 });
  child.once('message', () => child.disconnect());
  assert.equal(await new Promise((r) => child.once('exit', r)), 1);
});

test('`node server/index.mjs` puts back what an update left before it opens the folder', async () => {
  const c = await command('server/index.mjs');
  await until(async () => (await running(c.port)) === version, c.out());
  c.child.kill('SIGTERM');
  await c.ended;
  const was = readFileSync(join(c.data, 'events-1.jsonl'), 'utf8');
  await copyStore(c.data, { from: { version, folder: '/old' }, to: { version: '99.0.0', folder: '/new' } });
  writeFileSync(join(c.data, 'events-1.jsonl'), 'not a log\n');
  writeFileSync(join(c.data, 'format.json'), JSON.stringify({ format: 99, version: '99.0.0' })); // a format this one refuses
  const again = spawn(process.execPath, [join(REPO, 'server/index.mjs'), '--port', String(c.port), '--data', c.data], {
    env: { ...process.env, HOME: join(c.data, '..') },
    stdio: 'ignore',
    timeout: 30_000,
  });
  const ended = new Promise((r) => again.once('exit', r));
  await until(async () => (await running(c.port)) === version, 'it opens the folder');
  assert.ok(readFileSync(join(c.data, 'events-1.jsonl'), 'utf8').startsWith(was));
  again.kill('SIGTERM');
  await ended;
  assert.equal(existsSync(join(c.data, 'before-update')), false);
});

test('an update reaches the real build, which serves the page and has recorded its format', async () => {
  const s = updateSetup();
  for (const part of ['agent-plugin', 'bin', 'app', 'server', 'shared', 'package.json']) cpSync(join(REPO, part), join(s.next, part), { recursive: true });
  s.build(s.root, '5.1.0', { next: s.next, leaves: true });
  const dataDir = join(s.home, 'store');
  mkdirSync(dataDir);
  const port = await freeHighPort();
  const starter = s.start({ dataDir, flags: [`--port=${port}`] });
  await until(async () => (await running(port)) === version, s.errors.join(''));
  assert.equal(JSON.parse(readFileSync(join(dataDir, 'format.json'), 'utf8')).version, version);
  assert.equal(existsSync(join(dataDir, 'before-update')), false);
  assert.deepEqual(await starter.stop(), { code: 0, signal: null });
});
