// The Model field’s “Try it” (#1977): one short turn of a backend’s harness with a model, here or on a host, so a person
// finds a model that runs before a room depends on it. Only a press runs one. How it ended is kept as a turn’s is
// (server/model-runs.mjs): answered, or failed before its first step, read from the turn’s structured end. A try that
// ended for another reason (the host is away, the quota, no answer in time) is `unclear`: it says nothing of the model,
// so nothing is kept, and the person is told why. No sign-in is one of those only on Claude Code, whose stream marks
// it: on Kiro, Codex and Antigravity it’s kept as the model’s failure, as a turn’s is, with the CLI’s words, which say why.
//
// On a host it runs as any turn there does, through the daemon’s own `start`, `read` and `stop`
// (server/remote/process.mjs), so it needs no message of its own and a host on an older Postbox can run it too.

import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BACKEND_NAMES } from '../shared/agent-facts.mjs';
import { isModelId } from '../shared/model-ids.mjs';
import { cutText } from '../shared/text-parts.mjs';
import { GRACE_MS } from './adapters/process-group.mjs';
import { notItsModel } from './adapters/try-run.mjs';
import { httpError } from './helpers.mjs';
import { saysNothingOfItsModel, WHY_MAX } from './model-runs.mjs';
import { advisorFolder } from './remote/host/cleanup-advisor.mjs';
import { remoteSpawn } from './remote/process.mjs';

/**
 * How long a try may take, connecting to its host included: under the 60 s a load balancer in front of a hosted
 * Postbox commonly holds a request that has no answer yet.
 */
export const TRY_TIMEOUT_MS = 50_000;
/** How long Postbox’s close waits for what’s under way to stop: past the grace a CLI has before SIGKILL (process-group.mjs). */
const CLOSE_MS = GRACE_MS + 2000;

/**
 * How a try ended. why: the harness’s words, or Postbox’s; left out on a hosted Postbox when they’re the harness’s.
 * @typedef {{ ended: 'answered' | 'failed' | 'unclear', why?: string }} Tried
 */

export class ModelTries {
  /**
   * @param {{ adapters: import('./adapters/adapter.mjs').AdapterRegistry, runs: import('./model-runs.mjs').ModelRuns,
   *   dataDir: string, hosts?: any, hostName?: (hostId: string) => string, timeoutMs?: number, closeMs?: number }} opts
   *   runs: where how it ended is kept; hosts: the hosts’ links (server/remote/hosts.mjs)
   */
  constructor({ adapters, runs, dataDir, hosts = null, hostName = () => 'the host', timeoutMs = TRY_TIMEOUT_MS, closeMs = CLOSE_MS }) {
    this.adapters = adapters;
    this.runs = runs;
    this.dataDir = dataDir;
    this.hosts = hosts;
    this.hostName = hostName;
    this.timeoutMs = timeoutMs;
    this.closeMs = closeMs;
    /** @type {Map<string, Promise<Tried>>} each try under way, by its backend, host and model: a second press shares it */
    this.trying = new Map();
    /** @type {Set<Promise<unknown>>} each run until its process has gone, which can be after its try was answered */
    this.running = new Set();
    /** Stops what’s under way as Postbox closes. */
    this.closing = new AbortController();
  }

  /** Stops each try under way, and waits for its process to go: one still being stopped as Postbox exits would outlive it. */
  async close() {
    this.closing.abort();
    /** @type {NodeJS.Timeout | undefined} */
    let timer;
    const late = new Promise((r) => {
      timer = setTimeout(r, this.closeMs);
    });
    await Promise.race([Promise.allSettled(this.running), late]);
    clearTimeout(timer);
  }

  /**
   * Tries a model, and answers how it ended with what is kept for that backend there.
   * @param {string} backend  one Postbox runs @param {string | null} hostId  a host it has, or null for this computer
   * @param {unknown} model
   * @returns {Promise<Tried & { ran: Record<string, import('./model-runs.mjs').ModelRun> }>}
   */
  async try(backend, hostId, model) {
    if (!isModelId(model)) throw httpError(400, 'Type a model’s ID first, as the backend spells it.');
    const adapter = this.adapters.get(backend);
    const name = BACKEND_NAMES[backend] ?? backend;
    if (typeof adapter.tryModel !== 'function') throw httpError(400, `Postbox can’t try a model on ${name}.`);
    if (hostId ? !adapter.capabilities?.remote || !this.hosts : !this.adapters.runsHere(backend))
      throw httpError(409, hostId ? `${name} can’t run on a host.` : `${name} isn’t on this computer. Pick a host under Runs on.`);
    const key = JSON.stringify([backend, hostId, model]);
    let trying = this.trying.get(key);
    if (!trying) {
      trying = this.#run(adapter, name, hostId, /** @type {string} */ (model)).finally(() => this.trying.delete(key));
      this.trying.set(key, trying);
    }
    return { ...(await trying), ran: this.runs.of(backend, hostId) };
  }

