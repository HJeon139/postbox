// The messages Postbox and its daemon send each other over the SSH channel’s stdio (shared/remote-protocol.mjs). Each
// maps a message type to its validator, which returns an error to show or ''. Field types are in each validator.

import { isModelId, MAX_MODELS } from './model-ids.mjs';
import { checkAccounted, checkAccountsAsked } from './remote-protocol-accounts.mjs';
import {
  bool,
  clip,
  fields,
  hostPath,
  id,
  int,
  LOGS,
  lineSpan,
  list,
  obj,
  oneOf,
  opt,
  str,
  streamLine,
  TURN_STATES,
  token,
  turnId,
  unique,
  VERSION_RE,
} from './remote-protocol-checks.mjs';
import { HARNESSES, MESSAGE_FILE, REMOTE_LIMITS, STDIN_KINDS, TOOL_ROUTES } from './remote-protocol-constants.mjs';
import { checkJobStates, checkKeep } from './remote-protocol-jobs.mjs';
import {
  checkAgentFile,
  checkArgv,
  checkAttachments,
  checkDecision,
  checkEnv,
  checkError,
  checkExit,
  checkFiles,
  checkImages,
  checkItems,
  checkLoginPath,
  checkRequest,
  checkSettings,
} from './remote-protocol-parts.mjs';
import { checkPlaceAsked, checkPlaced } from './remote-protocol-place.mjs';
import { checkAgentPlugin } from './remote-protocol-plugin.mjs';
import { checkSigned } from './remote-protocol-signins.mjs';
import { TRANSFER_ANSWERS, TRANSFER_ASKED } from './remote-protocol-transfer.mjs';

