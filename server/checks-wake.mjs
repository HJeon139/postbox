// A wake that waits for a pull request’s checks (#1614): schedule_wake { checks }. An agent that looked at its checks
// with timed wakes spent a turn on each look, and most found nothing new (the steering experiment’s waste-ci-poll, 5 of
// 5 rooms). Postbox reads the checks itself between turns, with the person’s gh, and wakes the agent once, when they’ve
// all ended, with what they found. The schedule’s own time is the limit: past it, the wake fires as any other does.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { cutText } from '../shared/text-parts.mjs';

/** How often a wake’s checks are read. GitHub’s own `gh pr checks --watch` reads every 10 s; one agent’s wait needs less. */
const POLL_MS = 60_000;
const GH_TIMEOUT_MS = 30_000;
/** Reads in a row that gh can’t answer (a timeout, GitHub’s 5xx, a rate limit) before the wake gives up and fires. */
const READ_TRIES = 3;
/** What gh says of a pull request that doesn’t exist: reading again won’t change it. */
const NO_SUCH_PR = /Could not resolve to a PullRequest/i;
/** owner/name#number, and GitHub’s URL of a pull request, each with the repository and the number as its two groups. */
const SHORT = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#([1-9][0-9]{0,8})$/;
const URL_FORM = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/([1-9][0-9]{0,8})(?:[/?#].*)?$/;

/**
 * The pull request a checks wake names, or null. Only github.com, by its URL or as owner/name#number: what gh is given
 * is these two values, checked here, so nothing an agent writes becomes another option of gh’s.
 * @param {unknown} text @returns {{ repo: string, number: number } | null}
 */
export function checksOf(text) {
  const s = String(text ?? '').trim();
  const m = SHORT.exec(s) ?? URL_FORM.exec(s);
  if (!m || m[1].split('/').some((part) => /^\.+$/.test(part))) return null;
  return { repo: m[1], number: Number(m[2]) };
}

export const checksName = (/** @type {{ repo: string, number: number }} */ pr) => `${pr.repo}#${pr.number}`;

/** gh’s arguments, as an array: a read of the checks and nothing else. @param {{ repo: string, number: number }} pr */
export const ghChecksArgs = (pr) => ['pr', 'checks', String(pr.number), '--repo', pr.repo, '--json', 'name,bucket'];

/**
 * What the checks found once none is pending, or null while one is. A pull request with no checks has ended too.
 * @param {{ name: string, bucket: string }[]} checks
 */
export function summarizeChecks(checks) {
  if (!checks.length) return 'it has no checks';
  if (checks.some((c) => c.bucket === 'pending')) return null;
  const bad = checks.filter((c) => c.bucket === 'fail' || c.bucket === 'cancel');
  if (!bad.length) return `all ${checks.length} passed or were skipped`;
  return `${bad.length} of ${checks.length} failed or were canceled: ${cutText(bad.map((c) => c.name).join(', '), 300)}`;
}

/**
 * Reads the checks with the person’s gh, from a folder that’s no repository, so only --repo says which. gh exits 8 while
 * checks are pending and 1 when one failed, with the JSON still written, so its output is read whatever the exit code.
 * @param {{ repo: string, number: number }} pr @returns {Promise<{ name: string, bucket: string }[]>}
 */
export function readChecks(pr) {
  const env = {
    PATH: process.env.PATH ?? '',
    HOME: homedir(),
    // gh reads its sign-in from the person’s own config folder; Postbox passes the folder, never a token.
    GH_CONFIG_DIR: process.env.GH_CONFIG_DIR || join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'gh'),
    GH_PROMPT_DISABLED: '1',
    GH_NO_UPDATE_NOTIFIER: '1',
    NO_COLOR: '1',
  };
  return new Promise((resolve, reject) => {
    execFile('gh', ghChecksArgs(pr), { env, cwd: tmpdir(), timeout: GH_TIMEOUT_MS }, (err, stdout, stderr) => {
      try {
        resolve(JSON.parse(stdout));
      } catch {
        // gh says “no checks reported” on stderr, with exit code 1 and no JSON, for a pull request with none.
        if (/no checks reported/i.test(stderr)) resolve([]);
        else reject(new Error(String(stderr || err?.message || 'gh gave no answer').trim()));
      }
    });
  });
}

/** Whether gh is on this computer’s PATH, so a checks wake can be read at all. @param {string} [path] */
export function hasGh(path = process.env.PATH ?? '') {
  const name = process.platform === 'win32' ? 'gh.exe' : 'gh';
  return path.split(delimiter).some((dir) => dir !== '' && existsSync(join(dir, name)));
}

const key = (/** @type {string} */ id) => `${id}:checks`;
/** Each wake’s reads in a row that gh couldn’t answer, by its id. */
const misses = new Map();

/** Clears the timer of one wake’s next read. @param {any} rt @param {string} id */
function clearRead(rt, id) {
  clearTimeout(rt.timers.get(key(id)));
  rt.timers.delete(key(id));
}

/** Stops reading one wake’s checks. @param {any} rt @param {string} id */
export function stopChecks(rt, id) {
  clearRead(rt, id);
  misses.delete(id);
}

/**
 * Reads a pending checks wake again in a minute (armWake calls this as it arms the wake’s time limit, at its start and
 * after a restart). fire is fireScheduledWake, passed in so this module needn’t import the one that imports it.
 * @param {any} rt @param {any} sc @param {(rt: any, id: string) => void} fire
 */
export function armChecks(rt, sc, fire) {
  if (!sc.checks) return;
  clearRead(rt, sc.id);
  rt.timers.set(key(sc.id), setTimeout(() => pollChecks(rt, sc.id, fire), POLL_MS).unref());
}

/**
 * One read of a wake’s checks: still running, it reads again later; ended, the wake fires now, its note saying what they
 * found. A read gh can’t answer is tried again, up to READ_TRIES in a row, and then the wake fires saying why, so the
 * agent can look itself; a pull request that doesn’t exist fires at once.
 * @param {any} rt @param {string} id @param {(rt: any, id: string) => void} fire @param {typeof readChecks} [read]
 */
export async function pollChecks(rt, id, fire, read = readChecks) {
  rt.timers.delete(key(id));
  const sc = rt.store.pending.schedule(id);
  if (!sc?.checks || sc.running) return;
  // While writes are closed, this minute’s read is skipped: what it found couldn’t be written (store-outage.mjs).
  if (!rt.store.writable) return armChecks(rt, sc, fire);
  const name = checksName(sc.checks);
  let found;
  try {
    const summary = summarizeChecks(await read(sc.checks));
    misses.delete(id);
    if (summary === null) return armChecks(rt, rt.store.pending.schedule(id) ?? sc, fire);
    found = `${name}’s checks ended: ${summary}.`;
  } catch (err) {
    const why = String(err?.message ?? err);
    const tries = (misses.get(id) ?? 0) + 1;
    misses.set(id, tries);
    if (tries < READ_TRIES && !NO_SUCH_PR.test(why)) return armChecks(rt, rt.store.pending.schedule(id) ?? sc, fire);
    found = `Postbox couldn’t read ${name}’s checks: ${cutText(why, 300)}`;
  }
  misses.delete(id);
  // Read again after the wait: a cancel, or the time limit firing, while gh ran settles it.
  const now = rt.store.pending.schedule(id);
  if (!now || now.running) return;
  const at = Date.now();
  rt.store.emit('schedule', { ...now, at, note: [now.note, found].filter(Boolean).join(' ') });
  if (now.itemId) rt.threads.patchItem(now.threadId, now.itemId, { at });
  fire(rt, id);
}
