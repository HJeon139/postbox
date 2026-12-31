// How a Codex turn starts in its app-server: its thread opened, its sandbox and approvals, its model, and turn/start
// (codex.mjs runs the turn).

import { codexStartMessage } from './codex-browser-guide.mjs';
import { codexInput } from './codex-input.mjs';
import { codexEffortOf } from './codex-mapper.mjs';
import { codexMcpApprovalConfig } from './codex-mcp-policy.mjs';
import { CODEX_TOOL_RULES, networkOn } from './codex-network.mjs';
import { attachmentPaths } from './codex-remote.mjs';
import { codexOpenConfig, codexRefusal, codexSaid, openCodexThread } from './codex-thread.mjs';
import { excludeOutput } from './git-exclude.mjs';
import { formatMessage, turnGuide } from './guide.mjs';
import { COMPACT } from './no-compaction.mjs';
import { AUTO_MODEL } from './setup.mjs';

/**
 * The sandbox and approvals for a turn. In Auto, Codex’s own reviewer (approvalsReviewer auto_review) approves or
 * denies what the sandbox stops, as Claude Code’s classifier does, instead of asking the person; Codex keeps a reviewer
 * for later turns, so every other mode names the person. In Auto, a persona that may fetch the web has network access
 * in its sandbox, so a networked command isn’t stopped there (#324, the person’s decision of 25 October 2026).
 */
export function codexPermissions(persona, cwd) {
  const mode = persona?.permissionMode ?? 'auto';
  return {
    sandboxPolicy: sandboxOf(persona, mode, cwd),
    approvalPolicy: mode === 'bypass' ? 'never' : 'on-request',
    approvalsReviewer: mode === 'auto' ? 'auto_review' : 'user',
  };
}

/** A mode’s sandbox. @param {any} persona @param {string} mode @param {string} [cwd] */
function sandboxOf(persona, mode, cwd) {
  if (mode === 'bypass') return { type: 'dangerFullAccess' };
  if (mode === 'ask') return { type: 'readOnly' };
  return { type: 'workspaceWrite', ...(cwd ? { writableRoots: [cwd] } : {}), networkAccess: networkOn(persona) };
}

/**
 * The model to name in thread/start and turn/start, or null to name none, so Codex uses its own default: null for no
 * model, the mock, AUTO_MODEL and any Claude model. Codex runs none of Claude’s, and named, one fails the turn: Claude’s
 * default, say, on a persona made while Postbox had no Codex list, or one moved here from Claude Code.
 */
export const codexModelOf = (persona) => {
  const model = persona?.model ? String(persona.model) : '';
  return !model || model === 'mock' || model === AUTO_MODEL || model.startsWith('claude-') ? null : model;
};

/** The Codex thread a turn continues: a fork’s source, else the session’s own, or none. @param {any} state */
export const threadOf = (state) => (state.fork ?? state.forkFrom)?.threadId ?? state.codexThreadId;

/**
 * Whether a turn’s message is the /compact command, run as Codex’s compaction (#425). Codex’s takes no instructions,
 * so any after it are left out rather than sent to the model as a prompt. @param {any} message
 */
export const compacts = (message) => Boolean(message?.slash) && COMPACT.test(String(message.text ?? ''));

/**
 * Opens the turn’s Codex thread (a fork at the saved point, a resume, or a new one), saves it, and starts the turn.
 * Returns turn/start’s answer, and the model it runs: the one it named, else the one Codex opened the thread with.
 * @param {any} ctx @param {(method: string, params?: any) => Promise<any>} request @param {(payload: any) => void} send
 * @param {string} cwd @param {any} session @param {any} message @param {{ platform: NodeJS.Platform, takeBackMs: number, wakes?: boolean }} how
 *   takeBackMs: how long a resume another process holds waits for the holder’s stop (codex-writer.mjs)
 */
export async function startTurn(ctx, request, send, cwd, session, message, how) {
  try {
    return await openAndStart(ctx, request, send, cwd, session, message, how);
  } catch (e) {
    throw codexSaid(e); // a request Codex refused, as the person reads it
  }
}

