// The models each backend offers, asked of its own harness when a sheet with a model field opens, instead of a list
// Postbox keeps or one read once at start. The last list each gave is kept in the data folder, so it’s what the
// backend offers after a restart, and what the field suggests when the harness can’t list just then. For an agent
// that runs on a host, the harness asked is the host’s own CLI, through its daemon (#1304), and its list is kept
// apart, per host.

import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { cutText } from '../shared/text-parts.mjs';
import { httpError } from './helpers.mjs';
import { keepListsCurrent } from './model-refresh.mjs';
import { ModelRuns } from './model-runs.mjs';
import { ModelTries } from './model-try.mjs';
import { PROBE_GRACE_MS } from './remote/host/probe-stop.mjs';
import { hostModels } from './remote/hosts-models.mjs';

/** How long a list is used before the harness is asked again. */
const FRESH_MS = 60_000;
/** How long close waits for a listing to end: past the grace its CLI has before SIGKILL. */
const CLOSE_MS = PROBE_GRACE_MS + 1000;

/** @typedef {import('./remote/hosts-models.mjs').NotListed} NotListed */
/** Each reason a host gives no list (hosts-models.mjs); any other failure is not-listed. */
const WHY = ['unreachable', 'outdated', 'no-cli', 'not-listed'];

export class ModelLists {
  /**
   * @param {import('./adapters/adapter.mjs').AdapterRegistry} adapters
   * @param {{ file: string, now?: () => number, listOnHost?: (hostId: string, backend: string) => Promise<string[]>,
   *   hostIds?: () => string[], reasons?: boolean, tries?: (runs: ModelRuns) => ModelTries }} opts  file: where the last lists are kept; listOnHost: what a
   *   host’s CLI lists (server/remote/hosts-models.mjs); hostIds: the hosts Postbox has, so a deleted one’s lists are
   *   forgotten; reasons: whether an answer carries a failed model’s reason (server/model-runs.mjs), false when hosted;
   *   tries: what runs the field’s “Try it” (server/model-try.mjs), given the record it keeps
   */
  constructor(adapters, { file, now = Date.now, listOnHost, hostIds, reasons, tries }) {
    // How each model’s last turn ended, kept beside the lists and answered with them (server/model-runs.mjs).
    this.runs = new ModelRuns({ file: join(dirname(file), 'model-runs.json'), now, hostIds, reasons });
    this.tries = tries?.(this.runs) ?? null;
    this.adapters = adapters;
    this.file = file;
    this.now = now;
    this.listOnHost = listOnHost;
    this.hostIds = hostIds;
    /** @type {Map<string, number>} when each host’s harness last listed, by `backend@hostId` */
    this.hostListedAt = new Map();
    /** @type {Map<string, Promise<{ models?: string[], why?: NotListed }>>} each host’s listing under way */
    this.hostAsking = new Map();
    // By adapter, not by name: an adapter registered again under a name is a harness to ask afresh.
    /** @type {WeakMap<object, number>} when each adapter’s harness last listed */
    this.listedAt = new WeakMap();
    /** @type {WeakMap<object, Promise<string[]>>} the listing under way for each adapter */
    this.asking = new WeakMap();
    /** @type {Map<AbortController, Promise<string[]>>} each listing under way here, by what stops it */
    this.stops = new Map();
    /** Whether Postbox has closed, after which nothing is listed here or kept (close). */
    this.closed = false;
  }

  /**
   * Postbox is closing: a listing under way here stops its CLI, which would outlive Postbox, and none starts after. A
   * list a host gives from now on still answers its ask, but isn’t kept, since the data folder may be gone by then
   * (#1530: a test’s teardown removed it, and the late write logged an error in the next test). Resolves once the
   * listings and tries under way have stopped (server/model-try.mjs), or CLOSE_MS has passed for a listing.
   */
  async close() {
    this.closed = true;
    const listings = [...this.stops.values()];
    for (const stop of this.stops.keys()) stop.abort();
    const tried = this.tries?.close();
    this.runs.close();
    /** @type {NodeJS.Timeout | undefined} */
    let timer;
    const late = new Promise((r) => {
      timer = setTimeout(r, CLOSE_MS);
    });
    await Promise.all([tried, Promise.race([Promise.all(listings), late])]);
    clearTimeout(timer);
  }

  /**
   * Follows the turns: how each model’s end (server/model-runs.mjs), and the lists asked again beside them
   * (server/model-refresh.mjs). @param {any} rt
   */
  listen(rt) {
    this.runs.listen(rt);
    keepListsCurrent(rt, this);
  }

  /** Offers each backend the last list its harness gave, as Postbox starts. Asks no harness. */
  seed() {
    const kept = this.#kept();
    for (const name of this.adapters.names()) if (Object.hasOwn(kept, name) && Array.isArray(kept[name])) this.#offer(name, kept[name]);
  }

