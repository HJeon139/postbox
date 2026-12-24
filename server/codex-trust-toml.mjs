// Which folders a Codex config trusts, read from its TOML (#2592; designs/architecture/child-sessions.md, “On another
// computer”, rule 6). Moved out of child-codex-trust.mjs.

/** A table header that names one project: `[projects."<path>"]`, `[projects.'<path>']` or a bare key. */
const PROJECT = /^\[\s*projects\s*\.\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([A-Za-z0-9_-]+))\s*\]\s*(?:#.*)?$/;
const HEADER = /^\[/;
const TRUSTED = /^trust_level\s*=\s*["']trusted["']\s*(?:#.*)?$/;
/** A trust level other than trusted, written as the check reads one. */
const OTHER_LEVEL = /^trust_level\s*=\s*(["'])[a-z_]*\1\s*(?:#.*)?$/;
/** A key that names projects or a trust level, in any form TOML allows. */
const TRUST_WORDS = /projects|trust_level/;

/** A TOML basic string’s escapes, as Codex writes paths, \u and \U ones included. @param {string} s */
const fromBasic = (s) =>
  s.replace(/\\(?:u([0-9A-Fa-f]{4})|U([0-9A-Fa-f]{8})|(["\\/bfnrt]))/g, (_, u, U, c) =>
    u || U ? String.fromCodePoint(Number.parseInt(u || U, 16)) : ({ b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }[c] ?? c),
  );

/** Refuses a config the check can’t follow, so it never passes one it misreads. */
const unread = () => new Error('its projects are written in a form Postbox doesn’t read');

/**
 * The folders a Codex config trusts. Throws on any header or key that names projects or a trust level in a form other
 * than the one it reads, such as a quoted key, an inline table or a multi-line string, so a config Postbox can’t
 * follow refuses rather than passes. @param {string} text @returns {string[]}
 */
export function trustedIn(text) {
  /** @type {string[]} */
  const trusted = [];
  /** @type {string | null} */
  let project = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const named = line.match(PROJECT);
    if (named) project = named[1] !== undefined ? fromBasic(named[1]) : (named[2] ?? named[3]);
    else if (HEADER.test(line)) {
      if (TRUST_WORDS.test(line)) throw unread();
      project = null;
    } else if (!TRUST_WORDS.test(line.split('=')[0])) continue;
    else if (project !== null && TRUSTED.test(line)) trusted.push(project);
    else if (project === null || !OTHER_LEVEL.test(line)) throw unread();
  }
  return trusted;
}
