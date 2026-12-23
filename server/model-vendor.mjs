// Whose models a harness runs and an id names, read by the advisor (server/child-advisor.mjs) and the stand-in
// (server/stand-in-ask.mjs). Moved from server/child-advisor.mjs.

/** Whose models each harness runs by default: the advisor is another vendor’s (the owner: “e.g. gpt for claude”). */
export const VENDOR = /** @type {Record<string, string>} */ ({
  'claude-code': 'Anthropic',
  'kiro-cli': 'Anthropic',
  codex: 'OpenAI',
  'antigravity-cli': 'Google',
});

/**
 * Whose model an id names, by the vendor’s own words for its models, or '' for one it can’t tell. A harness may list
 * another vendor’s models too, as Antigravity lists Claude’s, so its own vendor isn’t enough.
 * @param {string} id
 */
export const vendorOf = (id) => {
  const low = id.toLowerCase();
  if (['claude', 'fable', 'opus', 'sonnet', 'haiku'].some((w) => low.includes(w))) return 'Anthropic';
  if (['gpt', 'astra', 'luna', 'terra', 'codex'].some((w) => low.includes(w))) return 'OpenAI';
  return low.includes('gemini') ? 'Google' : '';
};
