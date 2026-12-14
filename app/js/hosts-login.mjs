// What a host’s settings say of its login shell (#474): that a CLI was found through it, which is the copy the
// person’s terminal runs, and a lookup that was skipped or failed. The daemon puts the login shell’s folders first in
// a harness’s looked list and counts them in fromLogin (server/remote/host/programs.mjs); a configured path is used
// alone, so its fromLogin is 0.

import { h } from './dom.mjs';

/**
 * Whether the harness’s program was found in a folder from the login shell: the folder it was found in is the last one
 * looked in, and is among the first fromLogin. One found past the cap on looked isn’t in it, so it says nothing.
 * @param {{ path?: string | null, looked?: string[], fromLogin?: number }} x
 */
export const foundViaLogin = (x) => !!x.path && x.looked?.at(-1) === x.path && (x.fromLogin ?? 0) >= x.looked.length;

/**
 * The line under a host’s found programs when its login shell’s PATH wasn’t used, with the daemon’s reason: a sentence,
 * but for a shell that couldn’t start, which ends in the system’s own words (login-path.mjs). It’s plain text and no
 * warning: the daemon went on to its own PATH.
 * @param {{ loginPath?: { ok: boolean, why?: string } }} w  the host’s welcome
 */
export const loginLookupView = ({ loginPath }) =>
  loginPath && !loginPath.ok
    ? h(
        'p.small.dim',
        { style: { margin: 0 } },
        `Your login shell’s PATH wasn’t used: ${loginPath.why?.replace(/[^.]$/, '$&.')} The daemon looked on its own PATH and in the usual install folders instead.`,
      )
    : null;
