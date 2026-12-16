// What a Claude Code process’s background subagents are doing (#1614; designs/architecture/
// background-processes.md, “The limit on a process held open past its result”).
// A subagent runs inside the CLI, so nothing but this stream says whether it works, and when the CLI goes, it goes
// without a word.

import { contentBlocks, isToolBlock } from './claude-content.mjs';

/**
 * The calls background subagents have open: one that runs a command, or waits for the person’s answer, says nothing
 * meanwhile, and is at work all the same.
 */
export function subagentCalls() {
  /** @type {Map<string, string>} each open call, and the call that started its subagent */
  const open = new Map();
  return {
    busy: () => open.size > 0,
    /** Whether an event is a subagent’s. @param {any} e @param {{ working: boolean } | undefined} snapshot */
    read(e, snapshot) {
      if (snapshot && !snapshot.working) open.clear();
      // A subagent that ended in the middle of a call has none.
      if (e?.type === 'system' && e.subtype === 'task_notification') for (const [id, by] of open) if (by === e.tool_use_id) open.delete(id);
      const by = e?.parent_tool_use_id;
      if (by == null) return false;
      for (const b of contentBlocks(e.message?.content))
        if (isToolBlock(b)) open.set(b.id, by);
        else if (b?.type === 'tool_result') open.delete(b.tool_use_id);
      return true;
    },
  };
}
