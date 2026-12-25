// A host’s badge: the short name the agents list shows for it in place of its SSH destination, which can fill the
// row, and the name agents give it (server/child-computer.mjs). The person sets one in the host’s settings; until they
// do, it’s the first part of the machine’s name, or for a host reached by an IP address, the name the host gave itself
// (#2716). The full destination stays in the badge’s tooltip and the agent’s panel. The server checks a name with
// checkShortName, and the page draws the badge with badgeOf.

import { hasControl, hasInvisible } from './invisible.mjs';

/** The most characters a host’s short name has, so its badge stays compact. */
export const SHORT_MAX = 8;

/**
 * Whether a short name holds a control character, a lone surrogate, or one that shows as nothing or reorders text,
 * such as U+200B (zero width space), U+3164 (a Hangul filler) or U+202E (right-to-left override): hasInvisible’s set,
 * shared/invisible.mjs, with no joiner allowed, as in an asset’s name (#1052). @param {string} s
 */
const unseen = (s) => hasControl(s) || /\p{Cs}/u.test(s) || hasInvisible(s);

/** The badge of an agent whose host was removed: a fixed word, since there’s no machine to name. */
export const REMOVED_BADGE = 'removed';

/**
 * A short name the person typed: trimmed, at most SHORT_MAX characters, with no control or invisible format
 * characters. There’s no least length. An empty one clears it, so the badge goes back to the one made from the
 * destination.
 * @param {unknown} v @returns {{ ok: true, value: string } | { ok: false, error: string }}
 */
export function checkShortName(v) {
  if (typeof v !== 'string') return { ok: false, error: 'A host’s short name is text.' };
  const s = v.trim();
  if (unseen(s)) return { ok: false, error: 'A short name can’t contain control or invisible characters, such as a new line or a zero width space.' };
  const n = Array.from(s).length;
  if (n > SHORT_MAX) return { ok: false, error: `That short name is ${n} characters; the most is ${SHORT_MAX}.` };
  return { ok: true, value: s };
}

/**
 * The name a host gives itself (its `hostname`, in its welcome) as a badge: its first label in lowercase, cut to
 * SHORT_MAX characters from its start, or with `end`, from its end, which tells gpu-node-01 from gpu-node-02 (the
 * owner, 25 December 2026). Null when that’s no name to go by: `localhost`, digits alone, one that holds an address, as
 * a cloud’s default `ip-10-0-0-5` does, or one with a character outside a-z, 0-9 and the hyphen. One past a DNS name’s
 * 253 characters is no name either. @param {unknown} reported @param {boolean} [end]
 */
export function machineName(reported, end = false) {
  if (typeof reported !== 'string' || reported.length > 253) return null;
  const label = reported.split('.')[0].toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]*$/.test(label) || label === 'localhost' || /\d+-\d+-\d+-\d+/.test(label)) return null;
  const cut = end ? label.slice(-SHORT_MAX).replace(/^-+/, '') : label.slice(0, SHORT_MAX).replace(/-+$/, '');
  return /^\d+$/.test(cut) ? null : cut;
}

/**
 * The machine a host’s SSH destination names, without its user, brackets or an IPv6 address’s zone (%en0, or %25en0 as
 * a URL writes it). @param {{ name?: string } | null | undefined} host
 */
const machineOf = (host) =>
  String(host?.name ?? '')
    .replace(/^.*@/, '')
    .replace(/^\[(.*)\]$/, '$1')
    .replace(/%.*$/, '');

/** Whether a host’s SSH destination is an IPv4 or IPv6 address. @param {{ name?: string } | null | undefined} host */
export const reachedByAddress = (host) => /^[\d.]+$|:/.test(machineOf(host));

/**
 * The badge for a host: its short name, or the first part of its machine’s name cut to SHORT_MAX characters
 * (user@dev-box.corp.example.com is “dev-box”). A host reached by an IP address goes by the name it gave itself, kept
 * as `machine` (machineName), and until it has, by “host-” and the start of its id: none of the address, whose end
 * agents took for its name (#2716). A host that was removed is REMOVED_BADGE.
 * A short name kept before checkShortName refused hidden characters, which it now refuses, counts as unset (#1052).
 * @param {{ id?: string, name?: string, short?: string, machine?: string, removed?: boolean } | null | undefined} host
 */
export function badgeOf(host) {
  if (host?.removed) return REMOVED_BADGE;
  if (host?.short && checkShortName(host.short).ok) return host.short;
  const machine = machineOf(host);
  if (reachedByAddress(host)) {
    const own = machineName(host?.machine);
    if (own && own === host?.machine) return own;
    const id = String(host?.id ?? '').replace(/^[^_]*_/, '');
    return id ? `host-${id.slice(0, 3).toLowerCase()}` : 'host';
  }
  return Array.from(machine.split('.')[0] || machine)
    .slice(0, SHORT_MAX)
    .join('');
}
