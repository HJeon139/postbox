// What a subagent of a Claude Code agent does, from the events that carry the call that started it (#73). Moved from
// claude-stream.mjs, which is at its size ceiling (designs/architecture/code-size.md, “Module and function size”).

import { contentBlocks, isToolBlock } from './claude-content.mjs';
import { contextPercent } from './context-usage.mjs';

/** Events from inside a subagent carry the call that started it; its calls, words and thoughts are its own (#73). */
export function subagentEvent(/** @type {Function} */ emit, /** @type {any} */ st, /** @type {string} */ parent, /** @type {any} */ e) {
  if (e.type === 'assistant') {
    for (const b of contentBlocks(e.message?.content))
      if (isToolBlock(b)) emit({ kind: 'tool_call', id: b.id, name: b.name, input: b.input, final: true, parent });
      else if (b.type === 'text') emit({ kind: 'text', text: b.text, parent });
      else if (b.type === 'thinking') emit({ kind: 'thinking', text: b.thinking, whole: true, parent });
    return;
  }
  const ev = e.type === 'stream_event' ? e.event : null;
  if (ev?.type === 'message_start') {
    const pct = contextPercent(ev.message?.usage, st.contextWindow);
    if (pct !== null) emit({ kind: 'context', percent: pct, parent });
  } else if (ev?.type === 'content_block_start') {
    const b = ev.content_block ?? {};
    if (b.type === 'thinking' || b.type === 'redacted_thinking') emit({ kind: 'thinking', text: '', parent });
    else if (b.type === 'text') emit({ kind: 'text', text: '', parent });
    else if (isToolBlock(b)) emit({ kind: 'tool_call', id: b.id, name: b.name, input: b.input, parent });
  }
}
