// #2041: the headless stream reports usage but no window. agy 1.5.19 reports both when ACP loads the same session.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { PROBE_GRACE_MS } from '../remote/host/probe-stop.mjs';
import { agyWindowFor } from './context-usage.mjs';
import { stopTurn } from './process-group.mjs';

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
 * `agy acp` in a process group of its own, stopped as one, as a turn is (process-group.mjs, #126). `gone()` resolves
 * once agy has exited and, when it was stopped, once its whole group has, so nothing of it still holds the session.
 * @param {string} bin
 * @param {{ cwd: string, env: NodeJS.ProcessEnv, spawnImpl: typeof spawn, kill: typeof process.kill }} opts
 */
function startAcp(bin, { cwd, env, spawnImpl, kill }) {
  const child = spawnImpl(bin, ['acp', '--include-default-customizations=false'], { cwd, env, stdio: ['pipe', 'pipe', 'ignore'], detached: true });
  // A failed spawn closes without an exit event.
  const exited = new Promise((r) => {
    child.once('exit', r);
    child.once('close', r);
  });
  let gone = exited;
  return {
    child,
    exited,
    gone: () => gone,
    send: (id, method, params) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'),
    /**
     * Stops the group. `now`: a turn wants the session back, so SIGKILL follows SIGINT with no grace, since a load only
     * reads; it can follow a graceful stop already under way. Either way `gone` waits for the whole group, and gives up
     * 5 s past the grace if it outlives SIGKILL (stopTurn). Escalating leaves the graceful stop's own timers running;
     * they end with the group, and only a group that outlives SIGKILL hears from both, as two warnings.
     * @param {boolean} [now]
     */
    stop(now = false) {
      // No tool shells to look for: ACP runs none for a load.
      gone = stopTurn(child, { exited, kill, list: async () => [], graceMs: now ? 0 : PROBE_GRACE_MS }).then(
        (s) => s.gone,
        () => exited,
      );
    },
  };
}

/**
 * Load the completed session for metadata. ACP replays messages during load, so discard them and bound time and bytes.
 * The only requests are initialize and session/load, with no MCP servers or tool responses. The lookup resolves only
 * once agy is gone (startAcp). It resolves undefined when it gave way to a turn of the session (signal) before it had an
 * outcome, and null when it had one and found no window.
 * @param {string} bin
 * @param {{ cwd: string, env: NodeJS.ProcessEnv, sessionId: string, model: string, signal?: AbortSignal,
 *   spawnImpl?: typeof spawn, kill?: typeof process.kill, timeoutMs?: number }} opts
 * @returns {Promise<{ used: number, size: number } | null | undefined>}
 */
export function agyContextLookup(bin, { cwd, env, sessionId, model, signal, spawnImpl = spawn, kill = process.kill, timeoutMs = LOOKUP_MS }) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(undefined);
    let acp;
    try {
      acp = startAcp(bin, { cwd, env, spawnImpl, kill });
    } catch {
      return resolve(null);
    }
    const { child } = acp;
    let bytes = 0;
    let settled = false;
    /** @type {{ used: number, size: number } | null | undefined} */
    let outcome = null;
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    const clear = () => {
      settled = true;
      clearTimeout(timer);
      lines.close();
      child.stdin.end();
    };
    // A window already found is kept even if a turn took the session back while agy was exiting.
    const ended = () => {
      signal?.removeEventListener('abort', giveWay);
      resolve(outcome);
    };
    const finish = (result, now = false) => {
      if (settled) return;
      outcome = result;
      clear();
      acp.stop(now);
      // Stopped: done once the group is gone, or stopTurn gives up on it, even if agy never exits.
      void acp.gone().then(ended);
    };
    const abort = () => finish(null);
    // Aborted: a turn of this session wants it back, so the lookup gives way at once, and a stop already under way, or
    // an agy still exiting after its answer, gets SIGKILL now instead of the rest of its grace.
    const giveWay = () => {
      if (!settled) return finish(undefined, true);
      acp.stop(true);
      void acp.gone().then(ended);
    };
    const timer = setTimeout(abort, timeoutMs);
    signal?.addEventListener('abort', giveWay, { once: true });
    for (const stream of [child, child.stdin, child.stdout]) stream.on('error', abort);
    void acp.exited
      .then(() => {
        if (!settled) clear();
        return acp.gone();
      })
      .then(ended);
    child.stdout.prependListener('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > REPLAY_BYTES) abort();
    });
    const read = lookupReader({ sessionId, model, cwd, send: acp.send, finish });
    lines.on('line', (line) => {
      if (!settled) read(line);
    });
    acp.send(1, 'initialize', { protocolVersion: 1, clientCapabilities: {} });
  });
}

/**
 * The windows agy reported, by CLI version and model: a window belongs to the model, so each is looked up once per
 * Postbox and CLI version, not once per session. A failed lookup is remembered as null, so it costs one lookup, not
 * one per turn. Held in memory only: a restart costs one more lookup per model, and loses nothing else.
 *
 * The lookup runs off the turn, once the turn’s plugin is gone. A later turn that resumes the same session takes it
 * back (settled): a lookup still reading it, or an agy still exiting, gets SIGKILL to its group with no grace, and the
 * turn waits only until the group is gone (at most 5 s if it outlives SIGKILL). A window already found is kept; a
 * lookup that gave way before finding one isn’t remembered as a failure, so a later session of that model tries again.
 */
export class AgyWindows {
  /** @param {{ bin: string, env: NodeJS.ProcessEnv, spawnImpl?: typeof spawn, kill?: typeof process.kill }} opts */
  constructor({ bin, env, spawnImpl, kill }) {
    this.opts = { bin, env, spawnImpl, kill };
    /** @type {Map<string, number|null>} the window, or null when agy couldn’t report one */
    this.sizes = new Map();
    /** @type {Map<string, Promise<void>>} lookups still running, by CLI version and model */
    this.running = new Map();
    /** @type {Map<string, { done: Promise<void>, giveWay: AbortController }>} the same lookups, by the session they read */
    this.reading = new Map();
  }

  /** A model’s window: the cited one, else the one agy reported on this CLI version, else null. */
  of(version, model) {
    return agyWindowFor(model) ?? this.sizes.get(`${version}|${model}`) ?? null;
  }

  /** Has a lookup still reading the session give way, and resolves once it’s gone; at once when none reads it. */
  settled(sessionId) {
    const reader = sessionId ? this.reading.get(sessionId) : undefined;
    if (!reader) return Promise.resolve();
    reader.giveWay.abort();
    return reader.done;
  }

  /** Starts a lookup for the session’s model, unless its window is cited, known, already failed or being looked up. */
  learn({ version, cwd, sessionId, model }) {
    const key = `${version}|${model}`;
    if (!sessionId || !model || !hasLookup(version) || agyWindowFor(model) || this.sizes.has(key) || this.running.has(key)) return;
    const { bin, ...opts } = this.opts;
    const giveWay = new AbortController();
    // A lookup that throws counts as one that found nothing, so no later turn waits on a rejection.
    const done = agyContextLookup(bin, { ...opts, cwd, sessionId, model, signal: giveWay.signal })
      .catch(() => null)
      .then((found) => {
        // A lookup that gave way before it had an outcome isn't a failure: a later session of the model tries again.
        if (found !== undefined) this.sizes.set(key, found?.size ?? null);
        this.running.delete(key);
        if (this.reading.get(sessionId)?.done === done) this.reading.delete(sessionId);
      });
    this.running.set(key, done);
    this.reading.set(sessionId, { done, giveWay });
  }
}
