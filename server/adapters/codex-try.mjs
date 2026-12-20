// Trying a model on Codex (#1977, try-run.mjs): its app-server for one turn of a thread Codex doesn’t keep (`ephemeral`),
// in its read-only sandbox, never asking. Each request waits for the answer to the one before it.

import { cleanSaid } from '../../shared/text-parts.mjs';
import { SYSTEM } from '../claude-once.mjs';
import { compareVersions } from '../remote/host/programs.mjs';
import { codexModelOf } from './codex.mjs';
import { codexEffortOf, codexError, createCodexMapper, errorText } from './codex-mapper.mjs';
import { CODEX_MEMORY_OFF } from './codex-memory.mjs';
import { codexWebSearchArgs } from './codex-network.mjs';
import { SAID_MAX } from './codex-thread.mjs';
import { exitHow } from './exit-how.mjs';
import { runTry, tryOf } from './try-run.mjs';

/**
 * What an advisor’s run turns off (child-advisor.mjs): its prompt is an agent’s, which may carry text injected from a page
 * or a file, and Codex’s read-only sandbox still lets its shell read the whole disk, so it gets no shell, browser, apps or
 * pictures to read with. Nor can it start another Codex agent, which would have tools of its own, or set itself a goal:
 * `multi_agent` and `goals` are off too (#2505). `-c`, not `--disable`: Codex refuses a feature it doesn’t know by that
 * flag, and a later Codex may drop one of these names; an override it doesn’t know is ignored, and a feature it dropped
 * exposes no tool.
 */
export const ADVISOR_OFF = [
  'shell_tool',
  'unified_exec',
  'browser_use',
  'browser_use_external',
  'apps',
  'plugins',
  'view_image',
  'multi_agent',
  'goals',
].flatMap((f) => ['-c', `features.${f}=false`]);

/**
 * How an ask’s thread starts apart from the person’s own Codex setup (#2506): with no MCP server of their config.toml or a
 * project’s, no plugin, app or built-in tool, and no instructions but these, so nothing an agent’s prompt might reach.
 * Codex’s `isolatedDynamicTools` does that without Postbox reading their config, whose answer (`config/read`) carries
 * their servers’ secret env values and headers, which a host writes to its out.jsonl. It’s experimental in Codex (it needs
 * `experimentalApi` at initialize), and takes no environment: the turn names no `cwd`, which asks for one back.
 */
const ISOLATED = {
  environments: [],
  isolatedDynamicTools: true,
  baseInstructions: 'You are asked for advice. You have no tools: answer from what the message gives you.',
};

/** Who Postbox says it is at initialize: Codex appends it to its userAgent as “ (postbox; 0.2.0)”. */
const CLIENT_INFO = { name: 'postbox', title: 'Postbox', version: '0.2.0' };

/** What an ask’s initialize asks for, so Codex takes ISOLATED. */
const EXPERIMENTAL = { capabilities: { experimentalApi: true } };

/**
 * The first Codex known to take ISOLATED: 0.179.0, recorded in fixtures/codex-app-server/ask-isolated.jsonl. A Codex that
 * doesn’t know `isolatedDynamicTools` ignores it, and its thread/start starts every MCP server of the person’s config
 * before Postbox reads the answer; on a host, their startup output is already in the turn’s out.jsonl by then. Codex’s
 * initialize answers no capability that names it, only its version, in `userAgent` (“postbox/0.179.0 (Mac OS …)”).
 */
export const ISOLATES_FROM = '0.179.0';

/**
 * Why the Codex that answered an ask’s initialize can’t be trusted to isolate its thread, or null when it can, read before
 * thread/start so an older Codex never starts the person’s servers (#2506).
 * @param {any} result
 */
export function cannotIsolate(result) {
  const version = codexVersion(result?.userAgent);
  if (version && isolates(version)) return null;
  const which = version ? `Codex ${version}` : 'This Codex, whose version it didn’t say,';
  return `${which} can’t start the ask’s thread apart from your Codex MCP servers, so it wasn’t asked. Update the Codex CLI to ${ISOLATES_FROM} or later, then ask again.`;
}

/**
 * The Codex version in an initialize answer’s userAgent, or null when it can’t be read for sure. Codex writes it as
 * “<originator>/<version> (<os> <os version>; <arch>) <terminal>” (codex-rs default_client.rs), then Postbox’s own
 * client, “ (postbox; 0.2.0)”, which goes first: after a terminal with a version (“iTerm.app/3.5.10”) it reads as a
 * second OS field. The originator can be set from the environment and hold a slash, so the version is the one just
 * before the OS field. A userAgent with none, or with more than one such field, is refused rather than guessed at (#2506).
 * @param {unknown} userAgent
 */
