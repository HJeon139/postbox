// The `place` asks that move a temporary agent’s folder between this host and another computer (#2592;
// shared/remote-protocol-move.mjs), done with the code that does them on the laptop (child-bundle.mjs). A bundle the
// host makes is recorded as a transfer for Postbox to read (daemon-transfer.mjs); one Postbox sent is found by its
// transfer, never by a path.

import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import { normalize } from 'node:path';
import { DIR_MODE } from '../../../shared/remote-protocol.mjs';
import {
  bundleBranch,
  bundleSnapshot,
  CACHES,
  cacheFor,
  dropBranch,
  dropSnapshot,
  gitFloor,
  haveIn,
  openFromBundle,
  projectKey,
  refuseShallow,
  releaseBranch,
  reserveBranch,
  settingsOf,
  takeBranch,
  under,
} from './child-bundle.mjs';
import { takeSnapshot } from './child-place.mjs';
import { offer, received } from './daemon-transfer.mjs';

/** @typedef {import('./daemon-constants.mjs').Daemon} Daemon @typedef {import('./child-place.mjs').Git} Git */

/**
 * A bundle made at a temporary path in the transfers folder, recorded for Postbox to read with the size and hash it was
 * made with, or null when `make` made none. @param {Daemon} d @param {(out: string) => Promise<import('./bundle-write.mjs').Sum | null>} make
 */
async function offered(d, make) {
  await mkdir(d.p.transfers, { recursive: true, mode: DIR_MODE });
  const out = `${d.p.transfers}/${randomUUID()}.bundle.tmp`;
  try {
    const sum = await make(out);
    return sum ? await offer(d, out, sum) : null;
  } finally {
    await rm(out, { force: true });
  }
}

/** A whole file Postbox sent, by its transfer. @param {Daemon} d @param {string} transfer */
async function sent(d, transfer) {
  const path = await received(d, transfer);
  if (!path) throw new Error('the bundle Postbox sent isn’t all here');
  return path;
}

/**
 * One of MOVE_ASKS, or `close` with `back`. `root` is ~/postbox-work/children. @param {Daemon} d @param {any} m @param {string} root @param {Git} git
 * @param {(place: any) => Promise<any>} close  closePlace, as the daemon runs it
 * @returns {Promise<Record<string, unknown>>}
 */
export async function move(d, m, root, git, close) {
  if (m.do === 'snapshot') {
    const top = await git(m.folder, ['rev-parse', '--show-toplevel']);
    if (top.code === 0) await refuseShallow(git, top.stdout.trim());
    await gitFloor(git, m.folder); // its branch comes back here, through git’s checks
    const snap = await takeSnapshot(m.folder, git);
    if (!snap) throw new Error(`${m.folder} isn’t in a git repository with a commit, so it can’t go to another computer`);
    const { repo, prefix, base, nested, repos } = snap;
    await reserveBranch({ repo, branch: m.branch, base, git });
    const without = nested.slice(0, 50);
    return {
      snap: {
        repo,
        prefix,
        base,
        key: await projectKey(git, repo, base),
        repos,
        settings: await settingsOf(repo, prefix),
        ...(without.length ? { without } : {}),
      },
    };
  }
  if (m.do === 'bundle') return { bundle: await offered(d, (out) => bundleSnapshot({ repo: m.repo, name: m.name, base: m.base, have: m.have, out, git })) };
  if (m.do === 'take') {
    const keep = m.keep === true;
    if (m.transfer) await takeBranch({ repo: m.repo, bundle: await sent(d, m.transfer), branch: m.branch, name: m.name, base: m.base, keep, git });
    else {
      await releaseBranch({ repo: m.repo, branch: m.branch, base: m.base, git });
      if (!keep) await dropSnapshot({ repo: m.repo, base: m.base, git });
    }
    return {};
  }
  if (m.do === 'have') {
    await gitFloor(git, d.home); // the snapshot comes here, through git’s checks
    return { have: await haveIn(await cacheFor(root, m.key, git), git) };
  }
  if (m.do === 'arrive') {
    const { name, branch, base, prefix, settings, repos, without } = m;
    const bundle = m.transfer ? await sent(d, m.transfer) : null;
    const cache = await cacheFor(root, m.key, git);
    return { place: await openFromBundle({ cache, bundle, name, base, prefix, dir: `${root}/${name}`, branch, settings, repos, without, git }) };
  }
  // Only a cache this daemon made: closing or taking a branch touches no other repository.
  const caches = `${await under(root)}/${CACHES}/`; // the root as it really is, as cacheFor made each cache
  if (!m.place.repo.startsWith(caches) || normalize(m.place.repo) !== m.place.repo)
    throw new Error(`${m.place.repo} isn’t a cache Postbox made for a temporary agent`);
  if (m.do === 'taken') {
    await dropBranch({ cache: m.place.repo, branch: m.place.branch, git });
    return {};
  }
  const left = await close(m.place);
  const bundle = left.why ? null : await offered(d, (out) => bundleBranch({ cache: m.place.repo, branch: left.branch, base: m.place.base, out, git }));
  return { left, bundle };
}
