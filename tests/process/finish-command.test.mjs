// `postbox --finish` with real processes (#2898, server/finish-command.mjs): one Postbox with a stand-in agent at work is
// asked to finish, and the next one starts on the same data folder.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../temp-dirs.mjs';
import { freeHighPort } from './free-port.mjs';

const at = (/** @type {string} */ path) => JSON.stringify(fileURLToPath(new URL(`../../${path}`, import.meta.url)));
const BIN = fileURLToPath(new URL('../../bin/postbox.mjs', import.meta.url));

/**
 * Postbox with a stand-in agent whose turn on “work” ends half a second after Postbox is asked to finish, or never with
 * PB_STUCK. What it’s given and what it ends go to stdout. With PB_SEND it’s sent “work”, then “later” once asked.
 */
const SCRIPT = `
import { main } from ${at('bin/postbox.mjs')};
import { start } from ${at('server/index.mjs')};
await main(['--port', process.env.PB_PORT, '--data', process.env.PB_DATA], async (o) => {
  const app = await start({ ...o, quiet: true, hosts: null, claudeHome: process.env.PB_DATA, listen: false });
  const { rt } = app;
  rt.adapters.adapters.get('mock').deliver = async (se, m, c) => {
    const given = JSON.stringify(m);
    for (const w of ['work', 'later']) if (given.includes('the ' + w + ' message')) console.log('given ' + w);
    if (given.includes('the work message')) await new Promise((r) => { c.signal?.addEventListener('abort', r); if (!process.env.PB_STUCK) process.once('SIGUSR2', () => setTimeout(r, 500)); });
    c.text('Done.');
    console.log('ended');
  };
  if (process.env.PB_SEND) {
    rt.store.emit('project', { id: 'p1', name: 'P', folder: process.env.PB_DATA });
    const p = rt.createPersona({ handle: 'dev', backend: 'mock' });
    const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [p.id] });
    rt.sendMessage(t.id, { text: '@dev the work message' });
    process.once('SIGUSR2', () => setTimeout(() => rt.sendMessage(t.id, { text: '@dev the later message' }), 50));
  } else rt.drainAll();
  return app;
});
console.log('ready');
setInterval(() => {}, 1000);
`;

/** @param {any} t @param {string[]} args @param {Record<string, string>} [env] */
function run(t, args, env = {}) {
  const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, POSTBOX_BACKENDS: 'mock', ...env } });
  t.after(() => child.kill('SIGKILL'));
  const r = { child, out: '', code: new Promise((done) => child.once('close', (code, signal) => done(code ?? signal))) };
  for (const s of [child.stdout, child.stderr])
    s.on('data', (d) => {
      r.out += d;
    });
  return r;
}
/** @param {any} r @param {RegExp} what */
async function says(r, what) {
  for (const end = Date.now() + 20_000; Date.now() < end && !what.test(r.out); ) await new Promise((ok) => setTimeout(ok, 20));
  assert.match(r.out, what);
}
const postbox = async (/** @type {any} */ t, /** @type {Record<string, string>} */ env) =>
  run(t, ['--input-type=module', '-e', SCRIPT], { PB_PORT: String(await freeHighPort()), ...env });

test('the turn under way ends, Postbox stops, and the next one gives only what came meanwhile', async (t) => {
  const PB_DATA = join(tempDir('pb-finish-'), 'data');
  const first = await postbox(t, { PB_DATA, PB_SEND: '1' });
  await says(first, /given work[\s\S]*ready/);
  const asked = run(t, [BIN, '--finish', '--data', PB_DATA]);
  assert.equal(await asked.code, 0, asked.out);
  assert.equal(await first.code, 0, first.out);
  assert.match(first.out, /waiting for @dev\.[\s\S]*ended/);
  assert.doesNotMatch(first.out, /given later/);
  assert.equal(existsSync(join(PB_DATA, 'postbox.finish')), false);
  const next = await postbox(t, { PB_DATA });
  await says(next, /given later[\s\S]*ended/);
  assert.doesNotMatch(next.out, /given work/);
});

test('past --within it is stopped, and the next one gives the turn’s message again', async (t) => {
  const PB_DATA = join(tempDir('pb-finish-'), 'data');
  const first = await postbox(t, { PB_DATA, PB_SEND: '1', PB_STUCK: '1' });
  await says(first, /given work[\s\S]*ready/);
  const asked = run(t, [BIN, '--finish', '--within', '0.01', '--data', PB_DATA]);
  assert.equal(await asked.code, 0, asked.out);
  assert.match(asked.out, /still under way after that long/);
  assert.equal(await first.code, 0, first.out);
  await says(await postbox(t, { PB_DATA }), /given work/);
});

test('a process that never said it takes the signal isn’t sent it', async (t) => {
  const data = tempDir('pb-finish-');
  const older = run(t, ['-e', 'setInterval(() => {}, 1000)']);
  writeFileSync(join(data, 'postbox.lock'), String(older.child.pid));
  // One left by a Postbox that died, whose process ID the other has now.
  writeFileSync(join(data, 'postbox.finish'), JSON.stringify({ pid: older.child.pid, started: 1 }));
  const asked = run(t, [BIN, '--finish', '--data', data]);
  assert.equal(await asked.code, 1);
  assert.match(asked.out, /from before this command/);
  assert.equal(older.child.exitCode ?? older.child.signalCode, null, 'it still runs');
});

test('with no Postbox running there is nothing to finish', async (t) => {
  const asked = run(t, [BIN, '--finish', '--data', tempDir('pb-finish-')]);
  assert.equal(await asked.code, 0);
  assert.match(asked.out, /No Postbox is running/);
});

test('a command interrupted says that Postbox still finishes, and how to stop it now', async (t) => {
  const PB_DATA = join(tempDir('pb-finish-'), 'data');
  const first = await postbox(t, { PB_DATA, PB_SEND: '1', PB_STUCK: '1' });
  await says(first, /given work[\s\S]*ready/);
  const asked = run(t, [BIN, '--finish', '--data', PB_DATA]);
  await says(asked, /starts no others/);
  asked.child.kill('SIGINT');
  assert.equal(await asked.code, 130);
  assert.match(asked.out, /still stops once its turns have ended[\s\S]*--finish --within 0/);
  assert.equal(first.child.exitCode ?? first.child.signalCode, null, 'Postbox still runs');
  const now = run(t, [BIN, '--finish', '--within', '0', '--data', PB_DATA]);
  assert.equal(await now.code, 0, now.out);
  assert.equal(await first.code, 0, first.out);
});
