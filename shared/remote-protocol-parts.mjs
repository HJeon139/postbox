// The protocol’s checks on the parts of messages that more than one message carries (shared/remote-protocol.mjs):
// argv, env, files, attachments, settings, an exit, snapshot items, a permission request and its decision, and an
// error.

import { REVIEW_PICTURES } from './limits.mjs';
import {
  clip,
  ENV_RE,
  FILE_RE,
  fields,
  has,
  id,
  int,
  isObj,
  LOGS,
  list,
  obj,
  oneOf,
  opt,
  RESERVED,
  SIGNAL_RE,
  str,
  turnId,
  unique,
  utf8Bytes,
} from './remote-protocol-checks.mjs';
import { ERROR_CODES, HOST_ENFORCED, REMOTE_LIMITS } from './remote-protocol-constants.mjs';
import { checkHostSettings } from './remote-settings.mjs';

export function checkArgv(v) {
  const e = list(v, 'start.argv', REMOTE_LIMITS.args, (a, i) => {
    if (typeof a !== 'string') return `start.argv[${i}] must be text.`;
    if (a.includes('\0')) return `start.argv[${i}] can’t contain a NUL character.`;
    const n = utf8Bytes(a);
    return n > REMOTE_LIMITS.argBytes ? `start.argv[${i}] is ${n} bytes; Linux limits one argument to 128 KiB.` : '';
  });
  if (e) return e;
  const total = v.reduce((n, a) => n + utf8Bytes(a) + 1, 0);
  return total > REMOTE_LIMITS.argvBytes ? `start.argv is ${total} bytes in all; the limit is ${REMOTE_LIMITS.argvBytes}.` : '';
}

export function checkEnv(v) {
  if (!isObj(v)) return 'start.env must be an object of names to values.';
  const names = Object.keys(v);
  if (names.length > REMOTE_LIMITS.envVars) return `start.env has ${names.length} variables; the limit is ${REMOTE_LIMITS.envVars}.`;
  for (const k of names) {
    if (!ENV_RE.test(k) || k.length > REMOTE_LIMITS.envNameChars)
      return `start.env’s “${clip(k)}” isn’t a variable name: capital letters, digits and _, not starting with a digit.`;
    const val = v[k];
    if (typeof val !== 'string') return `start.env.${k} must be text.`;
    if (val.includes('\0')) return `start.env.${k} can’t contain a NUL character.`;
    if (utf8Bytes(val) > REMOTE_LIMITS.envValueBytes) return `start.env.${k} is over ${REMOTE_LIMITS.envValueBytes} bytes.`;
  }
  return '';
}

/**
 * start.agentFile: a Kiro CLI custom agent file, which Kiro reads from `<its home>/agents/`, not from the turn folder.
 * Postbox sends only its name and text. The daemon picks the folder from the Kiro home the runner will use (start.env’s
 * KIRO_HOME, which must be under ~/.postbox-remote, else its own KIRO_HOME, else ~/.kiro), writes the file there 0600,
 * never over one already there, and removes it when the turn ends.
 */
export function checkAgentFile(v) {
  const e =
    fields(v, 'start.agentFile', ['name', 'text']) ||
    (typeof v.name === 'string' && FILE_RE.test(v.name) && !v.name.includes('..') && v.name.endsWith('.json')
      ? ''
      : `start.agentFile.name must be a plain file name ending in .json; got “${clip(v.name)}”.`) ||
    str(v.text, 'start.agentFile.text', Number.MAX_SAFE_INTEGER);
  if (e) return e;
  const n = utf8Bytes(v.text);
  return n > REMOTE_LIMITS.fileBytes ? `start.agentFile.text is ${n} bytes; the limit is ${REMOTE_LIMITS.fileBytes}.` : '';
}

