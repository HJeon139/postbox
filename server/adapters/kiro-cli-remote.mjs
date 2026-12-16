// The Kiro CLI backend on a remote host (#120, ctx.remote; designs/architecture/remote-hosts.md “Remote hosts”): the turn runs through the
// host’s daemon (server/remote/process.mjs’s remoteSpawn), and the arguments are the same but for where things are:
// - The agent file goes in `start.agentFile` (its name and text), which the daemon writes into the agents folder of
//   the Kiro home the runner will use and removes when the turn ends: with your setup, the host’s own (its KIRO_HOME,
//   else ~/.kiro), which only the daemon knows; for an Isolated persona a Kiro home of Postbox’s own,
//   `~/.postbox-remote/kiro-home/<persona id>`, with KIRO_HOME set to it (the one variable that crosses). Postbox’s server
//   in it is the host’s stdio shim, run by the daemon’s node, never the laptop’s MCP URL.
// - The host turn is the runtime’s, ctx.remote.turn; the fresh start after a missing session is a second one, from
//   ctx.remote.nextTurn(). The shim’s path is under ctx.remote.version, the Postbox code installed there.
// - The working folder is ctx.remote.folder, and it’s the only folder the read and write rules name: the project’s
//   folder and the extra folders are laptop paths, which mean nothing on the host, so they don’t cross. Kiro matches
//   resolved paths, and a host path can’t be resolved from here, so it’s named as given.
// - The message goes on stdin with `--no-interactive`, so it doesn’t appear in the host process’s arguments and
//   isn’t bound by Linux’s per-argument limit.
// - The message’s attachments go with every start, the fresh one too, and the message names their copies in that host
//   turn’s folder (remote-turn.mjs’s attachmentPaths).
// - Stop goes through stopTurn’s remote branch: the daemon’s `stop`, never a local signal.
// server/adapters/kiro-cli.mjs runs the turn; this module holds what only a host needs.

import { memoryFolderName } from '../../shared/memory-folders.mjs';
import { REMOTE_DIR } from '../../shared/remote-protocol.mjs';
import { remoteSpawn } from '../remote/process.mjs';
import { hostShim, startAttachments } from './remote-turn.mjs';
import { setupOf } from './setup.mjs';

export { attachmentPaths } from './remote-turn.mjs';

/**
 * How this backend runs on a remote host (KIRO_CAPABILITIES.remote, #117): the message goes through a temporary stdin
 * file, only KIRO_HOME reaches the host (an Isolated persona’s own home), Postbox’s server is in the custom agent file, and its sign of work
 * is a tool call still in progress, since stdout is silent while a command runs. Its sign-in error isn’t recorded yet.
 */
export const KIRO_REMOTE = Object.freeze({ stdin: 'file', env: Object.freeze(['KIRO_HOME']), server: 'agent-file', work: 'open-tool-call', signInError: null });

/** What this backend can do, for the runtime and the UI (#117), on a remote host too (KIRO_REMOTE). The adapter adds the models it found. */
export const KIRO_CAPABILITIES = Object.freeze({
  resume: true,
  fork: false,
  permissions: 'none',
  tools: 'deny-list',
  promptTool: false,
  // Postbox’s skills only, as skill resources in the turn’s agent file (kiro-cli-agent.mjs): the sheet lists those (#207).
  skills: 'postbox',
  // The model it starts with before it has listed any: its own choice. Postbox’s default is Claude Code’s id for a model,
  // which Kiro refuses (#1614).
  preferModel: Object.freeze({ id: 'auto', prefix: 'auto' }),
  remote: KIRO_REMOTE,
});

/**
 * The variables that say which Kiro home a persona runs with on a remote host: none with your setup (the daemon finds
 * the host’s own, from its KIRO_HOME or ~/.kiro, and puts the agent file there), or KIRO_HOME set to one of Postbox’s
 * own per persona under ~/.postbox-remote when Isolated. By the persona’s id, as its memory folder is named
 * (shared/memory-folders.mjs), not its handle: Kiro keeps memory in its home, and a new persona given a deleted one’s
 * handle would read the old one’s (#1661, #479’s problem on a host).
 * @param {any} persona @param {string} home  welcome.home
 * @returns {Record<string, string>}
 */
export function kiroRemoteEnv(persona, home) {
  if (setupOf(persona).usesHostSetup) return {};
  return { KIRO_HOME: `${home === '/' ? '' : home}/${REMOTE_DIR}/kiro-home/${memoryFolderName(persona.id)}` };
}

/**
 * The Kiro home a persona’s turn runs with on a host, as far as this computer knows: Postbox’s own for it when
 * Isolated, else ~/.kiro. A host whose own KIRO_HOME names another folder runs with that one (daemon-start.mjs), which
 * this doesn’t see. Null when the host’s home isn’t known yet. @param {any} persona @param {string|undefined} home
 */
export function remoteKiroHome(persona, home) {
  if (!home) return null;
  return kiroRemoteEnv(persona, home).KIRO_HOME ?? `${home === '/' ? '' : home}/.kiro`;
}

/**
 * The spawn that runs one turn on the host, as host turn `turn` (or reads it from the start, with `attach`).
 * @param {any} ctx  the turn’s, with ctx.remote
 * @param {{ agent: string, cwd: string, turn?: string, attach: boolean,
 *           agentText: (shim: { command: string, args: string[] }) => string }} o  agentText: the agent file, with the shim as Postbox’s server
 */
export function kiroRemoteSpawn(ctx, { agent, cwd, turn, attach, agentText }) {
  const { link, welcome } = ctx.remote;
  const hostTurn = /** @type {string} */ (turn);
  const text = agentText(hostShim(ctx.remote, welcome, hostTurn));
  // Only the names capabilities.remote lists cross; bin, cwd and the laptop’s env don’t (remoteSpawn ignores them).
  const allowed = new Set(KIRO_REMOTE.env);
  const remoteEnv = Object.fromEntries(Object.entries(kiroRemoteEnv(ctx.persona, welcome.home)).filter(([k]) => allowed.has(k)));
  const spawnFn = remoteSpawn({
    connection: link,
    harness: 'kiro-cli',
    folder: cwd,
    stdin: 'file',
    env: remoteEnv,
    agentFile: { name: `${agent}.json`, text },
    attachments: startAttachments(ctx.remote),
    turn: hostTurn,
    resent: ctx.remote.resent === true,
    ...(attach ? { attach: { from: 0 } } : {}),
  });
  return spawnFn;
}
