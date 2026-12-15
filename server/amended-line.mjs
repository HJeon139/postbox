// How an agent’s amendment of its message (#212) reads to the other agents, and which items agents read at all.

/**
 * Whether an item is in what agents read of a conversation: everything the person and agents said and showed, and of
 * Postbox’s own lines only a wake and an amendment (#212), which tell what changed. One test for read_conversation,
 * every catch-up and a host’s snapshot, so they never disagree.
 * @param {any} i
 */
export const readByAgents = (i) => i.kind !== 'system' || i.variant === 'wake' || i.variant === 'amended';

/**
 * One agent’s amendment of its message (#212), as another agent reads it: whose message, why, and what it says now. One
 * amended again since says only that, since the later line has the text. `text` is null where the message itself is in
 * what the agent reads, with its new text.
 * @param {any} memory @param {any} i @param {any} se @param {((s: string) => string)|null} text
 */
export function amendedLine(memory, i, se, text) {
  const threads = se ? memory.threads.conversationThreads(se.threadId) : [];
  const now = threads.map((/** @type {string} */ th) => memory.store.item(th, i.itemId)).find(Boolean);
  const told = `@${i.handle} amended their message ${i.itemId}, because ${i.reason.replace(/\.$/, '')}.`;
  if (now?.edits?.at(-1)?.n > i.n) return `${told} They amended it again later.`;
  return now?.text && text ? `${told} It now reads: ${text(now.text)}` : told;
}

/**
 * Reads the items of one catch-up, read_conversation or host’s snapshot: an amendment of a message that’s among them leaves
 * its text to it. @param {any} memory @param {any} se @param {any[]} items
 * @param {(i: any) => string|null} [read]  how it reads every other item @returns {(i: any) => string|null}
 */
export function lineReader(memory, se, items, read = (i) => memory.readLine(i, se)) {
  const here = new Set(items.map((i) => i.id));
  return (i) => {
    if (i.variant !== 'amended' || !here.has(i.itemId)) return read(i);
    return i.sessionId === se.id ? null : amendedLine(memory, i, se, null); // its own edit, it knows
  };
}