export function checkFiles(v) {
  let total = 0;
  return (
    list(v, 'start.files', REMOTE_LIMITS.files, (f, i) => {
      const at = `start.files[${i}]`;
      const e = fields(f, at, ['name', 'text']);
      if (e) return e;
      if (typeof f.name !== 'string' || !FILE_RE.test(f.name) || f.name.includes('..'))
        return `${at}.name must be a plain file name: letters, digits, . _ and -, starting with a letter or digit, with no / or ..; got “${clip(f.name)}”.`;
      if (RESERVED.has(f.name)) return `${at}.name “${f.name}” is one of the turn folder’s own files.`;
      if (typeof f.text !== 'string') return `${at}.text must be text.`;
      const n = utf8Bytes(f.text);
      if (n > REMOTE_LIMITS.fileBytes) return `${at} (${f.name}) is ${n} bytes; the limit is ${REMOTE_LIMITS.fileBytes}.`;
      total += n;
      return total > REMOTE_LIMITS.filesBytes ? `start.files are over ${REMOTE_LIMITS.filesBytes} bytes in all.` : '';
    }) ||
    unique(
      v.map((f) => f.name),
      'start.files',
      'file',
    )
  );
}

/** Base64’s alphabet, with `=` only at the end: with a length that’s a multiple of 4, RFC 4648’s padded form. */
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

/** The bytes a base64 string decodes to, without decoding it. @param {string} s */
const base64Bytes = (s) => (s.length / 4) * 3 - (s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0);

/**
 * start.attachments: the person’s files, which the daemon writes under the turn folder’s ATTACHMENTS_DIR. Each is a
 * plain name and its bytes as base64, so any file crosses, NUL and all; the limits count the decoded bytes.
 */