  /**
   * A backend’s models, and whether its harness listed them just now (fresh) or they’re the last it listed. With a
   * hostId, the host’s, and why they’re not fresh when they aren’t.
   * With them, how the last turn with each model ended there (`ran`, server/model-runs.mjs), which a harness’s list
   * can’t say: it lists what it knows, not what this sign-in may run (#1977).
   * @param {string} backend @param {unknown} [hostId]
   * @param {{ wait?: boolean, again?: boolean }} [how]  wait: false answers with the last list, if there is one, and asks
   *   nothing; again: asks the harness even if it listed within FRESH_MS, as when its CLI has changed since
   * @returns {Promise<{ models: string[], fresh: boolean, why?: NotListed, ran?: Record<string, import('./model-runs.mjs').ModelRun> }>}
   */
  async list(backend, hostId = null, { wait = true, again = false } = {}) {
    const host = this.#place(backend, hostId);
    const last = wait ? [] : this.last(backend, host);
    const listed = last.length ? { models: last, fresh: false } : await this.#list(backend, host, again);
    const ran = this.runs.of(backend, host);
    // Left out while no turn has said anything, so an answer is as it was until one has.
    return Object.keys(ran).length ? { ...listed, ran } : listed;
  }

  /**
   * What the page asks of a backend’s models (server/index.mjs): the list, or one model tried.
   * @param {string} asked  models or try @param {string} backend @param {any} body
   */
  answer(asked, backend, body) {
    const hostId = body?.hostId ?? null;
    return asked === 'try' ? this.try(backend, hostId, body?.model) : this.list(backend, hostId);
  }

  /**
   * Tries a model with one short turn, as the field’s “Try it” asks (server/model-try.mjs).
   * @param {string} backend @param {unknown} hostId @param {unknown} model
   */
  async try(backend, hostId, model) {
    const host = this.#place(backend, hostId);
    if (!this.tries) throw httpError(400, 'Postbox can’t try models here.');
    return this.tries.try(backend, host, model);
  }

