// A read-only place ask for recorded commit IDs (#718).

import { bool, fields, hostPath, id, list, opt } from './remote-protocol-checks.mjs';

/** An object ID, as Git abbreviates or prints it (SHA-1 or SHA-256). */
export const OBJECT_ID = /^[0-9a-f]{7,64}$/;

export const OBSERVED_COMMITS = 16;

const objectId = (v, at) => (typeof v === 'string' && OBJECT_ID.test(v) ? '' : `${at} must be a commit ID.`);

export const checkObservationAsk = (m) =>
  fields(m, 'place', ['id', 'do', 'folder', 'commits']) ||
  id(m.id, 'place.id') ||
  hostPath(m.folder, 'place.folder') ||
  list(m.commits, 'place.commits', OBSERVED_COMMITS, (sha, i) => objectId(sha, `place.commits[${i}]`));

const checkCommit = (m, at) =>
  fields(m, at, ['pushed'], ['left']) || (m.pushed === null ? '' : bool(m.pushed, `${at}.pushed`)) || opt(m.left, (left) => bool(left, `${at}.left`));

export const checkObservation = (m) =>
  fields(m, 'placed.observation', ['worktree', 'commits']) ||
  hostPath(m.worktree, 'placed.observation.worktree') ||
  list(m.commits, 'placed.observation.commits', OBSERVED_COMMITS, (state, i) => checkCommit(state, `placed.observation.commits[${i}]`));