export function codexVersion(userAgent) {
  const mine = ` (${CLIENT_INFO.name}; ${CLIENT_INFO.version})`;
  const ua = String(userAgent ?? '');
  const found = [...(ua.endsWith(mine) ? ua.slice(0, -mine.length) : ua).matchAll(/\/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?) \([^();]*;[^();]*\)/g)];
  return found.length === 1 ? found[0][1] : null;
}

/**
 * Whether a Codex version takes ISOLATED: ISOLATES_FROM or later, where a prerelease of ISOLATES_FROM or of an earlier
 * version doesn’t (0.179.0-alpha.1’s thread/start has no isolatedDynamicTools). @param {string} version
 */
function isolates(version) {
  const [base, pre] = version.split(/-(.*)/s);
  const order = compareVersions(base, ISOLATES_FROM);
  return pre ? order > 0 : order >= 0;
}

/**
 * Why Codex’s answer to an ask’s thread/start doesn’t show the thread is isolated, or null when it does: a Codex that
 * doesn’t know the request would start the thread with every server on, so the ask stops before its turn.
 * @param {any} result
 */
export function notIsolated(result) {
  const ok = result?.isolatedDynamicTools === true && Array.isArray(result?.thread?.environments) && result.thread.environments.length === 0;
  if (ok && typeof result.thread.id === 'string') return null;
  return 'Codex didn’t start the ask’s thread apart from your Codex MCP servers and tools, so it wasn’t asked. Update the Codex CLI, then ask again.';
}

/** @param {{ bin: string, spawn: any, kill: any, list: any }} adapter @param {string} model @param {import('./try-run.mjs').TryOn} on */
export function tryCodex({ bin, spawn, kill, list }, model, on) {
  const { persona, ctx, prompt } = tryOf(model, on);
  const mapper = createCodexMapper(ctx);
  const named = codexModelOf(persona);
  const withModel = named ? { model: named } : {};
  const cwd = on.cwd;
  const said = (/** @type {unknown} */ text) => cleanSaid(String(text), SAID_MAX);
  /** @type {string | null} what Codex last said went wrong, which the turn’s own end may leave out */
  let reported = null;
  const next = /** @type {Record<number, (result: any, send: (m: any) => void) => { error: Error } | void>} */ ({
    1: (result, send) => {
      const old = on.ask ? cannotIsolate(result) : null;
      if (old) return { error: new Error(old) };
      send({ method: 'initialized', params: {} });
      const thread = { cwd, ...withModel, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never', developerInstructions: SYSTEM };
      send({ id: 2, method: 'thread/start', params: on.ask ? { ...thread, ...ISOLATED } : thread });
    },
    2: (result, send) => {
      const refused = on.ask ? notIsolated(result) : null;
      if (refused) return { error: new Error(refused) };
      const input = [{ type: 'text', text: prompt }];
      send({
        id: 3,
        method: 'turn/start',
        params: { threadId: result?.thread?.id, input, ...withModel, effort: codexEffortOf(persona), ...(on.ask ? {} : { cwd }) },
      });
    },
  });
  const args = ['app-server', '--listen', 'stdio://', ...CODEX_MEMORY_OFF, ...codexWebSearchArgs(persona), ...(on.ask ? ADVISOR_OFF : [])];
  return runTry({ name: 'Codex', spawnImpl: on.spawnOnHost?.() ?? spawn, bin, args, kill, list }, on, ctx, {
    begin: (send) => send({ id: 1, method: 'initialize', params: { clientInfo: CLIENT_INFO, ...(on.ask ? EXPERIMENTAL : {}) } }),
    read(msg, send) {
      if (msg.id != null && msg.method) return send({ id: msg.id, error: { code: -32601, message: 'Postbox answers nothing while it tries a model.' } });
      if (msg.id != null) {
        if (msg.error) return { error: new Error(said(errorText(msg))) };
        return next[msg.id]?.(msg.result, send);
      }
      const result = mapper.push(msg);
      if (result?.error) reported = result.error;
      if (!result?.completed) return;
      if (result.status === 'completed') return { error: null };
      const why = reported ?? result.reason;
      return { error: codexError(`Codex turn ${result.status ?? 'did not complete'}${why ? `: ${said(why)}` : '.'}`, result) };
    },
    end: (code, stderr, signal) =>
      new Error(`Codex app-server ${exitHow(code, signal)} before the turn completed${stderr.trim() ? `: ${said(stderr.trim())}` : '.'}`),
  }).then(() => ctx.said);
}
