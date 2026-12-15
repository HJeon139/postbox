// One conversation in a live harness check’s room (room.mjs), or a topic thread in it: what the person says there, and what
// Postbox shows of it.

const QUIET_MS = 1_500;
const pause = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** One conversation, or a topic thread in it. @param {any} room @param {string} threadId @param {string[]} handles */
export function talk(room, threadId, handles) {
  const sessions = () => handles.map((h) => room.rt.sessions.in(threadId).find((/** @type {any} */ s) => s.handle === h));
  const cards = () => room.store.items(threadId).filter((/** @type {any} */ i) => i.kind === 'permission' && i.status === 'open');
  const busy = () => room.rt.running.all().length > 0 || sessions().some((s) => s && room.rt.delivery.waiting(s.id).length);
  return {
    threadId,
    handles,
    sessions,
    cards,
    items: () => room.store.items(threadId),
    /** The agents’ replies with words in them, oldest first. @param {string} [handle] */
    replies: (handle) => room.store.items(threadId).filter((/** @type {any} */ i) => i.kind === 'agent' && i.text && (!handle || i.handle === handle)),
    /** All an agent said in the conversation and its threads. @param {string} handle @returns {string[]} */
    said: (handle) =>
      room.rt.threads
        .conversationThreads(threadId)
        .flatMap((/** @type {string} */ id) => room.store.items(id))
        .filter((/** @type {any} */ i) => i.kind === 'agent' && i.handle === handle && i.text)
        .map((/** @type {any} */ i) => i.text),
    /** Every step of every reply, subagents’ included. */
    steps: () => room.store.items(threadId).flatMap((/** @type {any} */ i) => i.activity?.steps ?? []),
    send: (/** @type {string} */ text, more = {}) => room.rt.sendMessage(threadId, { text, ...more }),
    /** The person’s message, then the wait until every agent has finished. @param {string} text @param {any} [more] */
    async say(text, more) {
      room.rt.sendMessage(threadId, { text, ...more });
      await this.settled();
      return this.replies().at(-1)?.text ?? '';
    },
    /** Waits until nothing works and nothing is about to, or a card waits for the person. @param {number} [limit] */
    async settled(limit = 240_000) {
      let since = Date.now();
      for (const end = Date.now() + limit; Date.now() < end; await pause(100)) {
        if (cards().length) return;
        if (busy()) since = Date.now();
        else if (Date.now() - since > QUIET_MS) return;
      }
      throw new Error(`still working after ${limit / 1000} s`);
    },
    /** Waits for something Postbox shows. @param {() => any} met @param {string} what @param {number} [limit] */
    async until(met, what, limit = 120_000) {
      for (const end = Date.now() + limit; Date.now() < end; await pause(100)) if (met()) return;
      throw new Error(`${what} didn’t come within ${limit / 1000} s`);
    },
    topic: (/** @type {string} */ itemId) => talk(room, room.rt.startTopic(threadId, itemId).threadId, handles),
  };
}
