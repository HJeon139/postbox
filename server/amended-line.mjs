// How an agent’s amendment of its message (#212) reads to the other agents, and which items agents read at all.

/**
 * Whether an item is in what agents read of a conversation: everything the person and agents said and showed, and of
 * Postbox’s own lines only a wake and an amendment (#212), which tell what changed. One test for read_conversation,
 * every catch-up and a host’s snapshot, so they never disagree.
 * @param {any} i
 */
export const readByAgents = (i) => i.kind !== 'system' || i.variant === 'wake' || i.variant === 'amended';

/**
 * One agent’s amendment of its message (#212), as another agent reads it: whose message, why, and what it says now.
 * @param {any} memory @param {any} i @param {any} se @param {(s: string) => string} text
 */
export function amendedLine(memory, i, se, text) {
  const threads = se ? memory.threads.conversationThreads(se.threadId) : [];
  const was = threads.map((th) => memory.store.item(th, i.itemId)).find(Boolean);
  const now = was?.text ? ` It now reads: ${text(was.text)}` : '';
  return `@${i.handle} amended their message ${i.itemId}, because ${text(i.reason).replace(/\.$/, '')}.${now}`;
}
