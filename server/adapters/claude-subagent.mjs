// What a subagent of a Claude Code agent does, from the events that carry the call that started it (#73). Moved from
// claude-stream.mjs, which is at its size ceiling (designs/architecture/code-size.md, “Module and function size”).

import { contentBlocks, isToolBlock } from './claude-content.mjs';
import { assumedWindow, contextTokens } from './context-usage.mjs';

/**
 * A subagent’s context window: its own model’s, which can differ from its agent’s. The last result’s say comes first
 * (modelUsage), then what Postbox knows of the model; null when neither says. @param {any} st @param {string|undefined} model
 */
const windowOf = (st, model) => (model ? (st.windows[model] ?? assumedWindow(model)) : null);

/** Events from inside a subagent carry the call that started it; its calls, words and thoughts are its own (#73). */
export function subagentEvent(/** @type {Function} */ emit, /** @type {any} */ st, /** @type {string} */ parent, /** @type {any} */ e) {
  if (e.type === 'assistant') {
    // A subagent’s usage comes only here: the CLI streams no message_start of its own for one.
    if (e.message?.usage) emit({ kind: 'context', tokens: contextTokens(e.message.usage), window: windowOf(st, e.message.model), parent });
    for (const b of contentBlocks(e.message?.content))
      if (isToolBlock(b)) emit({ kind: 'tool_call', id: b.id, name: b.name, input: b.input, final: true, parent });
      else if (b.type === 'text') emit({ kind: 'text', text: b.text, parent });
      else if (b.type === 'thinking') emit({ kind: 'thinking', text: b.thinking, whole: true, parent });
    return;
  }
  const ev = e.type === 'stream_event' ? e.event : null;
  if (ev?.type === 'message_start') {
    if (ev.message?.usage) emit({ kind: 'context', tokens: contextTokens(ev.message.usage), window: windowOf(st, ev.message.model), parent });
  } else if (ev?.type === 'content_block_start') {
    const b = ev.content_block ?? {};
    if (b.type === 'thinking' || b.type === 'redacted_thinking') emit({ kind: 'thinking', text: '', parent });
    else if (b.type === 'text') emit({ kind: 'text', text: '', parent });
    else if (isToolBlock(b)) emit({ kind: 'tool_call', id: b.id, name: b.name, input: b.input, parent });
  }
}
