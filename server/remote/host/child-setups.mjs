// What a harness loads a setup from, which a child here of a parent on a host gets none of from its copy (#2592;
// designs/architecture/child-sessions.md, “On another computer”, the security rules). Moved out of child-bundle.mjs.

/**
 * Where a harness loads a setup from: settings, hooks, MCP servers or agents, at any depth. A child here of a parent on
 * a host gets none of them from its copy (the design’s sixth security rule): they aren’t checked out in its worktree, as
 * a folder, a file or a link, so they stay on its branch as they were.
 */
export const SETUPS = Object.freeze(['.claude', '.mcp.json', '.kiro', '.codex', '.agents', '.gemini']);
