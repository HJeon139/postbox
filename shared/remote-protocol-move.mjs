// The `place` asks that move a temporary agent’s folder between computers (#2592; designs/architecture/child-sessions.md,
// “On another computer”), beside the ones in remote-protocol-place.mjs. The bundles themselves move as transfers
// (remote-protocol-transfer.mjs); these name them by their ids.
// - Where its parent works, on a host: `snapshot { folder, name, branch }` takes the snapshot, keeps it and
//   reserves the child’s branch at it, answered by `placed { snap }`; `bundle { repo, name, base, have }` records a bundle of it without what the other end has, answered
//   by `placed { bundle }`, null when it has all of it; `take { repo, name, base, branch, transfer?, keep? }` fetches the child’s
//   branch from a bundle Postbox sent and lets the snapshot go, or only lets it go with no transfer; `keep` keeps it, for
//   another child of it still at work.
// - Where it works, on a host: `have { key }` names the snapshots the project’s cache holds, answered by `placed { have }`;
//   `arrive { name, branch, key, base, prefix, settings, repos, without?, transfer? }` makes its worktree from the cache,
//   with the bundle Postbox sent fetched first, answered by `placed { place }`; `close` with `back: true` also records a
//   bundle of its branch, answered by `placed { left, bundle }`; `taken { place }` drops the branch from the cache once
//   its parent has it.

import { fields, hostPath, id, isObj, list, opt, str } from './remote-protocol-checks.mjs';
import { REMOTE_LIMITS } from './remote-protocol-constants.mjs';
import { checkSum, TRANSFER_RE } from './remote-protocol-transfer.mjs';

/** The asks this file has. */
export const MOVE_ASKS = Object.freeze(['snapshot', 'bundle', 'take', 'have', 'arrive', 'taken']);

const COMMIT_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const NAME_RE = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,99}$/;
const BRANCH_RE = /^postbox\/[a-z0-9][a-z0-9-]{0,99}$/;

/** @param {unknown} v @param {string} at */
const commit = (v, at) => (typeof v === 'string' && COMMIT_RE.test(v) ? '' : `${at} must be a commit.`);
/** @param {unknown} v @param {string} at */
const name = (v, at) => (typeof v === 'string' && NAME_RE.test(v) ? '' : `${at} must be a folder’s name.`);
/** @param {unknown} v @param {string} at */
const branch = (v, at) => (typeof v === 'string' && BRANCH_RE.test(v) ? '' : `${at} must be a branch Postbox named.`);
/** @param {unknown} v @param {string} at */
const transfer = (v, at) => (typeof v === 'string' && TRANSFER_RE.test(v) ? '' : `${at} must be a transfer’s id.`);

/** Where a folder is in its repository: empty at its top, else a path down from it, ending in /, with no `..`. @param {unknown} v @param {string} at */
function prefix(v, at) {
  if (v === '') return '';
  const bad = str(v, at, REMOTE_LIMITS.pathBytes, 1);
  if (bad) return bad;
  const s = /** @type {string} */ (v);
  return s.endsWith('/') && !s.startsWith('/') && !s.split('/').includes('..') && !s.includes('\0')
    ? ''
    : `${at} must be a path in the repository, ending in /.`;
}

/** The rules saved in the parent’s folder that go with it. @param {unknown} v @param {string} at */
const settings = (v, at) =>
  list(v, at, 2, (s, i) =>
    isObj(s)
      ? fields(s, `${at}[${i}]`, ['at', 'text']) ||
        prefix(/** @type {any} */ (s).at, `${at}[${i}].at`) ||
        str(/** @type {any} */ (s).text, `${at}[${i}].text`, REMOTE_LIMITS.fileBytes)
      : `${at}[${i}] must be an object.`,
  );

const repos = (/** @type {unknown} */ v, /** @type {string} */ at) => list(v, at, 2, (r, i) => hostPath(r, `${at}[${i}]`));
const without = (/** @type {unknown} */ v, /** @type {string} */ at) =>
  opt(v, (w) => list(w, at, 50, (p, i) => str(p, `${at}[${i}]`, REMOTE_LIMITS.pathBytes, 1)));

