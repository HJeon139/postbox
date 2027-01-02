// What the button beside the version is about (#2964; designs/architecture/live-update.md, “Looking for a release” and
// “The click”): a look for a newer signed release each hour, and, once the person has confirmed one, getting it, letting
// turns end and asking the starter for it. Nothing here starts an update by itself, and no tool, setting or message does.

import { existsSync, rmSync } from 'node:fs';
import { finishTurns, sessionsUnderWay } from '../finish-turns.mjs';
import { httpError } from '../helpers.mjs';
import { markUsed } from './builds.mjs';
import { download } from './download.mjs';
import { claimedVersion, isPackageOf, readRelease } from './release.mjs';
import { RELEASES, SIGSTORE } from './release-source.mjs';
import { clearBuilds, unpackBuild } from './unpack.mjs';

const FIRST_LOOK_MS = 60_000;
const LOOK_MS = 60 * 60_000;
const STATEMENT = { limit: 256 * 1024, timeoutMs: 10_000 };
const PACKAGE = { limit: 50 * 1024 * 1024, timeoutMs: 10 * 60_000 };
/** How long turns get to end, as `postbox --finish` gives them. */
const LIMIT_MS = 30 * 60_000;

/**
 * What the page shows. major: a new major version; oneWay: it raises the data format, so this version can’t open the
 * conversations again; why: changed (this copy), gone (the Node this runs on), download,
 * verify, unpack, node or start; said: what the starter said of a start; again: whether it can be tried again.
 * @typedef {{ state: 'offered', version: string, major: boolean, oneWay: boolean } | { state: 'getting' | 'finishing' | 'closing', version: string }
 *   | { state: 'failed', version: string, why: string, said?: string, again: boolean } | { state: 'unverified' } | null} Shown
 */

const parts = (/** @type {string} */ version) => version.split('.').map(Number);
/** Whether a version is newer than another. @param {string} a @param {string} b */
function newer(a, b) {
  const [x, y] = [parts(a), parts(b)];
  const first = x.findIndex((n, i) => n !== y[i]);
  return first !== -1 && x[first] > y[first];
}

const STEPS = new Map([
  ['UNVERIFIED', 'verify'],
  ['NODE', 'node'],
]);
/** Which of its steps an update failed at. @param {any} e */
const stepOf = (e) => STEPS.get(e.code) ?? e.step ?? 'download';

export class Updates {
  /** @type {Shown} */
  #shown = null;
  /** @type {Map<string, import('./release.mjs').Release>} each release offered since the start, by version */
  #offered = new Map();
  /** @type {AbortController | null} the update under way; aborted, it goes on as before */
  #going = null;
  /** @type {NodeJS.Timeout | undefined} */
  #timer;
  #stopped = false;

  /**
   * @param {{ rt: any, root: string, builds: string, version: string, format: number, startNext: (folder: string | null) => Promise<unknown>,
   *   bye: () => unknown, failed?: import('./channel.mjs').Failed | null, source?: import('./release-source.mjs').Source,
   *   trust?: import('./signed-statement.mjs').Trust, limitMs?: number, everyMs?: number, node?: string, may?: () => Promise<boolean> }} o
   *   root, version, format: this build’s; startNext: asks the starter for a build, or for none after all; bye: closes; failed: what didn’t start
   *   before this; may: whether this copy can be updated now; node: what the starter runs each build with; source, trust, limitMs, everyMs: tests pass theirs
   */
  constructor({ source = RELEASES, trust = SIGSTORE, limitMs = LIMIT_MS, failed = null, node = process.execPath, may = async () => true, ...o }) {
    this.o = { ...o, source, trust, limitMs, node, may };
    this.failedVersion = failed?.version ?? null;
    if (failed) this.#shown = { state: 'failed', version: failed.version, why: 'start', said: failed.why, again: false };
  }

  get shown() {
    return this.#shown;
  }

  /** @param {Shown} shown */
  #show(shown) {
    if (JSON.stringify(shown) === JSON.stringify(this.#shown)) return;
    this.#shown = shown;
    this.o.rt.store.tellStatus();
  }

  /** Looks a minute from now, then each hour, until stop(). */
  watch() {
    const next = (/** @type {number} */ ms) => {
      this.#timer = setTimeout(async () => {
        await this.look();
        if (!this.#stopped) next(LOOK_MS);
      }, ms).unref();
    };
    next(FIRST_LOOK_MS);
  }

  /** What didn’t start can be tried again once its release is known to be there. @param {Shown} found */
  #stays(found) {
    const failed = this.#shown?.state === 'failed' ? this.#shown : null;
    if (!failed || (found?.state === 'offered' && found.version !== failed.version)) return false;
    if (this.#offered.has(failed.version)) this.#show({ ...failed, again: true });
    return true;
  }