  /**
   * One turn of a model with no tools, its prompt given, whose whole answer comes back: the advisor’s (child-advisor.mjs).
   * Nothing is kept of how it ended: a model that fails here may run for an agent. why: what went wrong, when it did.
   * @param {string} backend @param {string | null} hostId @param {string | null} model  null for the harness’s own @param {{ prompt: string, effort?: string }} ask
   * @param {AbortSignal} stop  the agent’s turn’s, or the time it has @returns {Promise<{ text?: string, why?: string }>}
   */
  async ask(backend, hostId, model, ask, stop) {
    const adapter = this.adapters.get(backend);
    const signal = AbortSignal.any([stop, this.closing.signal]);
    try {
      const run = /** @type {Promise<string>} */ (this.#start(adapter, hostId, /** @type {string} */ (model), signal, ask));
      this.running.add(run);
      run.catch(() => {}).finally(() => this.running.delete(run));
      return { text: String((await untilStopped(run, signal)) ?? '') };
    } catch (/** @type {any} */ e) {
      return { why: cutText(String(e?.message ?? e), WHY_MAX) };
    }
  }

  /** @param {any} adapter @param {string} name @param {string | null} hostId @param {string} model @returns {Promise<Tried>} */
  async #run(adapter, name, hostId, model) {
    const key = hostId ? `${adapter.name}@${hostId}` : adapter.name; // as ModelRuns keeps a turn’s
    const late = new AbortController();
    const timer = setTimeout(() => late.abort(), this.timeoutMs);
    const signal = AbortSignal.any([late.signal, this.closing.signal]);
    try {
      const run = this.#start(adapter, hostId, model, signal);
      this.running.add(run);
      run.catch(() => {}).finally(() => this.running.delete(run));
      await untilStopped(run, signal);
      this.runs.record(key, model, 'answered');
      return { ended: 'answered' };
    } catch (/** @type {any} */ e) {
      if (late.signal.aborted)
        return { ended: 'unclear', why: `${name} didn’t answer within ${Math.round(this.timeoutMs / 1000)} seconds, so Postbox stopped it.` };
      const why = cutText(String(e?.message ?? e), WHY_MAX);
      const said = this.runs.reasons ? { why } : {};
      if (e?.notItsModel || saysNothingOfItsModel(e)) return { ended: 'unclear', ...said };
      this.runs.record(key, model, 'failed', why);
      return { ended: 'failed', ...said };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Runs it here, in an empty folder of Postbox’s own, or on the host. Answers what the model said. An advisor’s ask runs
   * in a new empty folder outside the data folder, removed after, and on a host in a new one of its own the host removes
   * as the turn ends: its prompt is an agent’s, and a harness that can read finds nothing of the rooms beside it
   * (child-advisor.mjs).
   * @param {any} adapter @param {string | null} hostId @param {string} model @param {AbortSignal} signal @param {{ prompt: string, effort?: string }} [ask]
   */
  async #start(adapter, hostId, model, signal, ask) {
    if (hostId) return this.#onHost(adapter, hostId, model, signal, ask);
    if (ask) {
      const apart = await mkdtemp(join(tmpdir(), 'postbox-advisor-'));
      try {
        if (!signal.aborted) return await adapter.tryModel(model, { cwd: apart, signal, ask });
      } finally {
        await rm(apart, { recursive: true, force: true });
      }
      return;
    }
    const cwd = join(this.dataDir, 'model-try');
    await mkdir(cwd, { recursive: true });
    if (!signal.aborted) return adapter.tryModel(model, { cwd, signal, ...(ask ? { ask } : {}) });
  }

  /**
   * The host stays connected while its try runs; a stop it’s owed goes at its next welcome.
   * @param {any} adapter @param {string} hostId @param {string} model @param {AbortSignal} signal @param {{ prompt: string, effort?: string }} [ask]
   */
  async #onHost(adapter, hostId, model, signal, ask) {
    const why = Symbol('model try');
    this.hosts.need(hostId, why);
    try {
      const welcome = await this.hosts.ensureWelcome(hostId, { signal }).catch((/** @type {any} */ e) => {
        throw notItsModel(new Error(`Postbox couldn’t reach ${this.hostName(hostId)}: ${e?.message ?? e}`, { cause: e }));
      });
      if (signal.aborted) return;
      // An advisor’s ask runs in a new folder of its own, which the host removes as the turn ends (cleanup-advisor.mjs).
      const turn = randomUUID();
      const cwd = ask ? advisorFolder(welcome.home, turn) : `${welcome.home === '/' ? '' : welcome.home}/postbox-work/.model-try`;
      const connection = this.hosts.link(hostId);
      const spawnOnHost = (/** @type {any} */ also = {}) =>
        remoteSpawn({ connection, harness: adapter.name, folder: cwd, stdin: adapter.capabilities.remote.stdin, turn, ...also });
      return await adapter.tryModel(model, { cwd, signal, spawnOnHost, ...(ask ? { ask } : {}) });
    } finally {
      this.hosts.release(hostId, why);
    }
  }
}

/** The try’s end, or its stop: the person isn’t kept waiting while the harness winds down. @template T @param {Promise<T>} run @param {AbortSignal} signal @returns {Promise<T>} */
function untilStopped(run, signal) {
  return new Promise((resolve, reject) => {
    const stopped = () => reject(notItsModel(new Error('Postbox stopped the try.')));
    if (signal.aborted) stopped();
    signal.addEventListener('abort', stopped, { once: true });
    run.then(resolve, reject).finally(() => signal.removeEventListener('abort', stopped));
  });
}
