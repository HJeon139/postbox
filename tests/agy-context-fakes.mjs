// A fake agy for the context lookup's tests (#2041): headless turns play a short Neon turn, and `agy acp` answers as
// each test says. The ACP messages are the sanitized metadata of the agy 1.5.19 Neon session reopened through ACP.
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { PLUGIN_DIR } from '../server/adapters/agy-plugin.mjs';

export const sessionId = '414cb4a0-b91b-4639-8c63-ca0cfeb567b5';
export const model = 'gemini-4-neon-medium';
export const usage = { sessionUpdate: 'usage_update', used: 11_067, size: 1_048_576 };

const line = (child, message) => child.stdout.write(JSON.stringify(message) + '\n');

/** A process's stand-in; a test that gives no kill of its own sees it close on any signal. */
export function fakeChild(extra = {}) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() }, extra);
  child.closed = new Promise((r) => child.once('close', r));
  child.kill ??= () => setImmediate(() => child.emit('close', null));
  return child;
}

/**
 * How `agy acp` answers: it initializes, then on session/load waits for `gate`, sends `before` (raw lines or messages),
 * the session's usage update and the load response.
 */
export function loads({
  gate = null,
  size = usage.size,
  used = usage.used,
  loaded = 'gemini-4-neon-high',
  loadedSession = null,
  error = false,
  before = [],
} = {}) {
  return async (child, { id, method, params }) => {
    if (method === 'initialize') line(child, { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } });
    if (method !== 'session/load') return;
    await gate;
    for (const b of before) typeof b === 'string' ? child.stdout.write(b) : line(child, b);
    line(child, { jsonrpc: '2.0', method: 'session/update', params: { sessionId: params.sessionId, update: { ...usage, used, size } } });
    line(child, {
      jsonrpc: '2.0',
      id,
      ...(error
        ? { error: { code: -32603, message: 'session unavailable' } }
        : { result: { sessionId: loadedSession ?? params.sessionId, models: { currentModelId: loaded } } }),
    });
  };
}

/** `agy acp` alone, for agyContextLookup: answers each request with `acp`. */
export function acpSpawn(acp, extra = {}, seen = []) {
  return (_bin, args, opts) => {
    const child = fakeChild(extra);
    seen.push({ args, opts, child });
    child.stdin.on('data', (chunk) => {
      for (const l of chunk.toString().split('\n').filter(Boolean)) acp(child, JSON.parse(l));
    });
    return child;
  };
}

/**
 * A whole fake agy. `log` lists each spawn in order: { kind: 'headless' | 'acp', child, plugin }, where plugin says
 * whether Postbox's plugin folder was there as it started, and an ACP child lists the signals it got in `signals`.
 * `onRun` is called as each headless run starts.
 */
export function fakeAgy({ acp = loads(), reported = model, onRun = () => {}, pids = false } = {}) {
  const log = [];
  const acpOne = acpSpawn(acp);
  const spawnImpl = (bin, args, opts) => {
    const plugin = existsSync(join(opts.cwd, PLUGIN_DIR));
    if (args[0] === 'acp') {
      const child = acpOne(bin, args, opts);
      // With pids, a test's own kill signals the child's group by id, as on a real computer (groupKill).
      if (pids) child.pid = 424_240 + log.length;
      const close = child.kill;
      child.signals = [];
      child.kill = (signal) => {
        child.signals.push(signal);
        return close(signal);
      };
      log.push({ kind: 'acp', child, plugin, opts });
      return child;
    }
    const child = fakeChild();
    log.push({ kind: 'headless', child, plugin, opts });
    onRun();
    setImmediate(() => {
      line(child, { event: 'init', conversation_id: sessionId, init: { model: reported } });
      line(child, { event: 'step_update', step_update: { step_type: 'agent_response', usage: { input_tokens: 11_038, cache_read_tokens: 0 } } });
      line(child, { event: 'result', result: { status: 'SUCCESS' } });
      child.emit('close', 0);
    });
    return child;
  };
  const of = (kind) => log.filter((x) => x.kind === kind);
  return { spawnImpl, log, of };
}

/**
 * A kill for fakeAgy({ pids: true }): signals reach an ACP child by its group id, and are listed in its `signals`.
 * Like an agy slow to exit, it ignores SIGINT; SIGKILL closes it; signal 0 says whether its group is still there.
 */
export function groupKill(agy) {
  return (/** @type {number} */ target, /** @type {any} */ signal) => {
    const child = agy.of('acp').find((x) => x.child.pid === -target)?.child;
    if (!child || (signal === 0 && child.gone)) throw Object.assign(new Error('no such process'), { code: 'ESRCH' });
    if (signal === 0) return true;
    child.signals.push(signal);
    if (signal === 'SIGKILL' && !child.gone) {
      child.gone = true;
      setImmediate(() => child.emit('close', null));
    }
    return true;
  };
}

/** A promise and the function that resolves it. */
export function deferred() {
  let resolve = () => {};
  const promise = new Promise((r) => {
    resolve = () => r(undefined);
  });
  return { promise, resolve };
}

/** A few turns of the event loop, for work a turn left running to settle. */
export async function settle(n = 5) {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
}
