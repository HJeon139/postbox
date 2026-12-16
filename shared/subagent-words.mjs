// How a card says whose call it is, when it’s a subagent’s.

/** What a subagent whose name isn’t known is called. */
export const UNNAMED = 'a subagent';

/** “coder’s subagent (Explore)”, or “coder’s subagent” for one whose name isn’t known. @param {string} handle @param {string} who */
export const subagentOf = (handle, who) => `${handle}’s subagent${who === UNNAMED ? '' : ` (${who})`}`;