/** @type {Record<string, (m: any) => string>} */
const ASKED = {
  snapshot: (m) =>
    fields(m, 'place', ['id', 'do', 'folder', 'name', 'branch']) ||
    hostPath(m.folder, 'place.folder') ||
    name(m.name, 'place.name') ||
    branch(m.branch, 'place.branch'),
  bundle: (m) =>
    fields(m, 'place', ['id', 'do', 'repo', 'name', 'base', 'have']) ||
    hostPath(m.repo, 'place.repo') ||
    name(m.name, 'place.name') ||
    commit(m.base, 'place.base') ||
    list(m.have, 'place.have', 20, (c, i) => commit(c, `place.have[${i}]`)),
  take: (m) =>
    fields(m, 'place', ['id', 'do', 'repo', 'name', 'base', 'branch'], ['transfer', 'keep']) ||
    (m.keep === undefined || m.keep === true ? '' : 'place.keep must be true, or left out.') ||
    hostPath(m.repo, 'place.repo') ||
    name(m.name, 'place.name') ||
    commit(m.base, 'place.base') ||
    branch(m.branch, 'place.branch') ||
    opt(m.transfer, (t) => transfer(t, 'place.transfer')),
  have: (m) => fields(m, 'place', ['id', 'do', 'key']) || commit(m.key, 'place.key'),
  arrive: (m) =>
    fields(m, 'place', ['id', 'do', 'name', 'branch', 'key', 'base', 'prefix', 'settings', 'repos'], ['without', 'transfer']) ||
    name(m.name, 'place.name') ||
    branch(m.branch, 'place.branch') ||
    commit(m.key, 'place.key') ||
    commit(m.base, 'place.base') ||
    prefix(m.prefix, 'place.prefix') ||
    settings(m.settings, 'place.settings') ||
    repos(m.repos, 'place.repos') ||
    without(m.without, 'place.without') ||
    opt(m.transfer, (t) => transfer(t, 'place.transfer')),
};

/** One of MOVE_ASKS, after its id and do are checked. @param {any} m @param {(p: any, at: string) => string} checkPlace */
export function checkMoveAsked(m, checkPlace) {
  if (m.do === 'taken') return fields(m, 'place', ['id', 'do', 'place']) || id(m.id, 'place.id') || checkPlace(m.place, 'place.place');
  return id(m.id, 'place.id') || ASKED[m.do](m);
}

/** What a snapshot taken on a host is. @param {unknown} v */
function checkSnap(v) {
  if (!isObj(v)) return 'placed.snap must be an object.';
  const s = /** @type {any} */ (v);
  return (
    fields(s, 'placed.snap', ['repo', 'prefix', 'base', 'key', 'repos', 'settings'], ['without']) ||
    hostPath(s.repo, 'placed.snap.repo') ||
    prefix(s.prefix, 'placed.snap.prefix') ||
    commit(s.base, 'placed.snap.base') ||
    commit(s.key, 'placed.snap.key') ||
    repos(s.repos, 'placed.snap.repos') ||
    settings(s.settings, 'placed.snap.settings') ||
    without(s.without, 'placed.snap.without')
  );
}

/** A bundle a host recorded for Postbox to read, or null for none. @param {unknown} v */
function checkBundle(v) {
  if (v === null) return '';
  if (!isObj(v)) return 'placed.bundle must be an object or null.';
  return (
    fields(v, 'placed.bundle', ['transfer', 'size', 'sha256']) ||
    transfer(/** @type {any} */ (v).transfer, 'placed.bundle.transfer') ||
    checkSum(v, 'placed.bundle')
  );
}

/** The answers’ fields this file adds to `placed`. @param {any} m */
export const checkMoved = (m) =>
  opt(m.snap, checkSnap) || opt(m.bundle, checkBundle) || opt(m.have, (h) => list(h, 'placed.have', 20, (c, i) => commit(c, `placed.have[${i}]`)));