export function checkAttachments(v) {
  let total = 0;
  return (
    list(v, 'start.attachments', REMOTE_LIMITS.attachments, (f, i) => {
      const at = `start.attachments[${i}]`;
      const e = fields(f, at, ['name', 'base64']);
      if (e) return e;
      if (typeof f.name !== 'string' || !FILE_RE.test(f.name) || f.name.includes('..'))
        return `${at}.name must be a plain file name: letters, digits, . _ and -, starting with a letter or digit, with no / or ..; got “${clip(f.name)}”.`;
      if (typeof f.base64 !== 'string' || f.base64.length % 4 !== 0 || !BASE64_RE.test(f.base64))
        return `${at}.base64 must be the file’s bytes in base64, padded with = to a multiple of 4 characters.`;
      const n = base64Bytes(f.base64);
      if (n > REMOTE_LIMITS.attachmentBytes) return `${at} (${f.name}) is ${n} bytes; the limit is ${REMOTE_LIMITS.attachmentBytes}.`;
      total += n;
      return total > REMOTE_LIMITS.attachmentsBytes ? `start.attachments are over ${REMOTE_LIMITS.attachmentsBytes} bytes in all.` : '';
    }) ||
    unique(
      v.map((f) => f.name),
      'start.attachments',
      'file',
    )
  );
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * Whether base64 is the one spelling of its bytes: the bits its padding leaves unused in the last character before it
 * are 0, as every encoder writes them, so one picture has one wire form (#2581). @param {string} s  padded, of the alphabet
 */
function canonical(s) {
  if (s.endsWith('==')) return (ALPHABET.indexOf(s[s.length - 3]) & 0b1111) === 0;
  if (s.endsWith('=')) return (ALPHABET.indexOf(s[s.length - 2]) & 0b11) === 0;
  return true;
}

/**
 * The kinds of picture models take (the Claude vision docs, “Supported formats”; Codex’s are the same): those a review
 * picture goes as (server/review-picture-files.mjs), and a tool reply’s images may be.
 */
export const MODEL_IMAGE_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

/**
 * A tool’s pictures (a review’s, a message’s or an app’s) as MCP content after its text, each after its name:
 * one mapper for the laptop’s server (server/mcp.mjs) and a host’s shim (shim-harness.mjs), so both give an agent the same parts (#2581).
 * @param {{ name: string, mimeType: string, data: string }[]} images
 */
export const namedImageParts = (images) =>
  images.flatMap((i) => [
    { type: 'text', text: `Picture ${i.name}:` },
    { type: 'image', data: i.data, mimeType: i.mimeType },
  ]);

/**
 * A tool reply’s pictures (`reply.images`, `result.images`; #2581): read_message’s of a review, for an agent on a host
 * that sees a tool’s images. Each a name, its type and its bytes as base64; at most REVIEW_PICTURES’ count and bytes
 * in all, as Postbox fits them, so a reply with its text at replyChars still fits in lineBytes.
 * @param {unknown} v @param {string} at
 */
export function checkImages(v, at) {
  let total = 0;
  return list(v, at, REVIEW_PICTURES.count, (f, i) => {
    const here = `${at}[${i}]`;
    const e = fields(f, here, ['name', 'mimeType', 'data']) || str(f.name, `${here}.name`, 200, 1) || oneOf(f.mimeType, `${here}.mimeType`, MODEL_IMAGE_TYPES);
    if (e) return e;
    if (typeof f.data !== 'string' || !f.data || f.data.length % 4 !== 0 || !BASE64_RE.test(f.data) || !canonical(f.data))
      return `${here}.data must be the picture’s bytes in canonical base64, padded with = to a multiple of 4 characters.`;
    total += base64Bytes(f.data);
    return total > REVIEW_PICTURES.bytes ? `${at} are over ${REVIEW_PICTURES.bytes} bytes in all.` : '';
  });
}

/**
 * The line of read_message’s answer that says a review’s pictures follow it as images (server/review-picture-reads.mjs),
 * which the host’s broker replaces wherever the answer goes without them (broker-pictures.mjs, withoutPictures), so no
 * text promises a picture that didn’t come (#2581). @param {number} revision @param {string[]} names
 */
export const picturesFollowLine = (revision, names) => `[Postbox] The pictures of revision ${revision} follow, each after its name: ${names.join(', ')}.`;
/** The same line for the pictures the person attached to a message read_message gives (#2896). @param {string[]} names */
export const attachedPicturesLine = (names) => `[Postbox] The pictures attached to this message follow, each after its name: ${names.join(', ')}.`;
/** Either line, as the broker finds it. */
export const PICTURES_FOLLOW = /^\[Postbox\] The pictures (?:of revision \d+|attached to this message) follow, each after its name: .*\.$/;
/** The calls whose answer can carry pictures (#2581, #2896): only these wait for, and ask for, `images`. */
export const PICTURE_TOOLS = new Set(['read_message', 'view_app']);

/** `hello.settings`: only HOST_ENFORCED, each checked by remote-settings.mjs so the ranges and the path rule live in one place. */
export function checkSettings(v) {
  const e = fields(v, 'hello.settings', [], [...HOST_ENFORCED]);
  if (e) return e;
  const r = checkHostSettings(v);
  return r.ok ? '' : `hello.settings: ${r.error}`;
}

export function checkExit(v, at) {
  return (
    fields(v, at, ['code', 'signal', 'at']) ||
    (v.code === null ? '' : int(v.code, `${at}.code`, 0, 255)) ||
    (v.signal === null || (typeof v.signal === 'string' && SIGNAL_RE.test(v.signal)) ? '' : `${at}.signal must be a signal name such as SIGINT, or null.`) ||
    ((v.code === null) === (v.signal === null) ? `${at} has a code or a signal, never both or neither.` : '') ||
    int(v.at, `${at}.at`, 0, Number.MAX_SAFE_INTEGER)
  );
}

export function checkItems(v, at) {
  return (
    list(v, at, REMOTE_LIMITS.snapshotItems, (it, i) => {
      const a = `${at}[${i}]`;
      return (
        fields(it, a, ['id', 'line', 'text'], ['blockId']) ||
        id(it.id, `${a}.id`) ||
        opt(it.blockId, (b) => id(b, `${a}.blockId`)) ||
        str(it.line, `${a}.line`, REMOTE_LIMITS.snapshotLineChars) ||
        str(it.text, `${a}.text`, REMOTE_LIMITS.snapshotTextChars)
      );
    }) ||
    unique(
      v.map((it) => it.id),
      at,
      'item',
    )
  );
}

/**
 * permission_prompt’s arguments, as shared/mcp-tools.mjs’s inputSchema names them. Claude Code owns them and may add
 * one, which server/mcp.mjs’s permission() ignores, so a field not named here passes; the line limit still bounds it.
 */
export function checkRequest(v, at) {
  return (
    obj(v, at) ||
    has(v, at, ['tool_name', 'input']) ||
    str(v.tool_name, `${at}.tool_name`, 256, 1) ||
    obj(v.input, `${at}.input`) ||
    opt(v.tool_use_id, (x) => str(x, `${at}.tool_use_id`, 256)) ||
    opt(v.permission_suggestions, (x) => list(x, `${at}.permission_suggestions`, 64, (s, i) => obj(s, `${at}.permission_suggestions[${i}]`))) ||
    opt(v.agent_id, (x) => str(x, `${at}.agent_id`, 256))
  );
}

/** The decision a permission prompt tool returns: { behavior: 'allow', updatedInput } or { behavior: 'deny', message }. */
export function checkDecision(v, at) {
  if (!isObj(v)) return `${at} must be an object.`;
  if (v.behavior === 'allow')
    return (
      fields(v, at, ['behavior', 'updatedInput'], ['updatedPermissions']) ||
      obj(v.updatedInput, `${at}.updatedInput`) ||
      opt(v.updatedPermissions, (x) => list(x, `${at}.updatedPermissions`, 64, (s, i) => obj(s, `${at}.updatedPermissions[${i}]`)))
    );
  if (v.behavior === 'deny') return fields(v, at, ['behavior', 'message']) || str(v.message, `${at}.message`, REMOTE_LIMITS.messageChars, 1);
  return `${at}.behavior must be allow or deny; got “${clip(v.behavior)}”.`;
}

/**
 * { code, message, re?, turn?, id?, persona?, log? }: re is the type of the message it answers, turn the turn it’s about, and id the
 * prompt or tool call it names, within that turn: an `re: 'prompt-expired'` error names the prompt whose end the daemon
 * couldn’t record, so Postbox ends exactly that card.
 */
export function checkError(m, { readLogs = false } = {}) {
  return (
    fields(m, 'error', ['code', 'message'], ['re', 'turn', 'id', 'persona', 'log']) ||
    opt(m.log, (v) =>
      readLogs && m.re === 'read' && m.turn !== undefined
        ? oneOf(v, 'error.log', LOGS)
        : 'error.log names the log a read was for, so it comes with re: read and a turn on the channel to Postbox.',
    ) ||
    oneOf(m.code, 'error.code', ERROR_CODES) ||
    str(m.message, 'error.message', REMOTE_LIMITS.messageChars, 1) ||
    opt(m.re, (v) => (typeof v === 'string' && /^[a-z][a-z-]{0,31}$/.test(v) ? '' : 'error.re must be the type of the message it answers.')) ||
    opt(m.turn, (v) => turnId(v, 'error.turn')) ||
    opt(m.id, (v) => id(v, 'error.id')) ||
    (m.id !== undefined && m.turn === undefined ? 'error.id names a prompt or a tool call within a turn, so it comes with error.turn.' : '') ||
    // The persona a refused `forget` was for (#1683), so Postbox settles nothing but that one.
    opt(m.persona, (v) => id(v, 'error.persona')) ||
    (m.persona !== undefined && m.re !== 'forget' ? 'error.persona names the persona a forget was for, so it comes with re: forget.' : '')
  );
}

/**
 * welcome.loginPath (#672): what the daemon’s login shell gave, as a count of PATH entries and how long it took, never
 * the entries; or why it gave nothing.
 */
export function checkLoginPath(v) {
  if (!isObj(v) || typeof v.ok !== 'boolean') return 'welcome.loginPath must be an object with ok, true or false.';
  if (v.ok)
    return (
      fields(v, 'welcome.loginPath', ['ok', 'entries', 'ms']) ||
      int(v.entries, 'welcome.loginPath.entries', 0, 1000) ||
      int(v.ms, 'welcome.loginPath.ms', 0, 3_600_000)
    );
  return fields(v, 'welcome.loginPath', ['ok', 'why']) || str(v.why, 'welcome.loginPath.why', REMOTE_LIMITS.messageChars, 1);
}

/**
 * Where a welcome’s harness was looked for, for a message: its looked folders, the first fromLogin of them named as
 * the login shell’s (#672). @param {{ looked?: string[], fromLogin?: number } | undefined} h
 */
export function lookedText(h) {
  const looked = h?.looked ?? [];
  if (!looked.length) return 'no folders';
  const n = Math.min(h?.fromLogin ?? 0, looked.length);
  if (!n) return looked.join(', ');
  const rest = looked.slice(n);
  return `${looked.slice(0, n).join(', ')} (from your login shell’s PATH)${rest.length ? `, then ${rest.join(', ')}` : ''}`;
}
