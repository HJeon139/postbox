// The browser’s reads of a conversation’s work ledger (#2112). A read is as of one store sequence, so the
// page can apply work events that arrived while it was loading without losing or applying them twice.

import { positionOf } from '../shared/item-index.mjs';
import { refLookup } from '../shared/room-refs.mjs';
import { ledgerIndex } from '../shared/work-index.mjs';
import { httpError } from './helpers.mjs';
import { publicWork } from './public-state.mjs';

const PAGE = 100;
const MOST = 500;
const MOST_TURNS = 40;

/** @param {readonly any[]} list @param {string} id */
function atEntry(list, id) {
  const at = positionOf(list, id);
  if (at < 0) throw httpError(404, 'That entry isn’t in this conversation’s work.');
  return at;
}

/**
 * A page by ledger position, by turn, or one entry named in an existing Work link.
 * @param {{ state: any, epoch: string }} store @param {string} convId @param {URLSearchParams} q @param {readonly string[]} [keys]
 */
export function workHistory(store, convId, q, keys) {
  const all = publicWork(store.state, convId, keys);
  if (!all) throw httpError(404, 'This conversation’s work isn’t available.');
  const as = { seq: store.state.seq, epoch: store.epoch, convId };
  if (q.has('ref')) {
    const find = refLookup({ threads: {}, work: { [convId]: all } }, convId);
    const refs = q.getAll('ref').slice(0, PAGE);
    return { ...as, refs: refs.map((ref) => (ref.length <= 1000 ? (find(ref)?.at ?? null) : null)) };
  }
  const entry = q.get('entry');
  if (entry !== null) {
    const index = positionOf(all, entry);
    return { ...as, entries: index < 0 ? [] : withFiles(all, [{ index, entry: all[index] }]), before: null };
  }

  const turns = [...new Set(q.getAll('turn').slice(0, MOST_TURNS))];
  const index = turns.length ? ledgerIndex(all) : null;
  const list = index ? turnEntries(all, index, turns) : all;
  const limit = Math.min(MOST, Math.max(1, Math.floor(Number(q.get('limit'))) || PAGE));
  const before = q.get('before');
  const end = before === null ? list.length : atEntry(list, before);
  const start = Math.max(0, end - limit);
  const page = list.slice(start, end);
  const entries = page.map((entry, offset) => ({ index: index ? atEntry(all, entry.id) : start + offset, entry }));
  return { ...as, entries: withFiles(all, entries), before: start > 0 ? list[start].id : null };
}

/** A change can arrive many pages ahead of the file that names it. @param {any[]} all @param {{ index: number, entry: any }[]} page */
function withFiles(all, page) {
  const entries = new Map(page.map((row) => [row.entry.id, row]));
  for (const { entry } of page) {
    if (entry.kind !== 'change' || entries.has(entry.fileId)) continue;
    const index = positionOf(all, entry.fileId);
    if (index >= 0 && all[index].kind === 'file') entries.set(entry.fileId, { index, entry: all[index] });
  }
  return [...entries.values()];
}

/** @param {any[]} all @param {ReturnType<typeof ledgerIndex>} index @param {string[]} turns */
function turnEntries(all, index, turns) {
  if (turns.length === 1) return index.byTurn.get(turns[0]) ?? [];
  return turns
    .flatMap((turn) => index.byTurn.get(turn) ?? [])
    .map((entry) => ({ entry, index: atEntry(all, entry.id) }))
    .sort((a, b) => a.index - b.index)
    .map(({ entry }) => entry);
}
