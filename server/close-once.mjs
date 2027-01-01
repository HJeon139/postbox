// One close at a time for each agent (#2545): a second close of an agent already closing gets the first one’s promise,
// so whoever asks, a Stop that closes it included, waits until it has gone rather than going on while it’s still here.

/** The closes under way, by runtime and session. @type {WeakMap<object, Map<string, Promise<void>>>} */
const underWay = new WeakMap();

/**
 * The close of an agent: the one under way, or one close() starts now.
 * @param {object} rt @param {string} sessionId @param {() => Promise<void>} close @returns {Promise<void>}
 */
export function closeOnce(rt, sessionId, close) {
  let own = underWay.get(rt);
  if (!own) underWay.set(rt, (own = new Map()));
  const was = own.get(sessionId);
  if (was) return was;
  const closing = close().finally(() => own.delete(sessionId));
  own.set(sessionId, closing);
  return closing;
}
