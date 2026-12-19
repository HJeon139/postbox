// The Antigravity CLI backend on a remote host (#2315, ctx.remote; designs/architecture/remote-hosts.md, “Antigravity on a
// host”): the turn runs through the host’s daemon (server/remote/process.mjs’s remoteSpawn), with these differences:
// - The plugin goes in `start.agentPlugin`, and the daemon writes it where agy starts: a folder of this conversation’s
//   own under ~/postbox-work, since two turns in one folder would overwrite each other’s. The agent works in the host
//   folder, as every backend’s does there, which agy gets with --add-dir. There’s no worktree, and no commit.
// - Postbox’s server in the plugin is the host’s stdio shim, and the hook is the host’s own, which the daemon checks
//   before anything starts. It asks through the shim too (server/remote/host/agy-hook-ask.mjs), told its turn and what it
//   decides by in its environment, the only variables that cross.
// - The message goes on stdin as one stream-json line, so it isn’t in the host process’s arguments.
// - The host’s agy settings are never written: in Run everything, Ask me and Accept edits agy asks about nothing, so
//   Postbox’s tools need no allow rule (seen on a host with no settings.json, agy 1.5.31); in Auto the hook answers
//   auto_approve for them (agy-auto.mjs), which needs agy 1.5.7 or newer (checkAgy).
// - Not here: a subagent’s steps and context, which agy logs on the host, the quota, and a window agy would have to be
//   asked for. A refused call isn’t followed up, since with the hook the agent goes on after one.
// server/adapters/antigravity-cli.mjs runs the turn; this module holds what only a host needs.

import { memoryFolderName } from '../../shared/memory-folders.mjs';
import { agySupportsHooks } from '../remote/host/agy-hook-check.mjs';
import { compareVersions } from '../remote/host/programs.mjs';
import { remoteSpawn } from '../remote/process.mjs';
import { checkRemoteContext } from './adapter.mjs';
import { agyHookWanted } from './agy-args.mjs';
import { agyHookVars } from './agy-hook-env.mjs';
import { agyPlugin, agySkillFiles } from './agy-plugin.mjs';
import { AGY_SERVER } from './agy-settings.mjs';
import { FRESH_START_TEXT, formatMessage, turnGuide } from './guide.mjs';
import { recordOnceWritten } from './prompt-sent.mjs';
import { attachmentPaths, hostShim, startAttachments } from './remote-turn.mjs';

/** @typedef {import('./adapter.mjs').RemoteContext} RemoteContext */

/**
 * How this backend runs on a remote host (AGY_CAPABILITIES.remote): its message in a file, the hook’s own variables, and
 * a tool call still in progress as its sign of work, since agy prints nothing while a command runs. No sign-in error is
 * recorded yet.
 */
export const AGY_REMOTE = Object.freeze({
  stdin: 'file',
  env: Object.freeze(['POSTBOX_AGY_TURN', 'POSTBOX_AGY_MODE', 'POSTBOX_AGY_FOLDERS', 'POSTBOX_AGY_READS', 'POSTBOX_AGY_TOOLS', 'POSTBOX_AGY_PUBLISH']),
  server: 'plugin',
  work: 'open-tool-call',
  signInError: null,
});

/** How long agy waits on one call to the shim, in seconds: past the 10 minutes the shim itself waits on Postbox (shim-state.mjs). */
const SHIM_CALL_S = 11 * 60;

/** A host turn’s message, as agy reads it on stdin with --input-format stream-json. @param {string} prompt */
export const stdinLine = (prompt) => `${JSON.stringify({ event: 'user', message: { content: prompt } })}\n`;

/** agy whose changelog names a hook’s auto_approve, which Auto on a host needs for Postbox’s own tools (agy-auto.mjs). */
export const AGY_HOST_AUTO = '1.5.7';

/**
 * Refuses a host whose agy can’t run Postbox’s hook, or in Auto, can’t let Postbox’s own tools through with auto_approve;
 * one the daemon didn’t find is the daemon’s to say. @param {any} welcome @param {any} persona
 */
function checkAgy(welcome, persona) {
  const found = welcome?.harnesses?.find((/** @type {any} */ h) => h?.name === 'antigravity-cli');
  if (!found?.path) return;
  const version = found.version ?? 'a version Postbox couldn’t read';
  if (!agySupportsHooks(found.version))
    throw new Error(`The Antigravity CLI on this host is ${version}, and Postbox’s permission hook needs 1.4.7 or newer. Run agy update there.`);
  if (persona?.permissionMode === 'auto' && compareVersions(String(found.version), AGY_HOST_AUTO) < 0)
    throw new Error(
      `The Antigravity CLI on this host is ${version}, and Auto there needs ${AGY_HOST_AUTO} or newer to let Postbox’s own tools through. Run agy update there, or pick Run everything.`,
    );
}

