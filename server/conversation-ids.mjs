// Whether a backend’s saved state starts its conversation over, as the store’s gate reads it when an adapter saves
// (store-outage.mjs, saveBackendState).

/** Where each backend keeps the id of its own conversation, in what its adapter saves (ctx.saveState). */
const CONVERSATION_IDS = ['claudeSessionId', 'codexThreadId', 'kiroSessionId', 'agySessionId'];

/**
 * Whether a save starts the backend’s conversation over: an id it had cleared or replaced, as a resume that failed, a
 * session too large to go on, or a fork point gone does (claude-code.mjs, kiro-cli.mjs, antigravity-cli.mjs). The first
 * id a conversation gets doesn’t: what the turn carried went into that conversation. A switch to another backend or
 * host is scopeOf’s (review-picture-had.mjs).
 * @param {Record<string, any>} before  what the adapter had saved @param {Record<string, any>} patch
 */
export const startsOver = (before, patch) => CONVERSATION_IDS.some((k) => Object.hasOwn(patch, k) && before[k] && patch[k] !== before[k]);
