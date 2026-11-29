// #2041: the headless stream reports usage but no window. agy 1.5.19 reports both when ACP loads the same session.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { stopProbe } from '../remote/host/probe-stop.mjs';
import { agyWindowFor } from './context-usage.mjs';

const LOOKUP_MS = 2_000;
const REPLAY_BYTES = 8 * 1024 * 1024;

// The CLI lists reasoning levels as model ID suffixes for Gemini. In #2041, loading a medium session selected high.
function baseModel(model) {
  return typeof model === 'string' && model.startsWith('gemini-') ? model.replace(/-(low|medium|high)$/, '') : model;
}

function hasLookup(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version ?? '');
  if (!m) return false;
  const [major, minor, patch] = m.slice(1).map(Number);
  return major > 1 || (major === 1 && (minor > 5 || (minor === 5 && patch >= 19)));
}

const isWindow = (size) => Number.isSafeInteger(size) && size > 0;

/** The last complete usage update for the session being loaded, before ACP acknowledges the load. */
function loadReader(sessionId, model) {
  /** @type {{ used: number, size: number } | null} */
  let usage = null;
  return (msg) => {
    const params = msg.params;
    if (msg.method === 'session/update' && msg.id === undefined && params?.sessionId === sessionId) {
      const update = params.update;
      if (update?.sessionUpdate === 'usage_update' && isWindow(update.size) && Number.isSafeInteger(update.used) && update.used >= 0) {
        usage = { used: update.used, size: update.size };
      }
    }
    if (msg.id !== 2) return undefined;
    const loaded = msg.result;
    return !msg.error && loaded?.sessionId === sessionId && baseModel(loaded.models?.currentModelId) === baseModel(model) ? usage : null;
  };
}

/** Read initialization, then the load response and its session updates. */
function lookupReader({ sessionId, model, cwd, send, finish }) {
  const readLoad = loadReader(sessionId, model);
  let loading = false;
  return (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return; // ACP can log before its first JSON line.
    }
    if (msg?.jsonrpc !== '2.0') return;
    if (loading) {
      const result = readLoad(msg);
      if (result !== undefined) finish(result);
    } else if (msg.id === 1) {
      if (msg.error || msg.result?.protocolVersion !== 1 || msg.result?.agentCapabilities?.loadSession !== true) return finish(null);
      loading = true;
      send(2, 'session/load', { sessionId, cwd, mcpServers: [] });
    }
  };
}

/**
 * Load the completed session for metadata. ACP replays messages during load, so discard them and bound time and bytes.
 * The only requests are initialize and session/load, with no MCP servers or tool responses.
 * @param {string} bin
 * @param {{ cwd: string, env: NodeJS.ProcessEnv, sessionId: string, model: string, signal?: AbortSignal,
 *   spawnImpl?: typeof spawn, timeoutMs?: number }} opts
 */
export function agyContextLookup(bin, { cwd, env, sessionId, model, signal, spawnImpl = spawn, timeoutMs = LOOKUP_MS }) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(null);
    let child;
    try {
      child = spawnImpl(bin, ['acp', '--include-default-customizations=false'], { cwd, env, stdio: ['pipe', 'pipe', 'ignore'] });
    } catch {
      return resolve(null);
    }
    let bytes = 0;
    let settled = false;
    /** @type {{ used: number, size: number } | null} */
    let outcome = null;
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    const send = (id, method, params) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    const clear = () => {
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      lines.close();
      child.stdin.end();
    };
    const finish = (result) => {
      if (settled) return;
      outcome = result;
      clear();
      stopProbe(child);
    };
    const ended = () => {
      if (!settled) clear();
      resolve(signal?.aborted ? null : outcome);
    };
    const abort = () => finish(null);
    const timer = setTimeout(abort, timeoutMs);
    signal?.addEventListener('abort', abort, { once: true });
    child.on('error', abort);
    child.stdin.on('error', abort);
    child.stdout.on('error', abort);
    child.once('exit', ended);
    child.once('close', ended); // A failed spawn closes without an exit event.
    child.stdout.prependListener('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > REPLAY_BYTES) abort();
    });
    const read = lookupReader({ sessionId, model, cwd, send, finish });
    lines.on('line', (line) => {
      if (!settled) read(line);
    });
    send(1, 'initialize', { protocolVersion: 1, clientCapabilities: {} });
  });
}

/**
 * The windows agy reported, by CLI version and model: a window belongs to the model, so each is looked up once per
 * Postbox and CLI version, not once per session. A failed lookup is remembered as null, so it costs one lookup, not
 * one per turn. Held in memory only: a restart costs one more lookup per model, and loses nothing else.
 *
 * The lookup runs off the turn, once the turn’s plugin is gone. Only a later turn that resumes the same session waits
 * for one still running (settled), since two agy processes on one session is the only real conflict.
 */
export class AgyWindows {
  /** @param {{ bin: string, env: NodeJS.ProcessEnv, spawnImpl?: typeof spawn, kill?: typeof process.kill }} opts */
  constructor({ bin, env, spawnImpl, kill }) {
    this.opts = { bin, env, spawnImpl, kill };
    /** @type {Map<string, number|null>} the window, or null when agy couldn’t report one */
    this.sizes = new Map();
    /** @type {Map<string, Promise<void>>} lookups still running, by CLI version and model */
    this.running = new Map();
    /** @type {Map<string, Promise<void>>} the same lookups, by the session they read */
    this.reading = new Map();
  }

  /** A model’s window: the cited one, else the one agy reported on this CLI version, else null. */
  of(version, model) {
    return agyWindowFor(model) ?? this.sizes.get(`${version}|${model}`) ?? null;
  }

  /** Resolves once no lookup reads the session; at once when none does. */
  settled(sessionId) {
    return (sessionId && this.reading.get(sessionId)) || Promise.resolve();
  }

  /** Starts a lookup for the session’s model, unless its window is cited, known, already failed or being looked up. */
  learn({ version, cwd, sessionId, model }) {
    const key = `${version}|${model}`;
    if (!sessionId || !model || !hasLookup(version) || agyWindowFor(model) || this.sizes.has(key) || this.running.has(key)) return;
    const { bin, ...opts } = this.opts;
    const done = agyContextLookup(bin, { ...opts, cwd, sessionId, model }).then((found) => {
      this.sizes.set(key, found?.size ?? null);
      this.running.delete(key);
      if (this.reading.get(sessionId) === done) this.reading.delete(sessionId);
    });
    this.running.set(key, done);
    this.reading.set(sessionId, done);
  }
}
