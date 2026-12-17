import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { registerBackends } from '../server/backends.mjs';
import { ModelRuns } from '../server/model-runs.mjs';
import { ModelTries } from '../server/model-try.mjs';
import { tempDir } from './temp-dirs.mjs';

export const recorded = (/** @type {string} */ path) =>
  readFileSync(new URL(`./fixtures/${path}.jsonl`, import.meta.url), 'utf8')
    .trim()
    .split('\n');

/**
 * A spawn whose CLI prints lines and exits with code, keeping what it was started with. hold: it prints nothing and
 * runs until it’s stopped, and takes a moment to go, as a real one does.
 * @param {string[]} lines @param {{ code?: number, stderr?: string, hold?: boolean, fails?: Error }} [how]
 */
export function cli(lines, { code = 0, stderr = '', hold = false, fails } = {}) {
  /** @type {any[]} */
  const runs = [];
  const spawn = (/** @type {string} */ _bin, /** @type {string[]} */ args, /** @type {any} */ options) => {
    const child = /** @type {any} */ (new EventEmitter());
    Object.assign(child, { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
    const run = { args, cwd: options.cwd, stdin: '', stopped: 0, gone: false, agent: agentOf(args, options) };
    runs.push(run);
    child.stdin.on('data', (/** @type {Buffer} */ d) => {
      run.stdin += d;
    });
    const end = (/** @type {number | null} */ c) => {
      child.stdout.end();
      child.stderr.end();
      setImmediate(() => {
        run.gone = true;
        child.emit('close', c);
      });
    };
    child.kill = () => {
      if (!run.stopped++) setTimeout(end, 20, null);
      return true;
    };
    setImmediate(() => {
      if (fails) return child.emit('error', fails);
      if (hold) return;
      child.stderr.write(stderr);
      for (const l of lines) child.stdout.write(`${l}\n`);
      end(code);
    });
    return child;
  };
  return { spawn, runs };
}

/** The Kiro agent file a run names, as it is while the run goes on. @param {string[]} args @param {any} options */
function agentOf(args, options) {
  const name = args.includes('--agent') ? args[args.indexOf('--agent') + 1] : null;
  return name && JSON.parse(readFileSync(join(options.env.KIRO_HOME, 'agents', `${name}.json`), 'utf8'));
}

/**
 * The real backends as Postbox registers them, with one’s CLI a fake, and the record its tries are kept in.
 * @param {string} backend @param {any} spawn @param {{ hosts?: any, timeoutMs?: number, closeMs?: number, reasons?: boolean }} [o]
 */
export async function trying(backend, spawn, { hosts, timeoutMs = 5000, closeMs, reasons } = {}) {
  const dataDir = tempDir('pb-model-try-');
  const adapters = new AdapterRegistry();
  const here = async () => '9.9.9';
  await registerBackends(adapters, { dataDir, demo: false, probes: { claude: here, kiro: here, agy: here, codex: here } });
  const kiroHome = join(dataDir, 'kiro');
  Object.assign(adapters.get(backend), { spawn, env: { KIRO_HOME: kiroHome }, list: async () => [] });
  const runs = new ModelRuns({ file: join(dataDir, 'model-runs.json'), now: () => 7, reasons });
  const tries = new ModelTries({ adapters, runs, dataDir, hosts, hostName: () => 'build-box', timeoutMs, closeMs });
  return { tries, runs, dataDir, kiroHome };
}

/** The argument after a flag. @param {string[]} args @param {string} flag */
export const after = (args, flag) => args[args.indexOf(flag) + 1];
