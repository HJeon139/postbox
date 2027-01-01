// This module reads the hooks that can approve a tool call from the settings files an agent loads, for the permissions
// panel (designs/architecture/agent-setup.md, “Hooks off where Postbox’s write asks apply”). Their text is the person’s
// data, cut, marked and with credentials hidden here (designs/architecture/permissions.md, “The permissions panel”).

import { readFile } from 'node:fs/promises';
import { INVISIBLE } from '../shared/invisible.mjs';
import { cutText } from '../shared/text-parts.mjs';
import { HOST_SOURCES, ISOLATED_SOURCES } from './adapters/setup.mjs';
import { KEY_SHAPES } from './key-shapes.mjs';
import { settingsFiles } from './permission-rules.mjs';

const MAX_HOOKS = 50; // per file, as read: the rest are counted
const MAX_TEXT = 200;
const MAX_MATCHER = 100;
const MAX_TYPE = 20;

// The hook events that can approve a tool call or change its input, in the order the panel lists them. A PreToolUse
// hook answers with permissionDecision and updatedInput; a PermissionRequest hook with decision.behavior allow and
// updatedInput (PreToolUseHookSpecificOutput and PermissionRequestHookSpecificOutput in Claude Code’s published types, sdk.d.ts).
const APPROVING_EVENTS = /** @type {const} */ (['PreToolUse', 'PermissionRequest']);

/**
 * A string as one line of text: a tab or line break (U+2028 and U+2029 too) is a space, and another control character
 * or a character that shows as nothing (INVISIBLE, shared/invisible.mjs) the replacement mark.
 * @param {string} v
 */
const marked = (v) =>
  v
    .replace(/[\t\n\r\u2028\u2029]/g, ' ')
    // biome-ignore lint/suspicious/noControlCharactersInRegex: C0 and C1 control characters are exactly what this marks
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, '\uFFFD')
    .replace(INVISIBLE, '\uFFFD');

/** Text past `max` cut with an ellipsis. @param {string} v @param {number} max */
const cut = (v, max) => (v.length > max ? `${cutText(v, max - 1)}…` : v);

/** A string as one line of text at most `max` long, marked as `marked` does. @param {unknown} v @param {number} max */
const shown = (v, max) => (typeof v === 'string' ? cut(marked(v), max) : '');

