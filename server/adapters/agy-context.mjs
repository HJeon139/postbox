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

function savedWindow(state, { sessionId, model, version }) {
  const saved = state?.agyContextWindow;
  return saved && saved.sessionId === sessionId && saved.model === model && saved.version === version && isWindow(saved.size) ? saved.size : null;
}

export function agyWindowOf(state, turn) {
  return savedWindow(state, turn) ?? agyWindowFor(turn.model);
}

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

/** Look up a window once per session and model. Usage and size for the initial ring come from the same ACP update. */
export async function reportAgyContext(ctx, { bin, cwd, env, spawnImpl, version, sessionId, model }, report) {
  const turn = { sessionId, model, version };
  if (!sessionId || !model || !hasLookup(version) || savedWindow(ctx.state, turn)) return;
  const found = await agyContextLookup(bin, { cwd, env, spawnImpl, sessionId, model, signal: ctx.signal });
  if (!found || ctx.signal.aborted) return;
  const saved = { ...turn, size: found.size };
  ctx.state.agyContextWindow = saved;
  ctx.saveState({ agyContextWindow: saved });
  report(Math.min(100, Math.round((found.used / found.size) * 100)));
}