export const POSTBOX_CHANNELS = {
  /** Postbox → daemon, over the SSH channel’s stdin. */
  'postbox-to-daemon': {
    /** { version, token, takeover?, settings? } */
    hello: (m) =>
      fields(m, 'hello', ['version', 'token'], ['instance', 'takeover', 'settings']) ||
      int(m.version, 'hello.version', 1, 1_000_000) ||
      token(m.token, 'hello.token') ||
      opt(m.instance, (v) => token(v, 'hello.instance')) ||
      opt(m.takeover, (v) => bool(v, 'hello.takeover')) ||
      opt(m.settings, (v) => checkSettings(v)),
    /** { turn, harness, folder, argv, env, stdin, files, agentFile?, agentPlugin?, attachments?, claudeCheck? } */
    start: (m) =>
      fields(m, 'start', ['turn', 'harness', 'folder', 'argv', 'env', 'stdin', 'files'], ['agentFile', 'agentPlugin', 'attachments', 'claudeCheck']) ||
      turnId(m.turn, 'start.turn') ||
      oneOf(m.harness, 'start.harness', HARNESSES) ||
      hostPath(m.folder, 'start.folder') ||
      checkArgv(m.argv) ||
      checkEnv(m.env) ||
      oneOf(m.stdin, 'start.stdin', STDIN_KINDS) ||
      checkFiles(m.files) ||
      (m.stdin === 'file' && !m.files.some((f) => f.name === MESSAGE_FILE)
        ? `A turn that reads its stdin from a file must send ${MESSAGE_FILE} in start.files.`
        : '') ||
      opt(m.agentFile, (v) => (m.harness === 'kiro-cli' ? checkAgentFile(v) : `start.agentFile is only for kiro-cli; this start is for ${m.harness}.`)) ||
      opt(m.agentPlugin, (v) =>
        m.harness === 'antigravity-cli' ? checkAgentPlugin(v) : `start.agentPlugin is only for antigravity-cli; this start is for ${m.harness}.`,
      ) ||
      opt(m.attachments, (v) => checkAttachments(v)) ||
      // The claude version floor a daemon that checks claude holds the turn to (#1084), for claude only.
      opt(m.claudeCheck, (v) =>
        m.harness === 'claude-code'
          ? fields(v, 'start.claudeCheck', ['denyPrompts']) || bool(v.denyPrompts, 'start.claudeCheck.denyPrompts')
          : `start.claudeCheck is only for claude-code; this start is for ${m.harness}.`,
      ),
    /** { turn, home, threads: [{ id, items: SnapshotItem[] }] }: the whole snapshot, replacing any before. */
    snapshot: (m) =>
      fields(m, 'snapshot', ['turn', 'home', 'threads']) ||
      turnId(m.turn, 'snapshot.turn') ||
      id(m.home, 'snapshot.home') ||
      list(m.threads, 'snapshot.threads', REMOTE_LIMITS.snapshotThreads, (t, i) => {
        const at = `snapshot.threads[${i}]`;
        return fields(t, at, ['id', 'items']) || id(t.id, `${at}.id`) || checkItems(t.items, `${at}.items`);
      }) ||
      unique(
        m.threads.map((t) => t.id),
        'snapshot.threads',
        'thread',
      ) ||
      (m.threads.some((t) => t.id === m.home) ? '' : `snapshot.home “${clip(m.home)}” must be one of snapshot.threads.`),
    /** { turn, thread, items }: items added or changed in one thread of the snapshot; an existing ID is replaced in place. */
    'snapshot-items': (m) =>
      fields(m, 'snapshot-items', ['turn', 'thread', 'items']) ||
      turnId(m.turn, 'snapshot-items.turn') ||
      id(m.thread, 'snapshot-items.thread') ||
      checkItems(m.items, 'snapshot-items.items'),
    /** { turn, from, log? }: lines from that byte offset, then new ones as they come. */
    read: (m) =>
      fields(m, 'read', ['turn', 'from'], ['log']) ||
      turnId(m.turn, 'read.turn') ||
      int(m.from, 'read.from', 0, Number.MAX_SAFE_INTEGER) ||
      opt(m.log, (v) => oneOf(v, 'read.log', LOGS)),
    /** { turn, line }: a line for a held stdin, without its \n. */
    write: (m) => fields(m, 'write', ['turn', 'line']) || turnId(m.turn, 'write.turn') || streamLine(m.line, 'write.line'),
    /** { turn, prompt, result }: the person’s answer to a waiting permission prompt, the `prompt` with that turn and ID. */
    answer: (m) =>
      fields(m, 'answer', ['turn', 'prompt', 'result']) ||
      turnId(m.turn, 'answer.turn') ||
      id(m.prompt, 'answer.prompt') ||
      checkDecision(m.result, 'answer.result'),
    /** { turn, id, ok, text, images? }: Postbox’s answer to the `tool` with that turn and ID; images, the pictures a read_message or view_app gives (#2581, #2896). */
    reply: (m) =>
      fields(m, 'reply', ['turn', 'id', 'ok', 'text'], ['images']) ||
      turnId(m.turn, 'reply.turn') ||
      id(m.id, 'reply.id') ||
      bool(m.ok, 'reply.ok') ||
      str(m.text, 'reply.text', REMOTE_LIMITS.replyChars) ||
      opt(m.images, (v) => checkImages(v, 'reply.images')),
    /** { turn, keep?, at? }: keep names the background jobs to leave running, for a turn whose reply has come, as far as
     * Postbox has read: at is that offset of out.jsonl, and the turn runs on if it has written more since (#1614). */
    stop: (m) =>
      m.keep === undefined
        ? fields(m, 'stop', ['turn']) || turnId(m.turn, 'stop.turn')
        : fields(m, 'stop', ['turn', 'keep', 'at']) || turnId(m.turn, 'stop.turn') || checkKeep(m.keep) || int(m.at, 'stop.at', 0, Number.MAX_SAFE_INTEGER),
    /** { turn }: which of the jobs kept at that turn’s end still run, answered by `jobs`. */
    jobs: (m) => fields(m, 'jobs', ['turn']) || turnId(m.turn, 'jobs.turn'),
    /** { turn, job }: stop one of them, answered by `jobs`. */
    'job-stop': (m) => fields(m, 'job-stop', ['turn', 'job']) || turnId(m.turn, 'job-stop.turn') || id(m.job, 'job-stop.job'),
    /** { turn, upTo }: Postbox has applied out.jsonl up to this offset. */
    ack: (m) => fields(m, 'ack', ['turn', 'upTo']) || turnId(m.turn, 'ack.turn') || int(m.upTo, 'ack.upTo', 0, Number.MAX_SAFE_INTEGER),
    /** {}: stop everything and delete ~/.postbox-remote. */
    remove: (m) => fields(m, 'remove', []),
    /** {}: run the host’s signInCheck (hello.settings’), answered by `checked`. */
    check: (m) => fields(m, 'check', []),
    /** { harness }: list the models the host’s own CLI for that harness offers, answered by `listed`. */
    models: (m) => fields(m, 'models', ['harness']) || oneOf(m.harness, 'models.harness', HARNESSES),
    /** {}: say whether each harness the welcome found is signed in, answered by `signed` (#1608). */
    signins: (m) => fields(m, 'signins', []),
    /** {}: say which account each harness there is signed in to, answered by `accounted` (remote-protocol-accounts.mjs). */
    accounts: checkAccountsAsked,
    /** { persona }: remove a deleted persona’s memory folder, ~/.postbox-remote/memory/<persona>, answered by `forgotten` (#491). */
    forget: (m) => fields(m, 'forget', ['persona']) || id(m.persona, 'forget.persona'),
    /** Make or close a temporary agent’s copy of its parent’s folder, answered by `placed` (#1614). */
    place: checkPlaceAsked,
    /**
     * { images? }: what this Postbox takes beyond what its hello’s version says, sent after each welcome: images, a
     * `reply` with pictures (#2581, #2896). New without a version number: a daemon from before it refuses it as a
     * message it doesn’t carry, and never asks for what it names.
     */
    features: (m) => fields(m, 'features', [], ['images']) || opt(m.images, (v) => bool(v, 'features.images')),
    ...TRANSFER_ASKED,
  },

  /** daemon → Postbox, over the SSH channel’s stdout. */
  'daemon-to-postbox': {
    /** The reply to a good hello. */
    welcome: (m) =>
      fields(m, 'welcome', ['version', 'home', 'node', 'harnesses', 'problems', 'turns'], ['loginPath', 'claudeChecks', 'keepsJobs', 'machine']) ||
      opt(m.machine, (v) => str(v, 'welcome.machine', 255)) ||
      opt(m.keepsJobs, (v) => bool(v, 'welcome.keepsJobs')) ||
      opt(m.claudeChecks, (v) => bool(v, 'welcome.claudeChecks')) ||
      int(m.version, 'welcome.version', 1, 1_000_000) ||
      hostPath(m.home, 'welcome.home') ||
      fields(m.node, 'welcome.node', ['path', 'version']) ||
      hostPath(m.node.path, 'welcome.node.path') ||
      str(m.node.version, 'welcome.node.version', 64) ||
      list(m.harnesses, 'welcome.harnesses', HARNESSES.length, (h, i) => {
        const at = `welcome.harnesses[${i}]`;
        return (
          fields(h, at, ['name', 'path', 'version', 'looked'], ['fromLogin']) ||
          oneOf(h.name, `${at}.name`, HARNESSES) ||
          (h.path === null ? '' : hostPath(h.path, `${at}.path`)) ||
          (h.version === null ? '' : str(h.version, `${at}.version`, 200)) ||
          list(h.looked, `${at}.looked`, REMOTE_LIMITS.looked, (p, j) => hostPath(p, `${at}.looked[${j}]`)) ||
          opt(h.fromLogin, (n) => int(n, `${at}.fromLogin`, 0, REMOTE_LIMITS.looked))
        );
      }) ||
      unique(
        m.harnesses.map((h) => h.name),
        'welcome.harnesses',
        'harness',
      ) ||
      list(m.problems, 'welcome.problems', REMOTE_LIMITS.problems, (p, i) => {
        const at = `welcome.problems[${i}]`;
        return fields(p, at, ['code', 'message']) || id(p.code, `${at}.code`) || str(p.message, `${at}.message`, REMOTE_LIMITS.messageChars, 1);
      }) ||
      opt(m.loginPath, checkLoginPath) ||
      list(m.turns, 'welcome.turns', REMOTE_LIMITS.turns, (t, i) => {
        const at = `welcome.turns[${i}]`;
        return (
          fields(t, at, ['turn', 'harness', 'state', 'size', 'exit'], ['unkilled']) ||
          turnId(t.turn, `${at}.turn`) ||
          oneOf(t.harness, `${at}.harness`, HARNESSES) ||
          oneOf(t.state, `${at}.state`, TURN_STATES) ||
          int(t.size, `${at}.size`, 0, Number.MAX_SAFE_INTEGER) ||
          turnEnd(t, at)
        );
      }),
    /** { turn }: the runner is up and runner.json is written. */
    started: (m) => fields(m, 'started', ['turn']) || turnId(m.turn, 'started.turn'),
    /** { turn, log?, offset, next, text, cut? } */
    line: (m) =>
      fields(m, 'line', ['turn', 'offset', 'next', 'text'], ['log', 'cut']) ||
      turnId(m.turn, 'line.turn') ||
      opt(m.log, (v) => oneOf(v, 'line.log', LOGS)) ||
      int(m.offset, 'line.offset', 0, Number.MAX_SAFE_INTEGER) ||
      int(m.next, 'line.next', 0, Number.MAX_SAFE_INTEGER) ||
      opt(m.cut, (v) => (v === true ? '' : 'line.cut is only ever true.')) ||
      (m.cut ? (m.text === '' ? '' : 'A cut line’s text must be empty.') : streamLine(m.text, 'line.text')) ||
      (m.cut ? (m.next > m.offset ? '' : 'A cut line must move the offset on.') : lineSpan(m.offset, m.next, m.text)),
    /** { turn, upTo }: a `write` reached the held stdin; upTo is in.jsonl’s size after it. */
    written: (m) => fields(m, 'written', ['turn', 'upTo']) || turnId(m.turn, 'written.turn') || int(m.upTo, 'written.upTo', 1, Number.MAX_SAFE_INTEGER),
    /** { turn, log, size }: a `read` has sent every line of that log up to `size`, its size when the first pass got there. */
    'caught-up': (m) =>
      fields(m, 'caught-up', ['turn', 'log', 'size']) ||
      turnId(m.turn, 'caught-up.turn') ||
      oneOf(m.log, 'caught-up.log', LOGS) ||
      int(m.size, 'caught-up.size', 0, Number.MAX_SAFE_INTEGER),
    /** { turn, exit, size, unkilled?, error? }: after the turn’s last line; exit is null for an interrupted turn. unkilled: its
     * runner hung past the silence ceiling and its process was still there after its SIGKILL, so it may still run (#872). error:
     * the line agy wrote for programs as the turn failed, and the one saying it couldn’t use Auto, which a turn that went
     * well can have too (agy-error-line.mjs); nothing else of its stderr crosses. */
    ended: (m) =>
      fields(m, 'ended', ['turn', 'exit', 'size'], ['unkilled', 'error']) ||
      turnId(m.turn, 'ended.turn') ||
      (m.exit === null ? '' : checkExit(m.exit, 'ended.exit')) ||
      opt(m.unkilled, (v) => (typeof v === 'boolean' ? '' : 'ended.unkilled must be true or false.')) ||
      opt(m.error, (v) => str(v, 'ended.error', REMOTE_LIMITS.messageChars, 1)) ||
      int(m.size, 'ended.size', 0, Number.MAX_SAFE_INTEGER),
    /** { turn, jobs: [{ id, state }] }: the background jobs kept at that turn’s end, and whether each still runs (#1614). */
    jobs: (m) => fields(m, 'jobs', ['turn', 'jobs']) || turnId(m.turn, 'jobs.turn') || checkJobStates(m.jobs),
    /** { turn, id, name, args }: a shim tool call for Postbox; id is the shim’s, unique only within the turn. */
    tool: (m) =>
      fields(m, 'tool', ['turn', 'id', 'name', 'args'], ['images']) ||
      turnId(m.turn, 'tool.turn') ||
      id(m.id, 'tool.id') ||
      (Object.hasOwn(TOOL_ROUTES, m.name) && TOOL_ROUTES[m.name] !== 'host' ? '' : `tool.name “${clip(m.name)}” isn’t a tool Postbox answers.`) ||
      obj(m.args, 'tool.args') ||
      // images: its reply may carry pictures (#2581), which the daemon says only when this Postbox and the calling shim
      // each said they take them (`features`), so an older one on either side never gets a field it would refuse.
      opt(m.images, (v) => (v === true ? '' : 'tool.images must be true when it’s there.')),
    /** { id, turn, request, entry? }: a permission prompt waiting in the shim; id is the shim’s, unique only within the
     * turn. entry is the daemon’s own ID for its record of the prompt, which no shim chooses, the same in every resend:
     * Postbox knows a resend by it (#353). */
    prompt: (m) =>
      fields(m, 'prompt', ['id', 'turn', 'request'], ['entry']) ||
      id(m.id, 'prompt.id') ||
      turnId(m.turn, 'prompt.turn') ||
      opt(m.entry, (v) => id(v, 'prompt.entry')) ||
      checkRequest(m.request, 'prompt.request'),
    /** { id, turn, at, reason? }: nobody can answer it any more: the host denied it at permissionWaitMax (`expired`,
     * the default), or the harness canceled the call (`canceled`). */
    'prompt-expired': (m) =>
      fields(m, 'prompt-expired', ['id', 'turn', 'at'], ['reason']) ||
      id(m.id, 'prompt-expired.id') ||
      turnId(m.turn, 'prompt-expired.turn') ||
      int(m.at, 'prompt-expired.at', 0, Number.MAX_SAFE_INTEGER) ||
      opt(m.reason, (v) => oneOf(v, 'prompt-expired.reason', ['expired', 'canceled'])),
    /** { turn, version, state }: a turn left running under Postbox `version` on this host, which this daemon relays to
     * that version’s daemon (#759): `off` when it couldn’t, `lost` when the relay ended while the turn ran. */
    relay: (m) =>
      fields(m, 'relay', ['turn', 'version', 'state']) ||
      turnId(m.turn, 'relay.turn') ||
      (typeof m.version === 'string' && VERSION_RE.test(m.version) ? '' : 'relay.version must be a version such as 0.10.0.') ||
      oneOf(m.state, 'relay.state', ['off', 'lost']),
    /** {}: everything is stopped and deleted; the daemon exits next. */
    removed: (m) => fields(m, 'removed', []),
    /** { ok, code, at }: how the signInCheck a `check` ran exited; ok exactly when code is 0, at when it ended. */
    checked: (m) =>
      fields(m, 'checked', ['ok', 'code', 'at']) ||
      bool(m.ok, 'checked.ok') ||
      (m.code === null ? '' : int(m.code, 'checked.code', 0, 255)) ||
      int(m.at, 'checked.at', 0, Number.MAX_SAFE_INTEGER) ||
      (m.ok === (m.code === 0) ? '' : 'checked.ok is true exactly when checked.code is 0.'),
    /** { persona }: that persona’s memory folder is gone from the host, or was never there. */
    forgotten: (m) => fields(m, 'forgotten', ['persona']) || id(m.persona, 'forgotten.persona'),
    /** { harness, models }: what the host’s CLI for that harness listed; none when it isn’t there or couldn’t list. */
    listed: (m) =>
      fields(m, 'listed', ['harness', 'models']) ||
      oneOf(m.harness, 'listed.harness', HARNESSES) ||
      list(m.models, 'listed.models', MAX_MODELS, (v, i) => (isModelId(v) ? '' : `listed.models[${i}] must be a model ID; got “${clip(v)}”.`)) ||
      unique(m.models, 'listed.models', 'model'),
    signed: checkSigned,
    accounted: checkAccounted,
    placed: checkPlaced,
    ...TRANSFER_ANSWERS,
    error: (m) => checkError(m, { readLogs: true }),
  },
};

/**
 * A welcome turn’s exit, and its unkilled: as ended’s, its process may still run there, so only an interrupted turn
 * has one (#872). @param {any} t @param {string} at
 */
function turnEnd(t, at) {
  if (t.unkilled !== undefined) {
    const bad = bool(t.unkilled, `${at}.unkilled`);
    if (bad) return bad;
    if (t.state !== 'interrupted') return `${at}.unkilled is only for an interrupted turn.`;
  }
  if (t.state === 'ended') return checkExit(t.exit, `${at}.exit`);
  return t.exit === null ? '' : `${at}.exit must be null unless the turn has ended.`;
}