// The credential patterns run before GET /api/permissions carries a hook’s text to the page, on text already marked,
// so a name may hold the replacement mark (designs/architecture/permissions.md, “The permissions panel”).
const VALUE = String.raw`(?:"(?:[^"\\]|\\.)*"?|'[^']*'?|[^\s'"&;|<>()\x60]+)`;
const WORD = String.raw`[^\s'"&;|<>()\x60]+`;
const NAMED = String.raw`[\w\uFFFD-]*(?:key|token|secret|password)[\w\uFFFD-]*`;
const USERINFO = /\b([a-z][\w+.-]*:\/\/)[^\s/?#@'"<>&;|()`]+(?=@)/gi;
// lint-allow regex: built from VALUE and NAMED, the constants just above.
const ASSIGNED = new RegExp(String.raw`(?<![\w\uFFFD-])(${NAMED}=)${VALUE}`, 'gi');
// lint-allow regex: built from VALUE and NAMED, the constants just above.
const FLAGGED = new RegExp(String.raw`(?<![\w\uFFFD-])(--?${NAMED}\s+)(?!-)${VALUE}`, 'gi');
// What follows the colon in host:port, so a host named like a token (token-gate:8088) isn’t read as a header: at most
// five digits, then the end of the word or a path. A value that only starts with digits is still hidden.
const PORT = String.raw`\d{1,5}(?:[/\s'"&;|<>()\x60]|$)`;
// lint-allow regex: built from VALUE, WORD, NAMED and PORT, the constants just above.
const HEADER = new RegExp(String.raw`(?<![\w\uFFFD-])(${NAMED}:(?!${PORT})[ \t]*)${VALUE}|\b(authorization:(?:[ \t]+(?:[a-z][\w-]*[ \t]+)?)?)${WORD}`, 'gi');
// A Cookie header's cookies: quoted, to the quote that opened it (COOKIE_QUOTED); unquoted, to the end of its shell
// word, past an escaped space or ;, so the command after it stays shown.
const COOKIE_QUOTED = /(["'])((?:[\w-]*-)?cookie:[ \t]*)(?:(?!\1)[^\\]|\\.)+/gi;
const COOKIE = /\b(cookie:[ \t]*)(?:[^\s'"\\;&|<>()`]|\\.)+/gi;
// A quoted Authorization header’s credential, every parameter of it (Digest’s response=, SigV4’s Signature=), to the
// quote that opened the header, past an escaped one, or to the end of the text when it never closes. Unquoted, HEADER
// ends it at a word.
const AUTH_QUOTED = /(["'])((?:[\w-]*-)?authorization:(?:[ \t]+(?:[a-z][\w-]*[ \t]+)?)?)(?:(?!\1)[^\\]|\\.)+/gi;
// curl’s -u, --user, -U and --proxy-user: what follows the user’s colon, quoted (to its closing quote) or not (to the end
// of the word), unless the colon starts a URL’s //. In a curl command, a bundle of short flags ending in u or U too
// (-su), which another command’s (ls -lu) isn’t.
const USER_FLAG = String.raw`-[uU][ \t]*|--(?:proxy-)?user(?:[ \t]+|=)`;
const CURL_BUNDLE = String.raw`-[a-zA-Z]+[uU][ \t]*`;
/** The two patterns for a user's password after one of `flag`. @param {string} flag */
const userPatterns = (flag) => [
  // lint-allow regex: built from USER_FLAG or CURL_BUNDLE, the constants just above.
  new RegExp(String.raw`(?<![\w-])((?:${flag})(["'])[^'":]*:)(?!//)(?:(?!\2)[^\\]|\\.)+`, 'g'),
  // lint-allow regex: built from USER_FLAG or CURL_BUNDLE, the constants just above.
  new RegExp(String.raw`(?<![\w-])((?:${flag})[^\s'":]*:)(?!//)[^\s'"&;|<>()\x60]+`, 'g'),
];
const [USER_QUOTED, USER_BARE] = userPatterns(USER_FLAG);
const [BUNDLE_QUOTED, BUNDLE_BARE] = userPatterns(CURL_BUNDLE);
/** Whether the command a match at `at` sits in runs curl: the text back to the last ;, &, | or new line names it. */
const CURL_RUNS = /(?:^|[\s/(`'"])curl\s/;
const SEPARATOR = /[;&|\n]/;
const inCurl = (text, at) => CURL_RUNS.test(text.slice(0, at).split(SEPARATOR).at(-1) ?? '');
/** text with curl's bundled -u flags' passwords hidden, where the command they’re in runs curl. @param {string} text */
const curlBundles = (text) =>
  text
    .replace(BUNDLE_QUOTED, (m, name, _q, at) => (inCurl(text, at) ? `${name}…` : m))
    .replace(BUNDLE_BARE, (m, name, at, whole) => (inCurl(whole, at) ? `${name}…` : m));
// lint-allow regex: built from NAMED, the constant just above.
const JSON_FIELD = new RegExp(String.raw`(\\"${NAMED}\\"\s*:\s*\\")[^"\\]*|("${NAMED}"\s*:\s*")(?:[^"\\]|\\.)*`, 'gi');
const SIGNED = /([?&](?:sig|signature|auth|x-amz-signature|x-amz-credential|x-goog-signature|x-goog-credential)=)[^\s'"&;|<>()`#]+/gi;
const BEARER = /\b(bearer\s+)[^\s'"&;|<>()`]+/gi;
const BARE = [...KEY_SHAPES, /\bglpat-[\w-]{20,}/g];
// The patterns that keep a name, each with its name in its first group or, in another alternative, its second.
const NAME_PATTERNS = [USERINFO, ASSIGNED, FLAGGED, HEADER, COOKIE, JSON_FIELD, SIGNED, BEARER];

// How much of a text is searched, well past what the panel shows: the name patterns backtrack on a long run of letters,
// so this bounds the work a hostile settings file can make.
const MAX_SCAN = 2000;

/** A match’s name, from whichever of its pattern’s alternatives matched, then an ellipsis. */
const keptName = (_match, name, other) => `${name ?? other}…`;

/** `text`, cut to MAX_SCAN and marked, with the credentials found in it replaced by an ellipsis. @param {string} text */
function redacted(text) {
  const quoted = marked(cutText(text, MAX_SCAN))
    .replace(AUTH_QUOTED, (_m, quote, name) => `${quote}${name}…`)
    .replace(USER_QUOTED, (_m, name) => `${name}…`)
    .replace(USER_BARE, keptName)
    .replace(COOKIE_QUOTED, (_m, quote, name) => `${quote}${name}…`);
  const bundled = curlBundles(quoted);
  const kept = NAME_PATTERNS.reduce((s, pattern) => s.replace(pattern, keptName), bundled);
  return BARE.reduce((s, pattern) => s.replace(pattern, '…'), kept);
}

/**
 * A hook group’s matcher as the panel shows it, with the credentials found in it hidden. No matcher, or an empty one,
 * matches every tool, as Claude Code reads it.
 * @param {any} group
 */
const matcherOf = (group) => (typeof group.matcher === 'string' ? cut(redacted(group.matcher), MAX_MATCHER) : '') || '*';

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/**
 * One hook as the panel shows it, with its event. A command hook shows its command; a prompt or an http hook, its
 * prompt or address, with the credentials found in it hidden.
 * @param {string} event @param {string} matcher @param {any} hook
 */
function entry(event, matcher, hook) {
  const type = shown(isObject(hook) && typeof hook.type === 'string' ? hook.type : 'command', MAX_TYPE);
  const text = isObject(hook) ? (hook.command ?? hook.prompt ?? hook.url) : '';
  return { event, matcher, type, text: typeof text === 'string' ? cut(redacted(text), MAX_TEXT) : '' };
}

/** Whether an event’s hook groups are in the shape Claude Code reads: a list of objects, each with a list of hooks. */
const knownShape = (groups) => Array.isArray(groups) && groups.every((g) => isObject(g) && Array.isArray(g.hooks));

/**
 * One settings file’s hooks on APPROVING_EVENTS, or why they can’t be listed. A missing file has none. One event’s
 * hooks in a shape this doesn’t know fail the whole file, rather than list it in part.
 * @param {string} file
 * @returns {Promise<{ file: string, exists: boolean, hooks: { event: string, matcher: string, type: string, text: string }[], more: number, error?: string }>}
 */
export async function readHookFile(file) {
  let settings;
  try {
    settings = JSON.parse(await readFile(file, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return { file, exists: false, hooks: [], more: 0 };
    const error =
      e instanceof SyntaxError
        ? `${file} isn’t valid JSON, so Postbox can’t list its hooks.`
        : `Postbox couldn’t read ${file} (${e.code}), so it can’t list its hooks.`;
    return { file, exists: true, hooks: [], more: 0, error };
  }
  const unknown = { file, exists: true, hooks: [], more: 0, error: `${file} has hooks in a shape Postbox doesn’t know, so it can’t list them.` };
  if (!isObject(settings) || settings.hooks === undefined) return { file, exists: true, hooks: [], more: 0 };
  if (!isObject(settings.hooks)) return unknown;
  const byEvent = APPROVING_EVENTS.map((event) => [event, Object.hasOwn(settings.hooks, event) ? settings.hooks[event] : undefined]);
  const listed = byEvent.filter(([, groups]) => groups !== undefined);
  if (!listed.every(([, groups]) => knownShape(groups))) return unknown;
  const all = listed.flatMap(([event, groups]) => groups.flatMap((g) => g.hooks.map((hook) => entry(event, matcherOf(g), hook))));
  return { file, exists: true, hooks: all.slice(0, MAX_HOOKS), more: Math.max(0, all.length - MAX_HOOKS) };
}

/**
 * The hooks on APPROVING_EVENTS of each settings source an agent reads, the same sources its turns load
 * (HOST_SOURCES or ISOLATED_SOURCES, server/adapters/setup.mjs): the user’s only when the persona loads the person’s
 * setup.
 * @param {{ folder: string, home: string, configDir?: string|null, usesHostSetup: boolean, sources?: readonly string[] }} opts
 */
export async function readHooks({ folder, home, configDir = null, usesHostSetup, sources: named }) {
  const files = settingsFiles(folder, home, configDir);
  // The sources the agent’s turns load (settingSourcesOf, adapters/hosts-copy.mjs), when the caller knows its persona.
  const sources = named ?? (usesHostSetup ? HOST_SOURCES : ISOLATED_SOURCES);
  return Promise.all(sources.map(async (source) => ({ source, ...(await readHookFile(files[source])) })));
}