  /**
   * Refuses a request about the models of a backend Postbox doesn’t run, or of a host it doesn’t have, whose lists are
   * then forgotten. @param {string} backend @param {unknown} hostId @returns {string | null} the host’s ID, or null for this computer
   */
  #place(backend, hostId) {
    if (!this.adapters.names().includes(backend)) throw httpError(404, `“${cutText(String(backend), 40)}” isn’t one Postbox runs.`);
    if (hostId !== null && (typeof hostId !== 'string' || !/^[\w-]{1,64}$/.test(hostId)))
      throw httpError(400, 'hostId must be a host’s ID, or null for this computer.');
    if (hostId !== null && this.hostIds && !this.hostIds().includes(hostId)) {
      for (const key of this.hostListedAt.keys()) if (key.endsWith(`@${hostId}`)) this.hostListedAt.delete(key);
      throw httpError(404, 'That host isn’t one Postbox has. Pick another under Runs on.');
    }
    return hostId;
  }

  /** The last list a backend’s harness gave, here or on a host. @param {string} backend @param {string | null} hostId @returns {string[]} */
  last(backend, hostId) {
    if (hostId === null) return this.adapters.get(backend).capabilities?.models ?? [];
    const kept = this.#kept()[`${backend}@${hostId}`];
    return Array.isArray(kept) ? kept : [];
  }

  /**
   * @param {string} backend @param {string | null} hostId @param {boolean} again
   * @returns {Promise<{ models: string[], fresh: boolean, why?: NotListed }>}
   */
  async #list(backend, hostId, again) {
    const adapter = this.adapters.get(backend);
    if (hostId !== null) return this.#onHost(adapter, backend, hostId, again);
    const last = () => this.last(backend, null);
    // One that runs only on a host has no CLI here to ask.
    if (typeof adapter.listModels !== 'function' || !this.adapters.runsHere(backend)) return { models: last(), fresh: false };
    const at = this.listedAt.get(adapter);
    if (!again && at !== undefined && this.now() - at < FRESH_MS) return { models: last(), fresh: true };
    let asking = this.asking.get(adapter);
    if (!asking) {
      const stop = new AbortController();
      asking = Promise.resolve()
        .then(() => (this.closed ? [] : adapter.listModels(undefined, stop.signal)))
        // A harness that throws instead of answering couldn’t list, as one that answers nothing: the field says so.
        .catch(() => [])
        .then((/** @type {string[]} */ models) => {
          if (models.length) this.#listed(adapter, backend, models);
          return models;
        })
        .finally(() => {
          this.stops.delete(stop);
          this.asking.delete(adapter);
        });
      this.asking.set(adapter, asking);
      this.stops.set(stop, asking);
    }
    const models = await asking;
    return models.length ? { models, fresh: true } : { models: last(), fresh: false };
  }

  /**
   * The models a backend’s harness on a host offers: asked through the adapter, so it offers what it would from its
   * CLI here (Codex adds auto), from what the host’s CLI lists.
   * @param {any} adapter @param {string} backend @param {string} hostId @param {boolean} again
   * @returns {Promise<{ models: string[], fresh: boolean, why?: NotListed }>}
   */
  async #onHost(adapter, backend, hostId, again) {
    const key = `${backend}@${hostId}`;
    const last = () => this.last(backend, hostId);
    // One that can’t run on a host has no harness there to ask.
    if (!adapter.capabilities?.remote || typeof adapter.listModels !== 'function' || !this.listOnHost)
      return { models: last(), fresh: false, why: 'not-listed' };
    const at = this.hostListedAt.get(key);
    if (!again && at !== undefined && this.now() - at < FRESH_MS) return { models: last(), fresh: true };
    let asking = this.hostAsking.get(key);
    if (!asking) {
      const listOnHost = /** @type {NonNullable<typeof this.listOnHost>} */ (this.listOnHost);
      asking = Promise.resolve()
        .then(() => adapter.listModels(() => listOnHost(hostId, backend)))
        .then(
          (/** @type {string[]} */ models) => {
            if (!models.length) return { why: /** @type {NotListed} */ ('not-listed') };
            this.hostListedAt.set(key, this.now());
            this.#changed(backend, hostId, models);
            this.#keep(key, models);
            return { models };
          },
          (e) => {
            if (e?.code === 'no-host') throw httpError(404, 'That host isn’t one Postbox has. Pick another under Runs on.');
            return { why: /** @type {NotListed} */ (WHY.includes(e?.code) ? e.code : 'not-listed') };
          },
        )
        .finally(() => this.hostAsking.delete(key));
      this.hostAsking.set(key, asking);
    }
    const r = await asking;
    return r.models ? { models: r.models, fresh: true } : { models: last(), fresh: false, why: r.why };
  }

  /** A list of other models than the last one has the ones that kept failing tried again. @param {string} backend @param {string | null} hostId @param {string[]} models */
  #changed(backend, hostId, models) {
    const sorted = (/** @type {string[]} */ ids) => JSON.stringify([...ids].sort());
    if (sorted(models) !== sorted(this.last(backend, hostId))) this.runs.tryAgain(backend, hostId);
  }

  #listed(adapter, backend, models) {
    this.listedAt.set(adapter, this.now());
    this.#changed(backend, null, models);
    adapter.capabilities = { ...adapter.capabilities, models };
    this.#keep(backend, models);
  }

  /**
   * Keeps a list in the data folder, by its key: a backend’s name, or `backend@hostId` for a host’s. Keeping it is for
   * a restart: a write that fails is logged, and the answer still has the list.
   */
  #keep(key, models) {
    if (this.closed) return;
    try {
      const kept = { ...this.#kept(), [key]: models };
      // A deleted host’s lists go: no sheet can ask for them again.
      const hosts = this.hostIds?.();
      if (hosts) for (const k of Object.keys(kept)) if (k.includes('@') && !hosts.includes(k.slice(k.indexOf('@') + 1))) delete kept[k];
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(kept)}\n`);
      renameSync(tmp, this.file);
    } catch (e) {
      console.error(`Postbox couldn’t keep ${key}’s models in ${this.file}: ${e instanceof Error ? e.message : e}. They’re listed again after a restart.`);
    }
  }

  /** What the backend offers: the page and the server read capabilities.models (adapter.mjs). */
  #offer(backend, models) {
    const adapter = this.adapters.get(backend);
    adapter.capabilities = { ...adapter.capabilities, models };
  }

  /** @returns {Record<string, string[]>} */
  #kept() {
    try {
      const kept = JSON.parse(readFileSync(this.file, 'utf8'));
      return kept && typeof kept === 'object' && !Array.isArray(kept) ? kept : {};
    } catch {
      return {}; // None kept yet, or a file that isn’t ours to read: every harness is asked again.
    }
  }
}

/**
 * The lists of a Postbox whose data folder is dataDir, each backend offering the last list it gave: built as Postbox
 * starts, before its runtime, which it reads only once a list is asked for.
 * @param {string} dataDir @param {import('./adapters/adapter.mjs').AdapterRegistry} adapters
 * @param {any} hosts  the hosts’ links (server/remote/serve.mjs) @param {() => any} rt  the runtime, once there is one
 * @param {boolean} [reasons]  whether an answer carries a failed model’s reason: not on a hosted Postbox, where it
 *   would reach everyone signed in (server/model-runs.mjs)
 */
export function modelListsIn(dataDir, adapters, hosts, rt, reasons = true) {
  const models = new ModelLists(adapters, {
    file: join(dataDir, 'model-lists.json'),
    listOnHost: (hostId, backend) => hostModels(hosts, hostId, backend),
    hostIds: () => Object.keys(rt().s.hosts ?? {}),
    reasons,
    tries: (runs) => new ModelTries({ adapters, runs, dataDir, hosts, hostName: (id) => rt().s.hosts?.[id]?.name ?? 'the host' }),
  });
  models.seed();
  adapters.models = models; // which of them an agent may name for a temporary one (child-model.mjs)
  return models;
}
