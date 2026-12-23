// The messages that make and close a temporary agent’s copy of its parent’s folder on a host (#1614;
// designs/architecture/child-sessions.md, “On a host”): `place` asks, and `placed` answers the one with its id.
// - `place { id, do: 'open', folder, name, branch }` makes a git worktree named `name` under ~/postbox-work/children from
//   what `folder` holds now. `placed { id, place }` says where it is, or null where there’s none to make.
// - `place { id, do: 'close', place, message }` commits what’s left there, keeps what git ignores beside it, and takes the
//   worktree away: `placed { id, left }`.
// - `place { id, do: 'drop', place }` takes away one whose agent never started: `placed { id }`.
// - `place { id, do: 'forget', harness, session }` deletes what a harness there keeps of one that has left, by its session’s
//   id (#2426): `placed { id }`, with `kept`, the folder that stays, where the agent’s own files are in it.
// - `place { id, do: 'forget-kept', conversation }` removes the kept folders of a deleted conversation’s temporary
//   agents, under ~/postbox-work/children/kept (#2594): `placed { id }`.
// - `placed { id, why }` says why it couldn’t. Asked again with the same id, as after a lost connection, the daemon gives
//   the same answer and does it once.
// The asks that move it to another computer are remote-protocol-move.mjs’s (#2592).
// New without a version number, as `models` is: a daemon from before it refuses it as a message it doesn’t carry, and one
// from before a `do` (forget, forget-kept) refuses that as a bad `place`, in words that start `place.`. Postbox reads
// either as an older Postbox there (server/remote/hosts-places.mjs).

import { fields, hostPath, id, int, isObj, list, oneOf, opt, str } from './remote-protocol-checks.mjs';
import { REMOTE_LIMITS } from './remote-protocol-constants.mjs';
import { checkMoveAsked, checkMoved, MOVE_ASKS } from './remote-protocol-move.mjs';

/** The folder under the host’s home where those worktrees are. */
export const CHILD_PLACES = 'postbox-work/children';

/** The folder among those of the caches a child on another computer’s folder comes from (#2592). */
export const CACHES = '.cache';

/** How many of the files an agent changed its result names. */
export const NAMED_FILES = 50;

/** The harnesses whose record of one session can be told apart and deleted. Kiro’s can’t yet. */
export const RECORDED = Object.freeze(['claude-code', 'codex', 'antigravity-cli']);

/** A session’s id as each of them makes it. */
export const SESSION_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** A conversation’s id, whose kept folders are named for it: letters and digits after `th_`, with no `-` (#2594). */
export const CONVERSATION_RE = /^th_[A-Za-z0-9]{1,64}$/;

const NAME_RE = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,99}$/;
const BRANCH_RE = /^postbox\/[a-z0-9][a-z0-9-]{0,99}$/;
const COMMIT_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

const name = (/** @type {unknown} */ v, /** @type {string} */ at) => (typeof v === 'string' && NAME_RE.test(v) ? '' : `${at} must be a folder’s name.`);
const branch = (/** @type {unknown} */ v, /** @type {string} */ at) =>
  typeof v === 'string' && BRANCH_RE.test(v) ? '' : `${at} must be a branch Postbox named.`;

/** Where a copy is. @param {any} p @param {string} at */
const checkPlace = (p, at) =>
  fields(p, at, ['folder', 'dir', 'repo', 'branch', 'base', 'repos'], ['without']) ||
  hostPath(p.folder, `${at}.folder`) ||
  hostPath(p.dir, `${at}.dir`) ||
  hostPath(p.repo, `${at}.repo`) ||
  branch(p.branch, `${at}.branch`) ||
  (typeof p.base === 'string' && COMMIT_RE.test(p.base) ? '' : `${at}.base must be a commit.`) ||
  list(p.repos, `${at}.repos`, 2, (v, i) => hostPath(v, `${at}.repos[${i}]`)) ||
  opt(p.without, (w) => list(w, `${at}.without`, NAMED_FILES, (v, i) => str(v, `${at}.without[${i}]`, REMOTE_LIMITS.pathBytes, 1)));

