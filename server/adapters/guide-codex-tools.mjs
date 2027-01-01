// lint-allow-file quotes: this is read by models, and straight quotes mark literal values in it.
// How a Codex agent calls Postbox’s tools (guide.mjs). Codex lists no MCP server’s tools by name to a model it runs in
// its JavaScript tool (`exec`), and the rest of the guide names them bare, so an agent said it had no read_message.

import { POSTBOX_SERVER } from '../../shared/postbox-server.mjs';

/** A Postbox tool’s name in Codex’s JavaScript. @param {string} tool */
export const codexToolName = (tool) => `mcp__${POSTBOX_SERVER}__${tool}`;

export const CODEX_TOOLS = `## Postbox’s tools

You have every Postbox tool named here. If one isn’t in your tool list, call it in exec: text(await tools.${codexToolName('read_message')}({ id })). ALL_TOOLS describes each: read only the one you need, by its full name.`;
