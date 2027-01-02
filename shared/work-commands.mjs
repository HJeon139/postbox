// What a command line did, read from the command and its output, for the work ledger (#132, shared/work.mjs): its exit
// code, the links it printed, and what it did to version control and to services outside Postbox.

import { pushesIn } from './git-push.mjs';

// ── Commands ────────────────────────────────────────────────────────────────────────────

/** The exit code in a failed command’s result (“Exit code 2”), or null. */
export function exitCodeOf(text) {
  const m = /^(?:Error: )?Exit code (\d+)/m.exec(String(text ?? ''));
  return m ? Number(m[1]) : null;
}

/** Links in a command’s or a tool’s output, at most five, each once. */
export function urlsIn(text) {
  const found = String(text ?? '').match(/https?:\/\/[^\s"'<>`)\]]+/g) ?? [];
  return [...new Set(found.map((u) => u.replace(/[.,;:]+$/, '')))].slice(0, 5);
}

const ARG = String.raw`([^\s;&|'"]+|'[^']*'|"[^"]*")`;
const unquote = (s) => s.replace(/^(['"])([\s\S]*)\1$/, '$2');
// gh subcommands that write to the service: everything that creates, changes, comments or closes.
const GH_WRITES =
  /\bgh\s+(pr|issue|release|repo|gist|label|secret|variable|workflow|run)\s+(create|edit|comment|close|reopen|merge|review|ready|delete|develop|lock|unlock|pin|unpin|transfer|fork|rename|archive|upload|set|enable|disable|cancel|rerun)\b/g;

/**
 * What a command line did to version control and to services outside Postbox, read from the command and its
 * output. A commit and a push the tool result already reported (gitOperation) don’t need this; a branch, a gh
 * write and an API call with a write method do.
 * A command that pushes has one push for each `To <remote>` report git printed that landed a ref; with none landed,
 * the one push, as git said nothing of what it sent (#978).
 * @returns {{ branches: string[], commit: { sha: string, branch: string, message: string } | null, pushes: import('./git-push.mjs').Push[],
 *             external: { kind: 'gh' | 'api', what: string, urls: string[] }[] }}
 */
export function commandFacts(command, output = '') {
  const cmd = String(command ?? '');
  const out = String(output ?? '');
  const branches = new Set();
  // lint-allow regex: ARG is a constant pattern.
  for (const m of cmd.matchAll(new RegExp(String.raw`\bgit\s+(?:-C\s+\S+\s+)?(?:checkout|switch)\s+(?:-b|-B|-c|-C|--create|--force-create)\s+${ARG}`, 'g')))
    branches.add(unquote(m[1]));
  // lint-allow regex: ARG is a constant pattern.
  for (const m of cmd.matchAll(new RegExp(String.raw`\bgit\s+(?:-C\s+\S+\s+)?worktree\s+add\s+(?:\S+\s+)*?-[bB]\s+${ARG}`, 'g'))) branches.add(unquote(m[1]));
  // lint-allow regex: ARG is a constant pattern.
  for (const m of cmd.matchAll(new RegExp(String.raw`\bgit\s+(?:-C\s+\S+\s+)?branch\s+(?!-)${ARG}`, 'g'))) branches.add(unquote(m[1]));
  const c = /^\[([^\s\]]+)(?: \([^)]*\))? ([0-9a-f]{7,64})\] (.*)$/m.exec(out);
  const commit = /\bgit\b[^;&|]*\bcommit\b/.test(cmd) && c ? { branch: c[1], sha: c[2], message: c[3] } : null;
  const pushes = /\bgit\s+(?:-C\s+\S+\s+)?push\b/.test(cmd) ? pushesIn(out) : [];
  const external = [];
  for (const m of cmd.matchAll(GH_WRITES)) external.push({ kind: /** @type {'gh'} */ ('gh'), what: `gh ${m[1]} ${m[2]}`, urls: urlsIn(out) });
  const api = /\bgh\s+api\b[^;&|]*?(?:-X|--method)\s+(POST|PATCH|PUT|DELETE)\b/i.exec(cmd);
  if (api) external.push({ kind: /** @type {'api'} */ ('api'), what: `gh api ${api[1].toUpperCase()}`, urls: urlsIn(out) });
  return { branches: [...branches], commit, pushes, external };
}

// MCP tool names whose verb writes to the service (create_pull_request, add_issue_comment, send_message…).
const WRITE_VERB =
  /^(?:create|update|add|edit|delete|remove|merge|push|post|send|comment|close|reopen|submit|write|upload|publish|request|assign|set|fork|resolve|archive|move|rename|share|trash|reply|enable|disable|run|trigger|cancel|approve|dismiss)(?:_|$)/;

/**
 * Whether a tool writes to a service outside Postbox: an MCP tool (not Postbox’s own) whose name starts with a
 * write verb. Returns { server, tool } or null.
 */
export function externalTool(name) {
  const m = /^mcp__(.+?)__(.+)$/.exec(String(name ?? ''));
  if (!m || m[1] === 'postbox') return null;
  return WRITE_VERB.test(m[2]) ? { server: m[1], tool: m[2] } : null;
}