/** The turn’s requests, from initialize to turn/start or thread/compact/start. Same params as startTurn. */
async function openAndStart(ctx, request, send, cwd, session, message, { platform, takeBackMs, wakes = false }) {
  await request('initialize', { clientInfo: { name: 'postbox', title: 'Postbox', version: '0.2.0' } });
  send({ method: 'initialized', params: {} });
  const mcpConfig = await codexMcpApprovalConfig(request, ctx.persona?.permissionMode);
  if (wakes) await excludeOutput(cwd).catch(() => false); // where its guide sends a long command’s output
  const turned = codexTurned(ctx, session, message, wakes);
  const openConfig = codexOpenConfig(turned.guide, mcpConfig);
  const model = codexModelOf(ctx.persona);
  const fork = ctx.state.fork ?? ctx.state.forkFrom;
  const sourceThreadId = threadOf(ctx.state);
  const compact = compacts(message);
  if (compact && !sourceThreadId) throw new Error('There’s nothing to compact yet: this agent has no Codex conversation.');
  const { opened, fresh } = await openCodexThread(ctx, request, { sourceThreadId, fork, cwd, model, openConfig, compact, takeBackMs }).catch((e) => {
    throw codexRefusal(ctx, e);
  });
  const id = opened?.thread?.id ?? (fresh ? null : sourceThreadId);
  if (!id) throw new Error('Codex app-server did not return a thread id.');
  ctx.state.codexThreadId = id;
  ctx.saveState({ codexThreadId: id, fork: null, forkFrom: null, ...(compact ? { codexBrowserGuide: null } : {}) });
  // /compact is Codex’s own compaction of the thread, not a prompt (#425): it runs as a turn of its own.
  if (compact) return { started: await request('thread/compact/start', { threadId: id }), model: model ?? opened?.model ?? null };
  const { started, model: named } = await startInThread(ctx, request, { id, fresh, cwd, platform, turned });
  // A persona on Codex’s default names none: the model Codex opened the thread with is the one that runs (#1315).
  return { started, model: named ?? opened?.model ?? null };
}

/**
 * A turn’s guide and message. wakes: the end of a command it leaves running wakes its agent (codex-live.mjs).
 * @param {any} ctx @param {any} session @param {any} message @param {boolean} wakes
 */
export function codexTurned(ctx, session, message, wakes) {
  const jobsWake = wakes ? 'terminal' : false;
  const turned = turnGuide(message, { ...ctx, session, brief: session?.brief, toolRules: CODEX_TOOL_RULES, jobsWake });
  return turned;
}

/**
 * Starts a turn on a thread the app-server has open. Returns turn/start’s answer, and the model it named, or null.
 * @param {any} ctx @param {(method: string, params?: any) => Promise<any>} request
 * @param {{ id: string, fresh: boolean, cwd: string, platform: NodeJS.Platform, turned: { guide: string, message: any } }} o
 */
export async function startInThread(ctx, request, { id, fresh, cwd, platform, turned: { guide, message } }) {
  const permissions = codexPermissions(ctx.persona, cwd);
  const model = codexModelOf(ctx.persona);
  const { message: input, rememberGuide } = codexStartMessage(ctx, message, { id, fresh, platform, permissions });
  const pathOf = attachmentPaths(ctx, ctx.remote?.turn);
  const inputText = formatMessage(input, pathOf);
  const started = await request('turn/start', {
    threadId: id,
    input: codexInput(inputText, input, pathOf),
    ...(model ? { model } : {}),
    effort: codexEffortOf(ctx.persona),
    cwd,
    ...permissions,
  });
  rememberGuide();
  ctx.prompt?.({ guide, text: inputText }); // turn/start accepted it (server/turn-prompt.mjs, #1528)
  return { started, model };
}

export function startUntilEnd(remote, ended, starting) {
  return remote ? Promise.race([starting, ended.then(() => null)]) : starting;
}

export function reportStarted(ctx, started, model) {
  ctx.reported?.({
    ...(started?.turn?.model || model ? { model: started?.turn?.model ?? model } : {}),
    effort: started?.turn?.effort ?? codexEffortOf(ctx.persona),
  });
}
