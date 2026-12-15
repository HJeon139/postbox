// The id of an Antigravity step, which the stream’s reader (server/adapters/agy-tools.mjs) and the hook (agy-hook.mjs) both
// name a call by, so a prompt is held to its call (#907).

/**
 * A tool step’s id in Postbox: its conversation and its index there, which grows across the conversation’s turns.
 * The UAT’s checks match refused steps by it (tools/uat/checks.mjs), so two agents’ steps never share one.
 */
export const stepId = (s) => `agy-${String(s?.conversation_id ?? '').slice(0, 8)}-${s?.step_index}`;
