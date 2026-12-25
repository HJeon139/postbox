// A line written into a running Claude Code turn (#2413, server/busy-nudge.mjs). The CLI reads it after the call that runs
// (recorded: tests/fixtures/delivery-routes/claude-2.1.339-two-next-lines.jsonl). So it’s written only while a call of the
// agent’s own runs: written as the turn ends, it would start a turn of its own.

import { contentBlocks, isToolBlock } from './claude-content.mjs';
import { userLine } from './claude-stdin.mjs';

/**
 * Follows the agent’s own calls in a process, and writes what’s said to its turn once one runs.
 * @param {{ write: (line: string) => void, turn: () => any, can: () => boolean }} o  turn: the one that runs now, with the
 *   lines it’s owed a replay of; can: whether the CLI still takes input
 */
export function nudges({ write, turn, can }) {
  /** @type {Set<string>} the calls with no result yet */
  const open = new Set();
  /** @type {{ ctx: any, text: string } | null} */
  let wanted = null;
  const flush = () => {
    if (!wanted || !open.size || !can()) return;
    const { ctx, text } = wanted;
    wanted = null;
    const now = turn();
    if (now?.ctx !== ctx) return; // the turn it was for has ended
    now.owed.push({ own: false, entries: [] });
    write(userLine(text, { priority: 'next' }));
  };
  return {
    /** Lets the runtime say something to this turn. @param {any} ctx */
    offer: (ctx) =>
      ctx.busy?.((/** @type {string} */ text) => {
        // Two said before a call runs go together, so the later doesn’t drop the earlier.
        const before = wanted && wanted.ctx === ctx ? wanted.text : null;
        wanted = { ctx, text: before ? `${before}\n\n${text}` : text };
        flush();
      }),
    /** @param {any} e  an event of the CLI’s stream */
    read(e) {
      if (e?.type === 'result') {
        wanted = null;
        open.clear();
      }
      if (e?.parent_tool_use_id != null) return;
      if (e?.type === 'assistant') for (const b of contentBlocks(e.message?.content)) if (isToolBlock(b)) open.add(b.id);
      if (e?.type === 'user') for (const b of contentBlocks(e.message?.content)) open.delete(b.tool_use_id);
      flush();
    },
  };
}
