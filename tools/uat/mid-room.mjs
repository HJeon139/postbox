// `- seed: mid-room`: the run’s conversation starts in the middle of its work, on a history written for it
// (tests/uat/e2e/rooms/<the scenario’s files>.md, a line an item), so what a long room or a compaction does to an agent
// can be tried without running one for hours: the person’s ask is further back than a turn’s catch-up reaches
// (TURN_INPUT.tailItems, shared/limits.mjs), and no agent’s own context has it.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Store } from '../../server/store.mjs';

const ROOMS = join(import.meta.dirname, '..', '..', 'tests', 'uat', 'e2e', 'rooms');
/** Between two items, and between the last one and now. */
const APART_MS = 90_000;

/**
 * A history’s items, oldest first: `you to developer: …` is the person’s message to @developer, `steward: …` an
 * agent’s. @param {string} text @param {number} now
 * @returns {{ id: string, at: number, kind: string, text: string, handle?: string, to?: string[], status?: string }[]}
 */
export function roomItems(text, now) {
  const lines = text.trim().split('\n');
  return lines.map((line, i) => {
    const m = /^(you to ([\w-]+)|[\w-]+): (.+)$/.exec(line);
    if (!m) throw new Error(`Line ${i + 1} of the room’s history has no writer: “${line.slice(0, 60)}”.`);
    const item = { id: `it_mid${String(i).padStart(4, '0')}`, at: now - (lines.length - i) * APART_MS, text: m[3] };
    return m[2] ? { ...item, kind: 'user', to: [m[2]] } : { ...item, kind: 'agent', handle: m[1], status: 'done' };
  });
}

/**
 * Seeds the history into the run’s conversation while its Postbox is down, each item its agent’s own, and starts it
 * again. Returns what the tester is told.
 * @param {{ postbox: any, data: string, threadId: string, scenario: any, page: any, log: (line: string) => void, root?: string }} o
 */
export async function openMidRoom({ postbox, data, threadId, scenario, page, log, root = ROOMS }) {
  const items = roomItems(readFileSync(join(root, `${scenario.files}.md`), 'utf8'), Date.now());
  await postbox.restart({
    whileDown: async () => {
      const store = await new Store(data).load();
      const of = new Map(Object.values(store.state.sessions ?? {}).map((/** @type {any} */ se) => [se.handle, se]));
      for (const item of items) {
        const se = item.handle ? of.get(item.handle) : null;
        store.emit('item.add', { threadId, item: se ? { ...item, sessionId: se.id, personaId: se.personaId } : item });
      }
      await store.close();
    },
  });
  await page.goto(`${postbox.origin}/#/t/${threadId}`);
  log(`Seeded ${items.length} items into ${threadId}: the room is in the middle of its work.`);
  return `The room was seeded with ${items.length} messages before you arrived, the first of them the person’s ask.`;
}
