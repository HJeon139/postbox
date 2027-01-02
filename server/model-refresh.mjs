// Keeps each harness’s list of models current with no sheet opened (designs/architecture/model-tiers.md, “Keeping lists
// current”). A harness is asked beside a turn as it starts, never before it, so no turn waits for a list.

import { realpath, stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';

/** How old a list may be before a turn that starts asks again, when its CLI hasn’t changed. */
const LISTED_MS = 60 * 60_000;
/** How soon a harness that gave no list is asked again. */
const AGAIN_MS = 60_000;

/**
 * What tells one installed version of a CLI from another: its real file, when it was written, and its size. An update
 * replaces the file, or the link to it. Null when the CLI isn’t found.
 * @param {string | undefined} bin  a path, or a name on the PATH @param {Record<string, string | undefined>} [env]
 * @returns {Promise<string | null>}
 */
export async function cliStamp(bin, env = process.env) {
  if (!bin) return null;
  const paths = isAbsolute(bin) ? [bin] : (env.PATH ?? '').split(delimiter).map((dir) => join(dir, bin));
  for (const path of paths) {
    try {
      const file = await realpath(path);
      const { mtimeMs, size } = await stat(file);
      return `${file} ${mtimeMs} ${size}`;
    } catch {
      // Not in this folder: the next one on the PATH may have it.
    }
  }
  return null;
}

/** The version of a harness’s CLI a connected host found, from its welcome. @param {any} rt @param {string} hostId @param {string} backend */
const versionOn = (rt, hostId, backend) => rt.hosts?.status(hostId)?.welcome?.harnesses?.find((/** @type {any} */ h) => h.name === backend)?.version ?? null;

/** The harnesses that room agents run on a host, or here with null. @param {any} rt @param {string | null} hostId @returns {Set<string>} */
function usedOn(rt, hostId) {
  const there = Object.values(rt.s.personas ?? {}).filter((/** @type {any} */ p) => !p.retired && !p.child && (p.remote?.hostId ?? null) === hostId);
  return new Set(there.map((/** @type {any} */ p) => p.backend));
}

/**
 * Asks a harness for its models again as Postbox starts, as a host connects, and beside each turn that
 * starts: when its CLI changed since the last ask, or that was an hour ago.
 * @param {any} rt @param {import('./model-lists.mjs').ModelLists} lists
 * @param {{ now?: () => number, stamp?: (bin: string | undefined) => Promise<string | null> }} [o]
 */
export function keepListsCurrent(rt, lists, { now = Date.now, stamp = cliStamp } = {}) {
  /** @type {Map<string, { at: number, cli: string | null, listed: boolean }>} the last ask of each harness, by place */
  const asks = new Map();

  /** @param {string} backend @param {string | null} hostId */
  async function refresh(backend, hostId) {
    if (!rt.adapters.names().includes(backend)) return;
    const adapter = rt.adapters.get(backend);
    if (typeof adapter.listModels !== 'function' || (!hostId && !rt.adapters.runsHere(backend))) return;
    const cli = hostId ? versionOn(rt, hostId, backend) : await stamp(adapter.bin);
    const key = `${backend}@${hostId ?? ''}`;
    const last = asks.get(key);
    if (last && last.cli === cli && now() - last.at < (last.listed ? LISTED_MS : AGAIN_MS)) return;
    if (last && last.cli !== cli) lists.runs?.tryAgain(backend, hostId); // what failed on the old one may run on this
    const ask = { at: now(), cli, listed: true }; // kept before the answer, so turns that start together ask once
    asks.set(key, ask);
    ask.listed = (await lists.list(backend, hostId, { again: true })).fresh;
  }

  const ask = (/** @type {string} */ backend, /** @type {string | null} */ hostId) =>
    void refresh(backend, hostId).catch((e) =>
      console.error(`Postbox couldn’t ask ${backend} for its models: ${e?.message ?? e}. It goes on with the last list.`),
    );
  rt.bus.on('turn.started', (/** @type {{ backend: string, hostId: string | null }} */ p) => ask(p.backend, p.hostId));
  rt.hosts?.on('status', (/** @type {string} */ hostId) => {
    if (rt.hosts.status(hostId)?.state === 'connected') for (const backend of usedOn(rt, hostId)) ask(backend, hostId);
  });
  for (const backend of usedOn(rt, null)) ask(backend, null);
}
