// Postbox’s own MCP server, as every backend names it and how long a call to it may wait on the person. Shared, since
// Antigravity’s hook (server/remote/host/agy-hook.mjs) reads them on a host too.

/** Postbox’s own MCP server’s name. It always loads, and a persona can’t turn it off. */
export const POSTBOX_SERVER = 'postbox';
/**
 * How long Claude Code waits on one call to Postbox’s server, in ms: 25 hours, a day’s wait plus a margin (#217), since
 * permission_prompt answers only when the person answers the card. With no `timeout`, Claude Code 2.1.308 cut the
 * call at 60 s (designs/architecture/remote-hosts.md, “Permission prompts while nobody is connected”).
 */
export const POSTBOX_TIMEOUT_MS = 25 * 60 * 60 * 1000;

const EXPIRY_MARGIN_MS = 60 * 1000;
/** How long a permission card waits: a margin less than the call (server/permission-cards.mjs says why). */
export const CARD_WAIT_MS = POSTBOX_TIMEOUT_MS - EXPIRY_MARGIN_MS;
