// The starter: the small process `postbox` and `npm start` are, which runs a build as its child and starts another when
// that build asks (#2964; designs/architecture/live-update.md, “The starter” and “Going back by itself”). It stays at the
// installed copy’s version while the builds move on, so what it says to them never changes (channel.mjs).

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { constants } from 'node:os';
import { join } from 'node:path';
import { lockData, STARTER_LOCK } from '../home.mjs';
import { DATA_FORMAT, FORMAT_FILE } from '../store-format.mjs';
import { copyStore, forget, letGo, settleCopy } from './before-update.mjs';
import { buildsFolder, installedCopy, isBuild, recordBuild, recordedBuild, recordOf, refusedFolder } from './builds.mjs';

/** How long a new build has to say it’s ready, from its start or from the last thing it said. */
const READY_MS = 5 * 60_000;
/** How long a start waits for the last starter to be gone: `postbox --finish` returns as its build exits, a moment before. */
const STARTER_GONE_MS = 1000;
const SIGNALS = /** @type {const} */ (['SIGINT', 'SIGTERM', 'SIGHUP']);

/**
 * What to start next: a build, with what failed before it, or an update to try, whose copy is in place.
 * @typedef {{ folder: string, failed?: import('./channel.mjs').Failed, update?: boolean }} Next
 */

