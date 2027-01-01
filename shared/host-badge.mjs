// A host’s badge: the name the agents list shows for it in place of its SSH destination, which can fill the row, and
// the name agents give it (server/child-computer.mjs). The person sets one in the host’s settings; until they
// do, it’s the first part of the machine’s name, whole, or for a host reached by an IP address, the name the host gave
// itself (#2716). The row cuts a long name for the eye only; the whole name and destination stay in the badge’s tooltip. The server checks a name with
// checkShortName, and the page draws the badge with badgeOf.

import { hasControl, hasInvisible } from './invisible.mjs';

/** The most characters a short name the person gives a host has: a DNS label’s, so a whole hostname fits (#2876). */
export const SHORT_MAX = 63;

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

/** The most characters a DNS label has (RFC 1035), and so a host’s own name. */
const LABEL_MAX = 63;

/**
 * The name a host gives itself (its `hostname`, in its welcome): its first label, whole and in lowercase, as a typed
 * machine name goes by its first part. Null when that’s no name to go by: `localhost`, digits alone, one that holds an
 * address, as a cloud’s default `ip-10-0-0-5` does, one past LABEL_MAX characters, or one with a character outside a-z,
 * 0-9 and the hyphen, or that ends in one. @param {unknown} reported
 */
export function machineName(reported) {
  if (typeof reported !== 'string') return null;
  const label = reported
    .slice(0, LABEL_MAX + 1)
    .split('.')[0]
    .toLowerCase();
  if (label.length > LABEL_MAX || !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(label)) return null;
  if (label === 'localhost' || /^\d+$|\d+-\d+-\d+-\d+/.test(label)) return null;
  return label;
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
 * A host’s name, which its badge shows and agents write: its short name, or the first part of its machine’s name,
 * whole (user@dev-box.corp.example.com is “dev-box”); the agents list’s row shortens a long one for the eye only. A
 * host reached by an IP address goes by the name it gave itself, kept as `machine`, and until then by “host-” and the
 * start of its id, never part of the address (#2716). A removed host is REMOVED_BADGE.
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
  return machine.split('.')[0] || machine;
}