  /** Asks GitHub for the newest release. What can’t be reached says nothing, and leaves what is shown. */
  async look() {
    const { source, builds, root, may } = this.o;
    /** @type {Buffer | null} */
    let text = null;
    try {
      markUsed(builds, root);
      if (await may()) text = await download(source.statement, { from: source, ...STATEMENT });
    } catch (e) {
      if (/** @type {any} */ (e).status !== 404) return;
    }
    const found = this.#judge(text);
    if (this.#going || this.#stopped) return; // a click came first
    if (!this.#stays(found)) this.#show(found);
  }

  /** What a statement is worth showing as. @param {Buffer | null} text @returns {Shown} */
  #judge(text) {
    if (!text) return null;
    const { version, format, trust } = this.o;
    try {
      const release = readRelease(text.toString('utf8'), { trust });
      if (!newer(release.version, version)) return null;
      if (!this.#going) this.#offered.set(release.version, release); // signed again, it’s the last one that’s there
      if (release.version === this.failedVersion) return null;
      return this.#offer(release, format);
    } catch {
      const claimed = claimedVersion(text.toString('utf8'));
      return claimed && !newer(claimed, version) ? null : { state: 'unverified' };
    }
  }

  /** @param {import('./release.mjs').Release} release @param {number} format @returns {Shown} */
  #offer(release, format) {
    return { state: 'offered', version: release.version, major: parts(release.version)[0] > parts(this.o.version)[0], oneWay: release.format > format };
  }

  /** What an update now waits for, and what it stops: jobs and `!` commands on this computer. A host’s run on. */
  touches() {
    const { rt } = this.o;
    const jobs = Object.values(rt.store.state.sessions).flatMap((/** @type {any} */ se) =>
      (se.jobs ?? [])
        .filter((/** @type {any} */ j) => j.state === 'running' && !j.host)
        .map((/** @type {any} */ j) => ({ sessionId: se.id, label: String(j.label ?? 'Background job') })),
    );
    const commands = [...rt.work.shellRuns.values()].map((/** @type {any} */ run) => ({ sessionId: null, label: `! ${run.command}` }));
    return { agents: sessionsUnderWay(rt), jobs: [...jobs, ...commands] };
  }

  /** The person confirmed this version. Answers at once: what follows is in what the page shows. @param {unknown} version */
  start(version) {
    const release = typeof version === 'string' ? this.#offered.get(version) : undefined;
    if (!release) throw httpError(409, 'Postbox isn’t offering that version. Close this and look at the button again.');
    if (this.#going || this.#stopped || this.o.rt.running.finishing) throw httpError(409, 'Postbox is already stopping or updating.');
    this.#going = new AbortController();
    if (version === this.failedVersion) this.failedVersion = null; // the person chose to try it again
    this.#show({ state: 'getting', version: release.version });
    void this.#run(release, this.#going);
  }

  /** Everything goes on as before: agents start turns again, and what waited is given. */
  cancel() {
    if (!this.#going || this.#stopped || this.#shown?.state === 'closing')
      throw httpError(409, 'There’s no update to cancel: Postbox is already closing, or none is under way.');
    const version = /** @type {any} */ (this.#shown).version;
    this.#end();
    this.#show(this.#offer(/** @type {any} */ (this.#offered.get(version)), this.o.format));
  }

  /** Postbox stops for another reason, such as `postbox --finish`: no update starts from here on. */
  stop() {
    this.#stopped = true;
    clearTimeout(this.#timer);
    this.#going?.abort();
    if (this.#shown?.state === 'closing') void this.o.startNext(null);
    else this.#show(null);
  }

  /** Lets go of the update under way, and opens the inboxes if they were held. */
  #end() {
    const { rt } = this.o;
    this.#going?.abort();
    this.#going = null;
    if (!rt.running.finishing) return;
    rt.running.resume();
    for (const id of rt.delivery.sessionIds()) rt.delivery.wake(id);
  }

  /** Throws when the starter could start no build, as after an upgrade of Node that deleted the one it runs on. */
  #checkNode() {
    if (!existsSync(this.o.node)) throw Object.assign(new Error(`${this.o.node} isn’t there anymore.`), { step: 'gone' });
  }

  /** @param {import('./release.mjs').Release} release @param {AbortController} going */
  async #run(release, going) {
    const { rt, limitMs, everyMs, startNext, bye, may } = this.o;
    let folder = '';
    try {
      if (!(await may())) throw Object.assign(new Error('This copy of Postbox was changed since.'), { step: 'changed' });
      this.#checkNode();
      folder = await this.#get(release, going.signal);
      if (going.signal.aborted) return;
      this.#show({ state: 'finishing', version: release.version });
      const end = performance.now() + limitMs;
      await finishTurns(rt, { everyMs, until: () => going.signal.aborted || performance.now() >= end });
      if (going.signal.aborted || rt.closing) return;
      this.#checkNode(); // again: turns may have taken a while to end
      this.#show({ state: 'closing', version: release.version });
      // Asked before the close, so that a close that crashes ends in a start of this build again.
      await startNext(folder);
      await bye();
    } catch (e) {
      if (going.signal.aborted) return;
      console.warn(`Postbox couldn’t update to v${release.version}: ${e instanceof Error ? e.message : e}`);
      this.#end();
      this.#show({ state: 'failed', version: release.version, why: stepOf(e), again: true });
    } finally {
      // No other Postbox has this folder: each unpacking has its own.
      if (folder && this.#shown?.state !== 'closing') rmSync(folder, { recursive: true, force: true });
    }
  }

  /** The release’s build, in its folder. @param {import('./release.mjs').Release} release @param {AbortSignal} signal */
  async #get(release, signal) {
    const { source, builds, root } = this.o;
    const bytes = await download(source.packageOf(release), { from: source, signal, ...PACKAGE });
    if (!isPackageOf(release, bytes)) throw Object.assign(new Error('What came isn’t the package that was signed.'), { code: 'UNVERIFIED' });
    try {
      const folder = await unpackBuild(bytes, { release, builds, root, signal });
      clearBuilds(builds, root, folder);
      return folder;
    } catch (e) {
      throw Object.assign(/** @type {Error} */ (e), { step: 'unpack' });
    }
  }
}
