// Asking the agy CLI about itself, with no model run: its version and the models this sign-in offers. Moved from
// antigravity-cli.mjs, which still exports them.

import { spawn } from 'node:child_process';
import { stopProbe } from '../remote/host/probe-stop.mjs';
import { modelIds } from './agy-model-ids.mjs';

/** The agy binary: POSTBOX_AGY_BIN, then the PATH. */
export const findAgy = (env = process.env) => env.POSTBOX_AGY_BIN || 'agy';

/** The installed version (“1.4.5”), or null if the CLI can’t be run. */
export function agyVersion(bin = findAgy()) {
  return new Promise((resolve) => {
    let out = '';
    /** @type {import('node:child_process').ChildProcessByStdio<null, import('node:stream').Readable, null>} */
    let p;
    try {
      p = spawn(bin, ['--version'], { stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return resolve(null); // a path that can’t be a binary (ENOTDIR) throws rather than emitting an error
    }
    const timer = setTimeout(() => stopProbe(p), 8000);
    p.stdout.on('data', (d) => {
      out += d;
    });
    p.on('error', () => resolve(null));
    p.on('close', (code) => {
      clearTimeout(timer);
      resolve(code === 0 ? out.trim().split(/\s+/).at(-1) || 'unknown' : null);
    });
  });
}

/**
 * The models this sign-in offers, for the model field’s suggestions: Gemini’s, and the others agy runs (Claude,
 * GPT-OSS). Read from `agy models`, which runs no model. Empty if it fails.
 * @returns {Promise<string[]>}
 */
export function agyModels(bin = findAgy(), { spawnImpl = spawn } = {}) {
  return new Promise((resolve) => {
    let out = '';
    /** @type {import('node:child_process').ChildProcessByStdio<null, import('node:stream').Readable, null>} */
    let p;
    try {
      p = spawnImpl(bin, ['models'], { stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return resolve([]);
    }
    const timer = setTimeout(() => stopProbe(p), 15000);
    p.stdout.on('data', (d) => {
      out = (out + d).slice(-200_000);
    });
    p.on('error', () => resolve([]));
    p.on('close', (code) => {
      clearTimeout(timer);
      resolve(code === 0 ? modelIds(out) : []);
    });
  });
}
