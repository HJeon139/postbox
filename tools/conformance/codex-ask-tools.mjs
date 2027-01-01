// Codex, an advisor’s ask (#2505): which tools does Codex offer the model when the advisor asks it? The ask turns
// Codex’s shell, browser, apps, pictures, agents and goals off with `-c features.<name>=false` (ADVISOR_OFF,
// codex-try.mjs), but on Codex 0.179 `codex features list` still showed `unified_exec` on under that switch, so the
// arguments alone prove nothing. This runs the ask itself, through the adapter’s own tryCodex, against a fake Responses
// endpoint on 127.0.0.1, and reads the `tools` of each request Codex sends it: what the model could call.

import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tryCodex } from '../../server/adapters/codex-try.mjs';
import { listProcesses } from '../../server/adapters/process-group.mjs';
import { codexConfigToml, FAKE_MODEL } from './codex-config.mjs';
import { authResult } from './codex-turns.mjs';
import { startFake } from './fake-responses.mjs';
import { withProbeHome } from './probe-home.mjs';
import { sandboxEnv } from './sandbox-env.mjs';

/** How long the ask may take against the fake, which answers at once. */
const ASK_MS = 60_000;

/**
 * A tool’s name as a Responses request carries it: a function’s or a custom tool’s name, else a built-in tool’s type,
 * such as `local_shell` or `web_search`. @param {any} tool
 */
export const toolName = (tool) => String(tool?.name ?? tool?.function?.name ?? tool?.type ?? 'a tool with no name');

/**
 * Every tool the model could call through one entry of a request’s `tools`, by name. A Responses namespace (`type:
 * 'namespace'`, as Codex’s `ResponsesApiNamespace` sends it) holds its member tools in its own `tools`, so each member
 * is named under it, as `functions.exec_command`: its outer name alone would hide a shell inside. @param {any} tool
 * @returns {string[]}
 */
export function toolNames(tool) {
  if (tool?.type !== 'namespace' || !Array.isArray(tool.tools) || !tool.tools.length) return [toolName(tool)];
  return tool.tools.flatMap((/** @type {any} */ member) => toolNames(member).map((n) => `${toolName(tool)}.${n}`));
}

/**
 * A tool that runs a command or reads the disk, by the words Codex’s own tools are named with: `shell`,
 * `shell_command`, `local_shell`, `exec_command` and `write_stdin` (unified exec), `read_file`, `list_dir`,
 * `grep_files`, `view_image`, `js_repl`, the browser’s. Broad on purpose: a new name that reads like one fails the check
 * and is read by a person, rather than passing unseen. `web_search`, `update_plan` and `apply_patch` (which writes,
 * in a read-only sandbox) don’t match.
 */
export const READS_OR_RUNS = /shell|exec|stdin|command|terminal|file|read|dir|grep|glob|image|repl|browser|computer/i;

/**
 * A tool that starts or steers another agent, or sets the agent a goal: Codex’s `multi_agent` namespace (`spawn_agent`,
 * `send_input`, `wait_agent`, `close_agent`, `resume_agent`, `list_agent_models`) and its `goals` one (`create_goal`,
 * `get_goal`, `update_goal`), each named under its namespace. An advisor that could start a Codex agent with tools of
 * its own isn’t tool-less (#2505). Broad on purpose, as READS_OR_RUNS is.
 */
export const STARTS_AGENTS = /spawn|agent|goal/i;

/**
 * A check’s result from the requests the fake saw: it passes when Codex sent the model at least one request, and none
 * of them offered a tool `pattern` matches. `why`: how the ask itself ended, when it failed.
 * @param {string} name @param {RegExp} pattern @param {{ path: string, body: any }[]} seen @param {string} why
 */
function offeredResult(name, pattern, seen, why) {
  const posts = seen.filter((r) => r.path.endsWith('/responses'));
  if (!posts.length) return { name, ok: false, detail: `Codex sent the model no request${why ? `: ${why}` : ''}` };
  const lists = posts.map((r) => (Array.isArray(r.body?.tools) ? r.body.tools.flatMap(toolNames) : null));
  if (lists.some((l) => !l)) return { name, ok: false, detail: `${lists.filter((l) => !l).length} of ${posts.length} request(s) had no tools list` };
  const offered = [...new Set(lists.flat())];
  const bad = offered.filter((t) => pattern.test(t));
  const all = offered.length ? offered.join(', ') : 'none';
  return {
    name,
    ok: !bad.length,
    detail: bad.length ? `it offers ${bad.join(', ')} (all: ${all})` : `${posts.length} request(s), tools: ${all}`,
  };
}

/**
 * Whether no request of the ask offered a tool that runs a command or reads the disk.
 * @param {{ path: string, body: any }[]} seen @param {string} [why]
 */
export const askToolsResult = (seen, why = '') => offeredResult('an advisor’s ask offers no shell, exec or file-reading tool', READS_OR_RUNS, seen, why);

/**
 * Whether no request of the ask offered a tool that starts another agent or sets a goal.
 * @param {{ path: string, body: any }[]} seen @param {string} [why]
 */
export const askAgentToolsResult = (seen, why = '') => offeredResult('an advisor’s ask offers no agent-spawning or goal tool', STARTS_AGENTS, seen, why);

/**
 * Runs one advisor’s ask on Codex as Postbox runs it, with tryCodex’s own arguments, in a temp HOME and CODEX_HOME
 * whose provider is the fake. Only the environment is the probe’s. @param {{ bin: string }} opts
 */
export function codexAskToolsCheck({ bin }) {
  return withProbeHome(async ({ home, codexHome }) => {
    const fake = await startFake();
    try {
      await writeFile(join(codexHome, 'config.toml'), codexConfigToml(fake.baseUrl));
      const env = sandboxEnv({ home, codexHome, placeholder: true });
      const spawnHere = (/** @type {string} */ cmd, /** @type {string[]} */ args, /** @type {any} */ opts) => spawn(cmd, args, { ...opts, env });
      const on = { cwd: home, signal: AbortSignal.timeout(ASK_MS), ask: { prompt: 'Reply with ok.', effort: 'high' } };
      let why = '';
      await tryCodex({ bin, spawn: spawnHere, kill: process.kill, list: listProcesses }, FAKE_MODEL, on).catch((e) => {
        why = e.message;
      });
      return [askToolsResult(fake.seen, why), authResult(fake.seen), askAgentToolsResult(fake.seen, why)];
    } finally {
      await fake.close();
    }
  });
}
