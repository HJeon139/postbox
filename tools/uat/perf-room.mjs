// The room the performance budget spec measures (tests/browser/perf-budget.spec.mjs, #1166): the big-room seed with its
// work (long tool runs, folded steps), and reviews, apps, tables and diagrams among its messages, with no content of
// anyone's. The same count gives the same room.
//
// The turns’ proportions are a real store’s (tools/uat/big-room-work.mjs). How often a block or a diagram comes is an
// estimate, not measured on a real room: one in EVERY items. They spread evenly, so the newest items, which a room
// opens at, hold some of each at every size.

import { bigRoomItems } from './big-room.mjs';
import { roomWork } from './big-room-work.mjs';

/** One block or diagram of each kind in this many items. */
export const EVERY = { review: 40, app: 50, table: 30, diagram: 25 };

const COLUMNS = ['a', 'b', 'c', 'd'].map((id) => ({ id, label: id.toUpperCase() }));
const ROWS = Array.from({ length: 6 }, (_, r) => ({ id: `r${r}`, cells: Object.fromEntries(COLUMNS.map((c) => [c.id, `${c.id}${r}`])) }));
const APP = '<!doctype html><title>Sizes</title><h1>Sizes</h1><ul><li>One</li><li>Two</li><li>Three</li></ul>';
const PLAN = ['# Release plan', '', 'The train leaves **on time**, with the changelog.', '', '1. Freeze.', '2. Tag.', '3. Announce.'].join('\n');

/** Each kind of block, by number. */
const BLOCKS = {
  review: (n) => ({ id: `perf-review-${n}`, type: 'review', version: 1, title: `plan-${n}.md`, fallback: 'The plan', format: 'markdown', content: PLAN }),
  app: (n) => ({ id: `perf-app-${n}`, type: 'app', version: 1, title: `Sizes ${n}`, fallback: 'Sizes', code: APP }),
  table: (n) => ({ id: `perf-table-${n}`, type: 'table', version: 1, title: `Table ${n}`, fallback: 'A table', columns: COLUMNS, rows: ROWS }),
};

/** The kind of block item i is replaced by, if any. The offsets keep them off the room’s first six, its
 * landmarks, and put one of each within the last four items of a room of 1,000, 10,000 or 100,000, where it opens. */
function blockAt(i) {
  if (i < 6) return null;
  if (i % EVERY.review === 36) return 'review';
  if (i % EVERY.app === 47) return 'app';
  return i % EVERY.table === 8 ? 'table' : null;
}

/** The room’s messages with its blocks and diagrams in place, oldest first. @param {number} count @param {string[]} handles */
export function perfRoomItems(count, handles = ['researcher', 'critic', 'developer']) {
  return bigRoomItems({ count, handles }).items.map((item, i) => {
    const kind = blockAt(i);
    if (kind) {
      const by = item.handle ?? handles[i % handles.length];
      return { id: item.id, at: item.at, kind: 'block', handle: by, valid: true, answered: false, block: BLOCKS[kind](i) };
    }
    if (i >= 6 && i % EVERY.diagram === 3 && item.kind === 'agent')
      return { ...item, text: `${item.text}\n\n\`\`\`mermaid\nflowchart TD\n  P${i}[Plan] --> S${i}[Ship]\n\`\`\`\n` };
    return item;
  });
}

/** An app as server/apps.mjs records it, already checked, so no page runs its check. */
function appRecord({ id: itemId, at, block }, threadId, sessionId) {
  const version = { v: 1, code: block.code, permissions: [], files: [], at, summary: '', intent: '' };
  const check = { status: 'passed', attempt: 0, problems: [] };
  return { id: block.id, threadId, sessionId, itemId, title: block.title, versions: [version], current: 1, lastShown: 1, state: null, check };
}

/** Only the newest this many items carry their turns’ work, as an old room’s earlier work is archived. */
export const WORK_ITEMS = 10_000;
/** How many items are written between flushes: the store holds what it hasn’t written yet as one string. */
const FLUSH_EVERY = 5_000;

/**
 * Writes the room into a conversation of a loaded store. sessions: each agent’s session in it, by handle.
 * @param {{ emit: (type: string, data: any) => any, flush: () => Promise<void> }} store  @param {string} threadId
 * @param {number} count  @param {Record<string, { sessionId: string, personaId?: string }>} sessions
 */
export async function seedPerfRoom(store, threadId, count, sessions) {
  let s = 508;
  const rnd = () => {
    s = (s * 48271) % 2147483647;
    return s / 2147483647;
  };
  const all = perfRoomItems(count);
  const { items, before } = roomWork(all.slice(-WORK_ITEMS), { threadId, sessions, rnd });
  let written = 0;
  for (const item of [...all.slice(0, -WORK_ITEMS), ...items]) {
    for (const [type, data] of before.get(item.id) ?? []) store.emit(type, data);
    const se = item.handle ? sessions[item.handle] : null;
    store.emit('item.add', { threadId, item: se ? { ...item, ...se } : item });
    // An app block shows its frame only when the app has its record.
    if (item.block?.type === 'app') store.emit('app', appRecord(item, threadId, se?.sessionId));
    if (++written % FLUSH_EVERY === 0) await store.flush();
  }
  await store.flush();
}
