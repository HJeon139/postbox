// Stand-ins for the starter’s tests (server/update/starter.mjs): small builds that say what happens to them in a log,
// and a starter run as a process of its own, which can be killed right after any step.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempDir } from '../temp-dirs.mjs';

const at = (/** @type {string} */ path) => JSON.stringify(new URL(`../../${path}`, import.meta.url).href);

/** A build: as it loads it writes to the store, as a real one may, and after go it adds what someone sent. */
const BUILD = `
import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { lockData } from ${at('server/home.mjs')};
import { underStarter } from ${at('server/update/channel.mjs')};
const own = (name) => JSON.parse(readFileSync(new URL('../' + name, import.meta.url), 'utf8'));
const { version } = own('package.json');
const { does, next, nested, leaves, log } = own('does.json');
const say = (line) => appendFileSync(log, version + ' ' + line + '\\n');
const args = process.argv.slice(2);
const data = args[args.indexOf('--data') + 1];
say('starts' + (args.includes('--fresh') ? ' fresh' : ''));
process.on('SIGTERM', () => process.exit(0));
if (does === 'loads slowly') await new Promise((r) => setTimeout(r, 1000));
const starter = underStarter();
starter.lost(() => { say('lost its starter'); process.exit(1); });
process.on('exit', lockData(data));
await starter.stillThere();
say('has the folder');
const write = (line) => leaves || appendFileSync(join(data, 'events-1.jsonl'), line + ' ' + version + '\\n');
if (!leaves) writeFileSync(join(data, 'format.json'), JSON.stringify({ format: 5, version }));
if (!leaves) writeFileSync(join(data, 'new-in-' + version), '');
write('loaded by');
if (does === 'exits') process.exit(3);
if (does === 'takes its time') for (let i = 0; i < 4; i++) { await new Promise((r) => setTimeout(r, 400)); process.send({ postbox: 'a later word' }); }
if (does === 'hangs') { say('hangs'); await new Promise(() => setInterval(() => {}, 1000)); }
const failed = await starter.ready();
if (failed) say('hears that ' + failed.version + ' failed: ' + failed.why);
write('sent to');
say('goes');
if (nested) {
  // What an agent’s process could try: the channel’s own line, on every open file it might have been given.
  const line = (folder) => JSON.stringify({ postbox: 'start', folder }) + '\\n';
  const tries = 'for (let fd = 3; fd < 64; fd++) try { require("node:fs").writeSync(fd, ' + JSON.stringify(line(nested)) + '); } catch {}';
  spawnSync(process.execPath, ['-e', tries], { stdio: 'ignore', timeout: 10000 });
  writeSync(process.channel.fd, line(next)); // the same line from the build itself, which has to work
  setTimeout(() => process.exit(0), 200);
} else if (next) {
  await starter.startNext(next);
  if (does === 'takes it back') await starter.startNext(null);
  process.exit(does === 'closes badly' ? 4 : 0);
}
setInterval(() => {}, 1000);
`;

const RUN = `
import { readFileSync } from 'node:fs';
import { runStarter } from ${at('server/update/starter.mjs')};
const { killAfter, log, ...o } = JSON.parse(process.argv[2]);
setTimeout(() => process.exit(9), 50_000).unref(); // a test run that was killed leaves none behind
const said = (line) => readFileSync(log, 'utf8').includes(line);
const after = async (step) => {
  if (step !== killAfter) return;
  const going = ['go', 'forgotten'].includes(step);
  if (going && !said('5.2.0 starts')) return; // the old build’s own
  while (going && !said('5.2.0 goes')) await new Promise((r) => setTimeout(r, 10));
  process.kill(process.pid, 'SIGKILL');
  await new Promise(() => {});
};
process.exit(await runStarter({ ...o, after }));
`;

/** Writes a stand-in build. @param {string} folder @param {string} version @param {{ log: string, does?: string, next?: string, nested?: string, leaves?: boolean }} o  leaves: the store’s files alone */
function writeBuild(folder, version, o) {
  mkdirSync(join(folder, 'bin'), { recursive: true });
  // Each in one step: a test changes a build that the starter may be starting right then.
  const put = (/** @type {string} */ name, /** @type {string} */ text) => {
    writeFileSync(join(folder, `${name}.new`), text);
    renameSync(join(folder, `${name}.new`), join(folder, name));
  };
  put('package.json', JSON.stringify({ version, type: 'module' }));
  put('does.json', JSON.stringify(o));
  put(join('bin', 'postbox.mjs'), BUILD);
  return folder;
}

