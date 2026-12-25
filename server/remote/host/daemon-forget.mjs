// Postbox’s `forget` (#491): a deleted persona’s memory folders on this host are removed, and Postbox hears `forgotten`
// (designs/architecture/remote-hosts.md, “Files and cleanup”). The handler refuses any persona that isn’t already a
// folder name, so each recursive removal is of one entry under memory/ or kiro-home/, never either folder itself,
// whatever the wire check let through. Each of those two that’s there must be a real folder, not a link, and one that
// isn’t there is skipped.

import { promises as fsp } from 'node:fs';
import { memoryFolderName } from '../../../shared/memory-folders.mjs';
import { REMOTE_LIMITS } from '../../../shared/remote-protocol.mjs';
import { cutText } from '../../../shared/text-parts.mjs';
import { fail, send } from './daemon-reply.mjs';

/** @typedef {import('./daemon-constants.mjs').Daemon} Daemon @typedef {import('./daemon-constants.mjs').Conn} Conn */

/**
 * @param {Daemon} d @param {Conn} c @param {{ persona: string }} m
 * A refusal names its persona (#1683), so Postbox settles nothing but that one and goes on reading the others.
 */
export async function forget(d, c, m) {
  if (typeof m?.persona !== 'string' || !m.persona || memoryFolderName(m.persona) !== m.persona)
    return fail(c, 'bad-message', 'forget.persona must be the id of a persona: letters, digits, _ and - only.', 'forget');
  const refuse = (/** @type {string} */ code, /** @type {string} */ text) => {
    d.log(`Couldn’t remove the memory of a deleted agent (${m.persona}): ${text}`);
    void send(c, 'error', { code, message: cutText(text, REMOTE_LIMITS.messageChars), re: 'forget', persona: m.persona });
  };
  // Both checked before either is touched, so a refusal leaves the persona’s memory as it was, to be asked again.
  const parents = [`${d.p.root}/memory`, `${d.p.root}/kiro-home`];
  /** @type {string[]} */
  const present = [];
  for (const parent of parents) {
    const seen = await folderAt(parent);
    if (typeof seen === 'string') return refuse('internal', seen);
    if (seen) present.push(parent);
  }
  for (const parent of present) {
    try {
      await fsp.rm(`${parent}/${m.persona}`, { recursive: true, force: true });
    } catch (e) {
      return refuse('internal', `The daemon couldn’t remove ${parent}/${m.persona}: ${/** @type {any} */ (e).message}.`);
    }
  }
  d.log(`Removed the memory of a deleted agent (${m.persona}).`);
  await send(c, 'forgotten', { persona: m.persona });
}

/**
 * Whether a parent under ~/.postbox-remote is a real folder: true, false when it isn’t there (it holds nothing of the
 * persona), or why it can’t be used (a link, a file, or unreadable), which leaves it alone.
 * @param {string} parent @returns {Promise<boolean | string>}
 */
async function folderAt(parent) {
  try {
    const kind = await fsp.lstat(parent);
    return kind.isDirectory() ? true : `${parent} isn’t a folder, so the daemon removed nothing from it. Remove it on the host.`;
  } catch (e) {
    if (/** @type {any} */ (e).code === 'ENOENT') return false;
    return `The daemon couldn’t read ${parent}: ${/** @type {any} */ (e).message}.`;
  }
}