/** What an agent on a host is told about where it works (#2315), as besideNote says it here. @param {string} folder */
const placeNote = (folder) =>
  `## Where you work\n\nYou’re on a remote host. Your current folder is one Postbox made for this conversation alone. Work in ${folder}, by its full path: run commands there, and save files there. Other agents may work there at the same time.`;

/**
 * A turn on a host. agyRules comes from antigravity-cli.mjs, which imports this.
 * @param {any} adapter  the AntigravityCliAdapter @param {any} session @param {any} message @param {any} ctx
 * @param {(turn: { persona: any, guide: string, schemas: string, hooked: boolean, place: string }) => string} agyRules
 */
export async function deliverOnHost(adapter, session, message, ctx, agyRules) {
  const { persona, remote } = ctx;
  const attach = remote.attach?.turn ?? null;
  checkRemoteContext(remote, { attach: Boolean(attach) });
  const welcome = remote.welcome ?? remote.link?.welcome;
  if (!attach) checkAgy(welcome, persona);
  const name = `agy.${memoryFolderName(persona.id)}.${memoryFolderName(session?.id ?? 'session')}`;
  const home = welcome.home === '/' ? '' : welcome.home;
  const cwd = `${home}/postbox-work/${name}`;
  const hook = agyHookWanted(persona);
  const { guide, message: turnMessage } = turnGuide(message, { ...ctx, persona, brief: session?.brief, toolRules: null, setup: false });
  const schemas = `${home}/.gemini/antigravity-cli/mcp/${AGY_SERVER}`;
  const rules = agyRules({ persona, guide, schemas, hooked: hook, place: placeNote(remote.folder) });
  const run = async (/** @type {string} */ turn, /** @type {string | null} */ sessionId, note = '') => {
    const pathOf = attachmentPaths(ctx, turn);
    const host = {
      spawn: await hostSpawn(ctx, { name, cwd, turn, hook, rules, attach: Boolean(attach) }),
      // Its message, once agy is there to read it; a turn read again after a restart has had it.
      send: (/** @type {any} */ child, /** @type {string} */ prompt) =>
        attach ? undefined : child.stdin.on('error', () => {}).end(stdinLine(prompt), recordOnceWritten(ctx, child, { guide: rules, text: prompt })),
    };
    const prompt = note + formatMessage(turnMessage, pathOf);
    return adapter.run({ ctx, cwd, addDirs: [remote.folder], prompt, sessionId, hookConfirmed: hook, host });
  };
  const first = await run(attach ?? /** @type {string} */ (remote.turn), ctx.state.agySessionId ?? null);
  // A conversation that host’s agy doesn’t have (the agent moved there, or its history was cleared) starts over, once.
  if (!first.missingSession || ctx.signal.aborted) return;
  ctx.saveState({ agySessionId: null });
  ctx.state.agySessionId = null;
  // Read again after a restart, the turn’s message isn’t here to send.
  if (attach) throw new Error('Antigravity no longer had this conversation on the host, so the turn didn’t run. Retry it to start over.');
  await run(await remote.nextTurn(), null, `[Postbox] ${FRESH_START_TEXT}\n\n`);
}

/**
 * The spawn that runs agy on the host as host turn `turn`, or reads it from the start, with `attach`.
 * @param {any} ctx @param {{ name: string, cwd: string, turn: string, hook: boolean, rules: string, attach: boolean }} o
 */
async function hostSpawn(ctx, { name, cwd, turn, hook, rules, attach }) {
  const { persona } = ctx;
  /** @type {RemoteContext} */
  const remote = ctx.remote;
  const welcome = remote.welcome ?? remote.link?.welcome;
  const pathOf = attachmentPaths(ctx, turn);
  const reads = (remote.attachments ?? []).map((a) => pathOf(a.of)).filter((p) => p !== null);
  const vars = { ...agyHookVars({ mcpUrl: '', persona, cwd, addDirs: [remote.folder], reads }), POSTBOX_AGY_TURN: turn };
  const server = { ...hostShim(remote, welcome, turn), timeoutSeconds: SHIM_CALL_S };
  const files = agyPlugin({ server, rules, skills: await agySkillFiles(persona) });
  return remoteSpawn({
    connection: remote.link,
    harness: 'antigravity-cli',
    folder: remote.folder,
    stdin: AGY_REMOTE.stdin,
    // Only the names capabilities.remote lists: the laptop’s environment never crosses.
    env: hook ? Object.fromEntries(Object.entries(vars).filter(([k]) => AGY_REMOTE.env.includes(k))) : {},
    agentPlugin: { name, files: Object.entries(files).map(([path, text]) => ({ path, text })), hook },
    attachments: startAttachments(remote),
    turn,
    resent: remote.resent === true,
    ...(attach ? { attach: { from: 0 } } : {}),
  });
}