/** @param {any} m */
export function checkPlaceAsked(m) {
  if (MOVE_ASKS.includes(m.do)) return checkMoveAsked(m, checkPlace);
  if (m.do === 'open')
    return (
      fields(m, 'place', ['id', 'do', 'folder', 'name', 'branch']) ||
      id(m.id, 'place.id') ||
      hostPath(m.folder, 'place.folder') ||
      name(m.name, 'place.name') ||
      branch(m.branch, 'place.branch')
    );
  if (m.do === 'forget-kept')
    return (
      fields(m, 'place', ['id', 'do', 'conversation']) ||
      id(m.id, 'place.id') ||
      (typeof m.conversation === 'string' && CONVERSATION_RE.test(m.conversation) ? '' : 'place.conversation must be a conversation’s id.')
    );
  if (m.do === 'forget')
    return (
      fields(m, 'place', ['id', 'do', 'harness', 'session']) ||
      id(m.id, 'place.id') ||
      oneOf(m.harness, 'place.harness', RECORDED) ||
      (typeof m.session === 'string' && SESSION_RE.test(m.session) ? '' : 'place.session must be a session’s id.')
    );
  return (
    oneOf(m.do, 'place.do', ['open', 'close', 'drop', 'forget', 'forget-kept', ...MOVE_ASKS]) ||
    fields(m, 'place', ['id', 'do', 'place', ...(m.do === 'close' ? ['message'] : [])], m.do === 'close' ? ['back'] : []) ||
    (m.back === undefined || m.back === true ? '' : 'place.back must be true, or left out.') ||
    id(m.id, 'place.id') ||
    checkPlace(m.place, 'place.place') ||
    (m.do === 'close' ? str(m.message, 'place.message', 200, 1) : '')
  );
}

/** Some files' paths, the first NAMED_FILES, and how many more. @param {any} v @param {string} at */
const someFiles = (v, at) =>
  list(v.files, `${at}.files`, NAMED_FILES, (f, i) => str(f, `${at}.files[${i}]`, REMOTE_LIMITS.pathBytes, 1)) ||
  int(v.more, `${at}.more`, 0, Number.MAX_SAFE_INTEGER);

/** Where what git ignores in its worktree was kept (child-keep.mjs, #2594). @param {any} v */
const checkKept = (v) =>
  isObj(v)
    ? fields(v, 'placed.left.kept', ['dir', 'files', 'more']) || hostPath(v.dir, 'placed.left.kept.dir') || someFiles(v, 'placed.left.kept')
    : 'placed.left.kept must be an object.';

/** What an agent left, as closePlace gives it. @param {any} v */
const checkLeft = (v) =>
  isObj(v)
    ? fields(v, 'placed.left', ['branch', 'files', 'more'], ['kept', 'why', 'dropped']) ||
      (v.branch === null ? '' : branch(v.branch, 'placed.left.branch')) ||
      someFiles(v, 'placed.left') ||
      opt(v.kept, checkKept) ||
      opt(v.why, (w) => str(w, 'placed.left.why', REMOTE_LIMITS.messageChars, 1)) ||
      opt(v.dropped, (d) => list(d, 'placed.left.dropped', NAMED_FILES, (f, i) => str(f, `placed.left.dropped[${i}]`, REMOTE_LIMITS.pathBytes, 1)))
    : 'placed.left must be an object.';

/** @param {any} m */
export const checkPlaced = (m) =>
  fields(m, 'placed', ['id'], ['place', 'left', 'kept', 'why', 'snap', 'bundle', 'have']) ||
  id(m.id, 'placed.id') ||
  opt(m.place, (v) => (v === null ? '' : checkPlace(v, 'placed.place'))) ||
  opt(m.left, checkLeft) ||
  opt(m.kept, (v) => hostPath(v, 'placed.kept')) ||
  checkMoved(m) ||
  opt(m.why, (v) => str(v, 'placed.why', REMOTE_LIMITS.messageChars, 1));
