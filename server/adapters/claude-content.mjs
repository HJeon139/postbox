// Claude Code records message content as blocks normally, and as one string after compaction (#503).

/** Returns message content in one shape: blocks unchanged, a string as one text block, anything else as none. */
export function contentBlocks(content) {
  if (Array.isArray(content)) return content;
  return typeof content === 'string' ? [{ type: 'text', text: content }] : [];
}

/** Whether a block is a tool call, of Claude Code’s own or a server’s. */
export const isToolBlock = (/** @type {any} */ b) => b?.type === 'tool_use' || b?.type === 'server_tool_use' || b?.type === 'mcp_tool_use';
