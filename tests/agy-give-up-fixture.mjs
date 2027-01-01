// Shared fake agy harness and stream event builders for tests/agy-give-up.test.mjs (#2880).

import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { AntigravityCliAdapter } from '../server/adapters/antigravity-cli.mjs';
import { tempDir } from './temp-dirs.mjs';

export const CID = '11111111-2222-4333-8444-555555555555';
export const INIT = { event: 'init', conversation_id: CID, init: { model: 'gemini-4-hydrogen-medium', cwd: '/w', tools: [] } };
export const USER = { event: 'step_update', step_update: { conversation_id: CID, step_index: 0, state: 'DONE', step_type: 'user_input' } };
export const RETRY = (i) => ({
  event: 'step_update',
  step_update: { conversation_id: CID, step_index: i, state: 'DONE', step_type: 'error_message', duration_seconds: 0 },
});
export const GIVE_UP = (i) => ({ event: 'step_update', step_update: { conversation_id: CID, step_index: i, state: 'DONE', step_type: 'error_message' } });
export const SAY = (i, text) => ({
  event: 'step_update',
  step_update: { conversation_id: CID, step_index: i, state: 'ACTIVE', step_type: 'agent_response', text_delta: text },
});
export const RESULT = (result) => ({ event: 'result', result: { conversation_id: CID, num_turns: 1, ...result } });

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const write = (child, ...events) => {
  for (const e of events) child.stdout.write(`${JSON.stringify(e)}\n`);
};

export function fakeCtx(over = {}) {
  const abort = new AbortController();
  const calls = { text: '', activity: [], status: [], saved: {} };
  return {
    abort,
    calls,
    signal: abort.signal,
    mcpUrl: 'http://127.0.0.1:4280/mcp?session=se_1',
    persona: { handle: 'gem', model: 'gemini-4-hydrogen-medium', permissionMode: 'ask', tools: [], description: '', instructions: '' },
    project: null,
    handles: ['gem'],
    state: {},
    saveState: (p) => Object.assign(calls.saved, p),
    pathOf: () => null,
    text: (d) => {
      calls.text += d;
    },
    activity: (a) => calls.activity.push(a),
    status: (s) => calls.status.push(s),
    reported: () => {},
    ...over,
  };
}

/** A fake detached agy child whose process group is tracked through `kill`. */
export function harness({ giveUpWaitMs = 40, onSpawn, pid = 4242 }) {
  const root = tempDir('pb-agy-giveup-');
  /** @type {[number, string][]} */
  const signals = [];
  let alive = true;
  /** @type {any} */
  let child;
  const close = (code, signalCode = null) => {
    if (!alive || !child) return;
    alive = false;
    child.signalCode = signalCode;
    child.stdout.end();
    child.stderr.end();
    child.emit('exit', code, signalCode);
    setImmediate(() => child.emit('close', code, signalCode));
  };
  const spawnImpl = () => {
    child = Object.assign(new EventEmitter(), {
      pid,
      signalCode: null,
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill(sig) {
        signals.push([pid, sig]);
        return true;
      },
    });
    setImmediate(() => onSpawn({ child, close, signals }));
    return child;
  };
  const kill = (/** @type {number} */ target, /** @type {NodeJS.Signals | 0} */ sig) => {
    if (sig === 0) {
      if (!alive) throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' });
      return true;
    }
    signals.push([target, sig]);
    child?.emit('group-signal', target, sig);
    return true;
  };
  const adapter = new AntigravityCliAdapter({
    workRoot: join(root, 'work'),
    settingsFile: join(root, 'settings.json'),
    spawnImpl: /** @type {any} */ (spawnImpl),
    kill: /** @type {any} */ (kill),
    listProcesses: async () => [],
    env: {},
    giveUpWaitMs,
  });
  return { adapter, signals, close };
}

/** Races deliver against a bound so a hang fails quickly instead of stalling the suite. */
export async function bounded(promise, ms, cleanup) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timed out waiting for hung agy turn to end')), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    cleanup?.();
  }
}
