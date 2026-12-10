// The work ledger by turn and by id (#618), so one turn’s summary reads that turn’s entries, not the conversation’s,
// and an event names its entry without a scan. A conversation’s entries only grow: work.add pushes to the array and
// work.patch changes an entry in place (shared/state.mjs). So an index is kept per array, holds the entries
// themselves (a patch shows through it), and takes in only what was pushed since it last looked.

/** @typedef {{ seen: number, byId: Map<string, any>, byTurn: Map<string, any[]>, files: Map<string, any> }} LedgerIndex */

/** @type {WeakMap<any[], LedgerIndex>} */
const indexes = new WeakMap();

/**
 * The index of one conversation’s entries (state.work[conversationId]): each entry by id (the first with it), each
 * turn’s entries in order, its own included, and the files.
 * @param {any[]} entries
 * @returns {LedgerIndex}
 */
export function ledgerIndex(entries) {
  let ix = indexes.get(entries);
  if (!ix || ix.seen > entries.length) {
    ix = { seen: 0, byId: new Map(), byTurn: new Map(), files: new Map() };
    indexes.set(entries, ix);
  }
  for (; ix.seen < entries.length; ix.seen++) {
    const e = entries[ix.seen];
    if (!ix.byId.has(e.id)) ix.byId.set(e.id, e);
    if (e.kind === 'file') ix.files.set(e.id, e);
    const turnId = e.kind === 'turn' ? (e.turnId ?? e.id) : e.turnId;
    if (!turnId) continue;
    const list = ix.byTurn.get(turnId);
    if (list) list.push(e);
    else ix.byTurn.set(turnId, [e]);
  }
  return ix;
}

// The ledger entries that give a turn its line, including a change only while its file is available.
export const LINE_KINDS = new Set(['command', 'commit', 'edit', 'external', 'publish', 'read']);
// Kinds that count as lasting work or tried work, shared by summarize() and the incremental overview index (#2194).
export const LASTING_KINDS = new Set(['change', 'commit', 'push', 'external', 'publish', 'edit']);
export const TRIED_KINDS = new Set(['change', 'command']);

export const sumTokens = (t) => (t ? (t.input ?? 0) + (t.output ?? 0) + (t.cacheRead ?? 0) + (t.cacheWrite ?? 0) : 0);
export const emptyTurnTotals = () => ({ turns: 0, ms: 0, toolCalls: 0, costUsd: 0, tokens: 0, pricedCount: 0 });

/** Adds or subtracts one turn’s effort fields into a running totals bucket. */
export function addTurnDelta(bucket, t, sign = 1) {
  bucket.turns += sign;
  bucket.ms += sign * (t.ms ?? 0);
  bucket.toolCalls += sign * (t.toolCalls ?? 0);
  bucket.costUsd += sign * (t.costUsd ?? 0);
  bucket.tokens += sign * sumTokens(t.tokens);
  if (typeof t.costUsd === 'number') bucket.pricedCount += sign;
}

/** @param {LedgerIndex} index @param {string} turnId */
export function hasWorkLine(index, turnId) {
  const entries = index.byTurn.get(turnId);
  if (!entries?.some((e) => e.kind === 'turn' && e.id === turnId)) return false;
  return entries.some((e) => e.turnId === turnId && (LINE_KINDS.has(e.kind) || (e.kind === 'change' && index.files.has(e.fileId))));
}
