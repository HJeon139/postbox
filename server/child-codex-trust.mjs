// Whether Codex would load a project’s own setup in a child’s worktree here (#2592; designs/architecture/child-sessions.md,
// “On another computer”, rule 6; the owner, 23 December 2026: “Rely on it, checked”). Codex has no flag that turns a
// project’s settings off: it loads a project’s config and hooks only for a folder its person trusted. So a Codex child
// here of an agent on a host starts only if no folder the person’s Codex trusts covers where children’s worktrees go.
// Only the trust entries of `$CODEX_HOME/config.toml` are read; the config is never copied, and nothing else in that
// folder, such as auth.json, is opened.

import { readFile, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { agentEnv } from '../shared/agent-env.mjs';
import { childrenRootFor } from './adapters/agent-worktree.mjs';
import { fromHostsCopy } from './adapters/hosts-copy.mjs';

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
function trustedIn(text) {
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

/**
 * A path as it really is: its nearest part that’s there, resolved through any link, with the rest after it, as macOS’s
 * `/var` is `/private/var`. @param {string} path @returns {Promise<string>}
 */
async function real(path) {
  const full = resolve(path);
  const there = await realpath(full).catch(() => null);
  if (there) return there;
  const up = dirname(full);
  return up === full ? full : join(await real(up), basename(full));
}

/** Whether one folder is another or holds it. @param {string} outer @param {string} inner */
const holds = (outer, inner) => inner === outer || inner.startsWith(`${outer.replace(/\/+$/, '')}/`);

/**
 * Why a Codex child here of an agent on a host can’t start, or null.
 * @param {{ codexHome?: string, children: string }} o  codexHome: the person’s Codex folder; children: where children’s
 *   worktrees go on this computer
 * @returns {Promise<string | null>}
 */
export async function codexTrustRefusal({ codexHome = codexHomeOf(), children }) {
  const file = join(codexHome, 'config.toml');
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (e) {
    if (/** @type {any} */ (e).code === 'ENOENT') return null; // no config: Codex trusts no folder
    return `Postbox couldn’t read your Codex config (${file}), which says what Codex trusts, so a Codex agent from a host can’t start here.`;
  }
  let trusted;
  try {
    trusted = trustedIn(text);
  } catch (e) {
    return `Postbox couldn’t read your Codex config (${file}): ${/** @type {Error} */ (e).message}, so a Codex agent from a host can’t start here.`;
  }
  const root = await real(children);
  for (const folder of trusted) {
    const at = await real(folder);
    if (holds(at, root) || holds(root, at))
      return `Your Codex config trusts ${folder}, where Postbox puts temporary agents’ worktrees, so Codex would load a host’s project setup there: a Codex agent from a host can’t start here. Take that folder out of your trusted projects, or use another harness.`;
  }
  return null;
}

/**
 * The Codex folder an agent’s Codex finds, from the environment Postbox runs it with (codex.mjs): CODEX_HOME, or .codex
 * in HOME. @param {Record<string, string | undefined>} [env]
 */
export const codexHomeOf = (env = agentEnv(process.env)) => env.CODEX_HOME || join(env.HOME || homedir(), '.codex');

/**
 * Throws, saying why, if a Codex turn here can’t start: checked again at each turn of a child here in a host’s copy, so
 * a trust entry added since its start, by the person or by the child itself, stops its next turn.
 * @param {any} persona @param {any} remote  the turn’s host, if it runs on one @param {string} workRoot  the data
 *   folder’s workspaces, below which children’s worktrees go
 */
export async function refuseCodexTurn(persona, remote, workRoot) {
  if (remote || !fromHostsCopy(persona)) return;
  const no = await codexTrustRefusal({ codexHome: codexHomeOf(), children: childrenRootFor(workRoot) });
  if (no) throw new Error(no);
}