/** A build’s version, or '' when its package.json can’t be read. @param {string} folder */
function versionOf(folder) {
  try {
    return String(JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')).version ?? '');
  } catch {
    return '';
  }
}
const reason = (/** @type {unknown} */ e) => (e instanceof Error ? e.message : String(e));

/** A build as a child process, in this terminal. @param {string} folder @param {string[]} flags */
function startBuild(folder, flags) {
  const child = spawn(process.execPath, [...process.execArgv, join(folder, 'bin', 'postbox.mjs'), '--started', ...flags], {
    stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
  });
  /** @type {unknown} */
  let next;
  /** @type {Promise<boolean>} */
  const ready = new Promise((done) => {
    child.on('message', (/** @type {any} */ m) => {
      build.heard();
      if (m?.postbox === 'ready') done(true);
      if (m?.postbox === 'start') next = m.folder ?? undefined; // the last one counts, and none takes it back
    });
    child.once('exit', () => done(false));
    child.once('error', () => done(false));
  });
  // Its last message can come after its exit, so the channel’s end counts too.
  const said = new Promise((done) => child.once('disconnect', () => done(undefined)));
  /** @type {Promise<number>} */
  const exited = new Promise((done) => {
    child.once('exit', (code, signal) => void said.then(() => done(code ?? 128 + constants.signals[signal ?? 'SIGKILL'])));
    child.once('error', (e) => {
      console.error(`Postbox couldn’t start ${folder}: ${e.message}`);
      done(1);
    });
  });
  const say = (/** @type {object} */ message) => new Promise((done) => child.send(message, () => done(undefined))); // if it’s gone, `exited` says so
  const build = { child, ready, exited, say, next: () => next, heard: () => {} };
  return build;
}

/** The data format the folder’s last Postbox wrote, or 0 when it doesn’t say. @param {string} dataDir */
function formatIn(dataDir) {
  try {
    return Number(JSON.parse(readFileSync(join(dataDir, FORMAT_FILE), 'utf8')).format) || 0;
  } catch {
    return 0;
  }
}

/** Takes the lock a starter holds while it runs, once the last one has let it go. @param {string} dataDir @returns {Promise<() => void>} */
async function soleStarter(dataDir) {
  for (const end = performance.now() + STARTER_GONE_MS; ; await new Promise((done) => setTimeout(done, 50))) {
    try {
      return lockData(dataDir, undefined, STARTER_LOCK);
    } catch (e) {
      if (performance.now() > end) throw e;
    }
  }
}

/**
 * @typedef {{ root: string, dataDir: string, flags: string[], fresh?: boolean, home?: string, readyMs?: number,
 *   after?: (step: string) => unknown, running?: () => void }} Options
 *   root: the installed copy. flags: for every build, beside --data. fresh: for the first alone, or an update would empty
 *   the store. running: called once, when Postbox runs. after: tests stop the starter at a step.
 */

class Starter {
  /** @param {Options} o */
  constructor({ root, dataDir, flags, fresh = false, home, readyMs = READY_MS, after = () => {}, running = () => {} }) {
    this.builds = buildsFolder(home);
    this.installed = installedCopy(root);
    this.root = root;
    this.dataDir = dataDir;
    this.flags = ['--data', dataDir, ...flags];
    this.fresh = fresh;
    this.readyMs = readyMs;
    this.after = after;
    this.running = running;
    this.stopping = false;
    /** @type {ReturnType<typeof startBuild> | null} */
    this.build = null;
    this.code = 0;
  }

  /** Passes a signal on. Between two builds, no other is started. @param {NodeJS.Signals} signal */
  signal(signal) {
    this.stopping = true;
    this.build?.child.kill(signal);
  }

  async run() {
    const release = await soleStarter(this.dataDir);
    try {
      /** @type {Next | null} */
      let next = await this.settled('It was stopped while it was starting.');
      while (next && !this.stopping) next = next.update ? await this.tryUpdate(next.folder) : await this.runBuild(next);
      return this.code;
    } finally {
      release();
    }
  }

  /** Runs it holding the data folder’s lock, which is refused while another Postbox has it. @template T @param {() => T | Promise<T>} does */
  async locked(does) {
    const release = lockData(this.dataDir);
    try {
      return await does();
    } finally {
      release();
    }
  }

  /** The build this start runs: the one the installed copy moved to, or the installed copy. */
  async chosen() {
    const refused = refusedFolder(this.builds);
    if (refused) console.error(`Postbox runs the version you installed, and none it updated to: ${refused}.`);
    const recorded = refused ? null : await recordedBuild(this.builds, this.installed);
    if (!recorded || recorded.fits) return recorded?.build ?? this.root;
    if (formatIn(this.dataDir) <= DATA_FORMAT) return this.root;
    console.error(`Postbox runs ${versionOf(recorded.build)}, which it updated to: the copy you installed or changed since can’t open your conversations.`);
    return recorded.build;
  }

  /** Whether a folder is a build Postbox runs. @param {unknown} folder @returns {folder is string} */
  runs(folder) {
    return !refusedFolder(this.builds) && isBuild(this.builds, folder);
  }

  drop() {
    letGo(this.dataDir);
    forget(this.dataDir);
  }

  /** @param {string} folder */
  start(folder) {
    this.build = startBuild(folder, this.fresh ? [...this.flags, '--fresh'] : this.flags);
    this.fresh = false;
    return this.build;
  }

  /** Runs a build until it exits. @param {Next} next */
  async runBuild({ folder, failed }) {
    const build = this.start(folder);
    if (!(await build.ready)) {
      const code = await build.exited;
      if (folder !== this.root && !this.stopping)
        console.error(
          `Postbox ${versionOf(folder)}, which it updated to, didn’t start. To run the version you installed instead, delete ${recordOf(this.builds, this.installed)} and start Postbox again.`,
        );
      return this.ended(code);
    }
    if (failed) await build.say({ postbox: 'failed', ...failed });
    return this.goes(build, folder);
  }

  /** @param {number} code */
  ended(code) {
    this.code = code;
    return null;
  }

  /** Lets a build that’s ready go, and waits until it exits: for good, or for the build it asked for. @param {ReturnType<typeof startBuild>} build @param {string} folder @returns {Promise<Next | null>} */
  async goes(build, folder) {
    await build.say({ postbox: 'go' });
    await this.after('go');
    this.running();
    this.running = () => {};
    forget(this.dataDir);
    await this.after('forgotten');
    const code = await build.exited;
    const wanted = build.next();
    return wanted === undefined || this.stopping ? this.ended(code) : this.prepare(folder, wanted, code);
  }

  /** Copies the store before the next build opens it. If that can’t be done, the same build runs on. @param {string} folder @param {unknown} wanted @param {number} code @returns {Promise<Next>} */
  async prepare(folder, wanted, code) {
    const version = this.runs(wanted) ? versionOf(wanted) : '';
    if (!this.runs(wanted) || !version) return { folder, failed: { version, why: 'It isn’t a build Postbox can run.' } };
    if (code !== 0) return { folder, failed: { version, why: 'Postbox couldn’t close first.' } };
    const update = { from: { version: versionOf(folder), folder }, to: { version, folder: wanted }, by: this.installed.root };
    return this.locked(async () => {
      try {
        await copyStore(this.dataDir, update, this.after);
      } catch (e) {
        return { folder, failed: { version, why: `Postbox couldn’t copy its data first: ${reason(e)}.` } };
      }
      await this.after('named');
      return { folder: wanted, update: true };
    });
  }

  /** Starts a new build that can still be gone back from. @param {string} folder @returns {Promise<Next | null>} */
  async tryUpdate(folder) {
    const build = this.start(folder);
    /** @type {NodeJS.Timeout | undefined} */
    let timer;
    const late = new Promise((done) => {
      build.heard = () => {
        clearTimeout(timer);
        timer = setTimeout(() => done('late'), this.readyMs);
      };
      build.heard();
    });
    const answer = await Promise.race([build.ready, late]);
    build.heard = () => {};
    clearTimeout(timer);
    let why = answer === 'late' ? 'It wasn’t ready in time.' : 'It stopped while it was starting.';
    if (answer === true) {
      await this.after('ready');
      try {
        recordBuild(this.builds, this.installed, folder);
        await this.after('recorded');
        letGo(this.dataDir);
        await this.after('let go');
        return this.goes(build, folder);
      } catch (e) {
        why = `Postbox couldn’t record it: ${reason(e)}.`;
      }
    }
    build.child.kill('SIGKILL'); // what it wrote goes, so it has nothing to finish
    this.code = await build.exited;
    return this.settled(why);
  }

  /**
   * Settles whatever an update left, and gives the build to run. The files go back to what they were, and a record that
   * this copy’s update made goes back to the build before it. Any other is another copy’s, or the person’s own doing.
   * @param {string} why  said when an update is gone back from @returns {Promise<Next>}
   */
  settled(why) {
    return this.locked(async () => {
      const left = settleCopy(this.dataDir);
      if (!left?.putBack) {
        if (left) this.drop();
        return { folder: await this.chosen() };
      }
      await this.after('put back');
      const { from, to, by } = left;
      const record = by === this.installed.root ? await recordedBuild(this.builds, this.installed) : null;
      // It still says which installed version it was made for, so one installed since isn’t passed over.
      if (record?.build === to.folder) recordBuild(this.builds, record.of, this.runs(from.folder) ? from.folder : null);
      await this.after('recorded the old');
      this.drop();
      await this.after('let go of the old');
      return { folder: await this.chosen(), failed: { version: to.version, why } };
    });
  }
}

/** Runs Postbox until it stops, through any updates. Returns the exit code. @param {Options} o */
export async function runStarter(o) {
  const starter = new Starter(o);
  for (const signal of SIGNALS) process.on(signal, () => starter.signal(signal));
  try {
    return await starter.run();
  } catch (e) {
    console.error(reason(e));
    return 1;
  }
}
