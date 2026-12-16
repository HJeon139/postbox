// Postbox’s own MCP server, as every backend names it and how long a call to it may wait on the person. Shared, since
// Antigravity’s hook (server/remote/host/agy-hook.mjs) reads them on a host too.

/** Postbox’s own MCP server’s name. It always loads, and a persona can’t turn it off. */
export const POSTBOX_SERVER = 'postbox';
/**
 * How long Claude Code waits on one call to Postbox’s server, in ms: 25 hours, a day’s wait plus a margin (#217).
 * permission_prompt answers only when the person answers the card, often minutes later. With no `timeout`, Claude
 * Code gives an HTTP server’s request 60 s to its first byte, so a card left for a minute failed the call with “The
 * operation timed out” (claude 2.1.308, cut at 60.0 s twice); with `timeout: 900000` it was still waiting at 8 min
 * 44 s. The per-server timeout raises that timer to itself, and sets a floor under the 5-minute idle window for calls
 * that send nothing (code.claude.com/docs/en/mcp, “Time limits on MCP tool calls”). Every other Postbox tool returns
 * at once, so for them it changes nothing in practice.
 */
export const POSTBOX_TIMEOUT_MS = 25 * 60 * 60 * 1000;

const EXPIRY_MARGIN_MS = 60 * 1000;
/** How long a permission card waits: a margin less than the call (server/permission-cards.mjs says why). */
export const CARD_WAIT_MS = POSTBOX_TIMEOUT_MS - EXPIRY_MARGIN_MS;