/** An installed copy at 5.1.0, a place for builds, and a data folder with something in it. */
export function updateSetup() {
  const dir = tempDir('pb-update-');
  const [root, home, data, log, script] = ['installed', 'home', 'data', 'log', 'run.mjs'].map((n) => join(dir, n));
  const builds = join(home, '.postbox-builds');
  mkdirSync(builds, { recursive: true, mode: 0o700 });
  mkdirSync(data);
  writeFileSync(log, '');
  writeFileSync(script, RUN);
  writeFileSync(join(data, 'events-1.jsonl'), 'here before\n');
  writeFileSync(join(data, 'format.json'), JSON.stringify({ format: 4, version: '5.1.0' }));

  const build = (/** @type {string} */ folder, /** @type {string} */ version, o = {}) => writeBuild(folder, version, { ...o, log });
  const lines = () => readFileSync(log, 'utf8').trim().split('\n');
  const said = async (/** @type {string} */ line, ms = 15_000) => {
    for (const end = performance.now() + ms; !lines().includes(line); await new Promise((r) => setTimeout(r, 20)))
      if (performance.now() > end) throw new Error(`Nothing said “${line}” in time:\n${lines().join('\n')}\n${errors.join('')}`);
  };
  /** @type {string[]} */
  const errors = [];
  /** @param {Record<string, unknown>} [o]  killAfter: a step, and runStarter’s own */
  const start = (o = {}) => {
    const given = { root, home, dataDir: data, flags: [], log, ...o };
    const child = spawn(process.execPath, [script, JSON.stringify(given)], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000, killSignal: 'SIGKILL' });
    child.stderr.on('data', (d) => errors.push(String(d)));
    child.stdout.on('data', (d) => errors.push(String(d)));
    /** @type {Promise<{ code: number | null, signal: string | null }>} */
    const ended = new Promise((r) => child.once('exit', (code, signal) => r({ code, signal })));
    const stop = () => {
      child.kill('SIGTERM');
      return ended;
    };
    return { child, ended, stop };
  };
  return {
    root,
    home,
    data,
    builds,
    build,
    lines,
    said,
    start,
    errors,
    next: join(builds, 'postbox-5.2.0'),
    clear: () => writeFileSync(log, ''),
    events: () => readFileSync(join(data, 'events-1.jsonl'), 'utf8').trim().split('\n'),
    files: () => readdirSync(data).sort(),
    copies: () => readdirSync(data).filter((n) => n.startsWith('before-update')),
    has: (/** @type {string} */ name) => existsSync(join(data, name)),
  };
}

/** What the data folder’s log has once 5.1.0 has run. */
export const OLD_RAN = ['here before', 'loaded by 5.1.0', 'sent to 5.1.0'];

/** An installed 5.1.0 that asks for 5.2.0, which does what it’s told. @param {string} [does] */
export function asked(does) {
  const s = updateSetup();
  s.build(s.root, '5.1.0', { next: s.next });
  s.build(s.next, '5.2.0', { does });
  return s;
}
/** Waits for a line that starts so. @param {ReturnType<typeof updateSetup>} s @param {string} line */
export async function until(s, line) {
  for (const end = performance.now() + 10_000; !s.lines().some((l) => l.startsWith(line)); await new Promise((r) => setTimeout(r, 20)))
    assert.ok(performance.now() < end, `Nothing said “${line}”:\n${s.lines().join('\n')}\n${s.errors.join('')}`);
}
/** From now on 5.1.0 just runs. @param {ReturnType<typeof updateSetup>} s */
export const settle = (s) => {
  s.build(s.root, '5.1.0');
  s.clear();
};

/** Runs the update that was asked for, and stops. @param {ReturnType<typeof updateSetup>} s */
export async function updated(s) {
  const first = s.start();
  await s.said('5.2.0 goes');
  await first.stop();
}
