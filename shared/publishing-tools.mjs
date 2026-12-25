// The tools that publish outside Postbox, for the backends’ deny rules (server/adapters/setup.mjs) and Antigravity’s hook
// (server/remote/host/agy-hook.mjs), which runs on a host too.

/**
 * Deny rules for tools that publish outside Postbox, passed as `--disallowedTools` / `disallowedTools`: built-in tools,
 * and connector tools matched by the verb in their name (designs/architecture/agent-setup.md, “Publishing tools”).
 * Postbox’s own tools (mcp__postbox__*) must never match a rule here, since deny beats allow; tests/claude-code.test.mjs
 * checks that against TOOL_DEFS, and checks that a local server’s create tools stay allowed.
 */
export const PUBLISHING_TOOLS = [
  // Built-in: publish a page on claude.ai, answer its comments, write its shared data; push a notification; write to a
  // claude.ai project or design (seen in an init event of Claude Code 2.1.339, 15 December 2026).
  'Artifact',
  'ArtifactComments',
  'ArtifactData',
  'PushNotification',
  'DesignSync',
  'SendToProject',
  'SendToProjectContext',
  // Any server: tools named for sending or posting, verb first (send_message, share_file, post).
  ...['send', 'post', 'reply', 'publish', 'share', 'comment'].flatMap((v) => [`mcp__*__${v}`, `mcp__*__${v}_*`]),
  // The same after a service prefix (slack_send_message), where the word doesn’t also name something to read.
  ...['send', 'publish'].map((v) => `mcp__*__*_${v}_*`),
  // claude.ai connectors only: making something there (create, create_file, slack_create_canvas, upload_file).
  ...['create', 'upload'].flatMap((v) => [`mcp__claude_ai_*__${v}`, `mcp__claude_ai_*__${v}_*`, `mcp__claude_ai_*__*_${v}_*`]),
  // Seen in the person’s connectors and not caught by a verb: edits to a claude.ai doc, and Drive copies and edits.
  'mcp__claude_ai_Claude_Docs__batch',
  'mcp__claude_ai_Claude_Docs__update',
  'mcp__claude_ai_Google_Drive__copy_file',
  'mcp__claude_ai_Google_Drive__update_file',
];

// The rules as Claude Code reads a tool-name glob: `*` stands for any text, and the rule matches the whole name.
// lint-allow regex: PUBLISHING_TOOLS is Postbox's own list, escaped here, with * as its one wildcard.
const RULES = PUBLISHING_TOOLS.map((r) => new RegExp(`^${r.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`));
/** Whether the deny list covers a tool name, such as one in an init event’s `tools` (the UAT checks this). */
export const isPublishingTool = (name) => RULES.some((r) => r.test(String(name)));
