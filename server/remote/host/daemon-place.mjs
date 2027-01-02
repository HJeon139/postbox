// Postbox’s `place` (shared/remote-protocol-place.mjs, #1614): a temporary agent’s copy of its parent’s folder, a git
// worktree under ~/postbox-work/children, is made as it starts and closed as it leaves, by the code that does it on the
// laptop (child-place.mjs). It runs beside the daemon’s other work, since a large repository takes a while.

import { lstat, realpath } from 'node:fs/promises';
import { dirname, normalize } from 'node:path';
import { REMOTE_LIMITS } from '../../../shared/remote-protocol.mjs';
import { MOVE_ASKS } from '../../../shared/remote-protocol-move.mjs';
import { CHILD_PLACES } from '../../../shared/remote-protocol-place.mjs';
import { cutText } from '../../../shared/text-parts.mjs';
import { ignoredOf } from './child-ignored.mjs';
import { dropKeptIn } from './child-keep.mjs';
import { closePlace, dropPlace, openPlace } from './child-place.mjs';
import { turnEnv } from './daemon-login.mjs';
import { move } from './daemon-move.mjs';
import { send } from './daemon-reply.mjs';
import { gitWorktree, observeCommit } from './git-observation.mjs';
import { gitTimeoutFor, runGit } from './git-run.mjs';
import { dropRecord } from './session-record.mjs';

/** @typedef {import('./daemon-constants.mjs').Daemon} Daemon @typedef {import('./daemon-constants.mjs').Conn} Conn @typedef {import('./child-place.mjs').Place} Place */

/** How many answers are kept for a Postbox that asks again because its connection was lost. */
const KEPT = 200;

/** @param {Daemon} d @param {Conn} c @param {any} m */
export function place(d, c, m) {
  // A read is safe to do twice, and keeping its answers would push out those of the asks that aren’t.
  if (m.do === 'observe' || m.do === 'ignored') return void answerOf(d, m).then((a) => send(c, 'placed', { id: m.id, ...a }));
  let answer = d.placed.get(m.id);
  if (!answer) {
    answer = answerOf(d, m);
    d.placed.set(m.id, answer);
    const oldest = d.placed.keys().next().value;
    if (d.placed.size > KEPT && oldest !== undefined) d.placed.delete(oldest);
  }
  void answer.then((a) => send(c, 'placed', { id: m.id, ...a }));
}

/** What `run` gives, or why it couldn’t. @param {Daemon} d @param {any} m */
const answerOf = (d, m) => run(d, m).catch((e) => ({ why: cutText(String(e?.message ?? e), REMOTE_LIMITS.messageChars) || 'git gave no reason' }));

/** @param {Daemon} d @param {any} m @returns {Promise<Record<string, unknown>>} */
async function run(d, m) {
  const root = `${d.home === '/' ? '' : d.home}/${CHILD_PLACES}`;
  // git as a turn’s own shell finds it: the login shell’s PATH.
  const env = turnEnv(d, {});
  /** @type {import('./child-place.mjs').Git} */
  const git = (cwd, args, o) => runGit(cwd, args, { ...gitTimeoutFor(args), ...o, env: { ...env, ...o?.env } });
  if (m.do === 'observe') return observe(git, m);
  if (m.do === 'open') {
    const made = await openPlace({ folder: m.folder, dir: `${root}/${m.name}`, branch: m.branch, git });
    if (made) remember(d, made);
    return { place: made };
  }
  if (m.do === 'forget-kept') {
    await dropKeptIn(`${root}/kept`, m.conversation);
    return {};
  }
  if (m.do === 'forget') {
    const codex = d.programs?.harnesses.find((h) => h.name === 'codex')?.path;
    const kept = await dropRecord({ harness: m.harness, session: m.session, home: d.home, env, codex });
    return kept ? { kept } : {};
  }
  // Closing one deletes its folder, so only one this daemon makes: below the root as written, or as it really is, which
  // is where a child from another computer is made (openFromBundle).
  const roots = m.place ? [root, await realpath(root).catch(() => root)] : [];
  if (m.place && (!roots.includes(dirname(m.place.dir)) || normalize(m.place.dir) !== m.place.dir))
    throw new Error(`${m.place.dir} isn’t a folder Postbox made for a temporary agent`);
  if (m.do === 'ignored') return { ignored: await ignoredOf(await madeHere(d, m.place), m.paths, git) };
  if (m.do === 'close' || m.do === 'drop') d.copies.delete(m.place.dir);
  // Moving one between this host and another computer (#2592).
  if (MOVE_ASKS.includes(m.do) || m.back) return move(d, m, root, git, (place) => closePlace(place, { message: m.message, git }));
  if (m.do === 'close') return { left: await closePlace(m.place, { message: m.message, git }) };
  await dropPlace(m.place, { git });
  return {};
}

/** Keeps the copy this daemon made, as it made it, the newest KEPT of them. @param {Daemon} d @param {Place} made */
function remember(d, made) {
  d.copies.set(made.dir, made);
  const oldest = d.copies.keys().next().value;
  if (d.copies.size > KEPT && oldest !== undefined) d.copies.delete(oldest);
}

/**
 * The copy this daemon made at the asked one’s folder, as it made it: git is asked of that copy and of the repository it
 * came from, never of a folder or a repository the ask names. Throws for one it didn’t make, has closed or no longer
 * has, or that the ask says came from another repository. @param {Daemon} d @param {Place} asked @returns {Promise<Place>}
 */
async function madeHere(d, asked) {
  const made = d.copies.get(asked.dir);
  if (!made || !(await lstat(made.dir).catch(() => null))?.isDirectory())
    throw new Error(`${asked.dir} isn’t a copy this host made for a temporary agent and still has`);
  if (made.repo !== asked.repo || made.repos.join('\n') !== asked.repos.join('\n')) throw new Error(`${asked.dir} wasn’t made from ${asked.repo}`);
  return made;
}

/** @param {import('./child-place.mjs').Git} git @param {{ folder: string, commits: string[] }} m */
async function observe(git, m) {
  const worktree = await gitWorktree(git, m.folder);
  if (!worktree) return {};
  const commits = await Promise.all(
    m.commits.map(async (sha) => {
      const { pushed, left } = await observeCommit(git, worktree, sha);
      return { pushed, ...(left ? { left } : {}) };
    }),
  );
  return { observation: { worktree, commits } };
}
