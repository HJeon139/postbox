// An agent that waits only on its subagents takes a message that’s waiting for it (#1614; designs/architecture/
// background-processes.md, “A subagent the agent waits for”). A subagent in the foreground is a tool call the model
// waits for, so its turn runs on and every message waits until the subagent ends. When one waits, Postbox asks the CLI to
// move those calls to the background, as Ctrl+B does in a terminal: each returns at once, the turn ends, the message
// gets a turn, and the subagent’s end starts one that reports it. Read from 2.1.339: a `control_request`
// `background_tasks` with the call’s `tool_use_id`, answered by a `control_response` whose `backgrounded` says whether
// that call was running in the foreground. Without the id it would move the subagent’s own command too.

import { randomUUID } from 'node:crypto';
import { SUBAGENT_TOOLS } from '../harness-tools.mjs';
import { contentBlocks, isToolBlock } from './claude-content.mjs';

/**
 * Follows the agent’s own open calls in a process, and moves them while a message waits.
 * @param {{ write: (line: string) => void, wanted: () => boolean }} o  write: a line to the CLI’s stdin; wanted: whether
 *   a message waits for the agent that would get a turn if this one ended
 */
export function movedSubagents({ write, wanted }) {
  /** @type {Map<string, { agent: boolean, running: boolean, asked: string | null }>} the agent’s own calls with no result yet */
  const open = new Map();
  let refused = false; // a CLI that doesn’t know the request: it isn’t asked again
  // Whether a message may wait that `wanted` hasn’t said no to: looked at once a turn, and again when one starts to wait
  // (entry.held calls `free`), not at each call a subagent makes, since looking reads the agent’s whole inbox.
  let maybe = true;

  /** Moves the subagents the agent waits for, if a message waits and it waits for nothing else. */
  const move = () => {
    const calls = [...open.values()];
    if (refused || !calls.length || !calls.every((c) => c.agent && c.running) || calls.every((c) => c.asked) || !maybe) return;
    maybe = wanted();
    if (!maybe) return;
    for (const [id, call] of open) {
      if (call.asked) continue;
      call.asked = randomUUID();
      write(`${JSON.stringify({ type: 'control_request', request_id: call.asked, request: { subtype: 'background_tasks', tool_use_id: id } })}\n`);
    }
  };

  /** @param {any} response  the CLI’s answer: an error is a CLI without the request, and a call it didn’t move may be asked again */
  const answered = (response) => {
    const call = [...open.values()].find((c) => c.asked && c.asked === response?.request_id);
    if (!call) return;
    if (response.subtype === 'error') refused = true;
    else if (response.response?.backgrounded !== true) call.asked = null;
  };

  /** @param {any} e  an event of the CLI’s stream */
  const read = (e) => {
    const own = e?.parent_tool_use_id == null;
    if (e?.type === 'control_response') return answered(e.response);
    if (e?.type === 'result') {
      maybe = true;
      return open.clear();
    }
    if (e?.type === 'assistant' && own) {
      for (const b of contentBlocks(e.message?.content)) if (isToolBlock(b)) open.set(b.id, { agent: SUBAGENT_TOOLS.has(b.name), running: false, asked: null });
      return;
    }
    if (e?.type === 'system' && e.subtype === 'task_started') {
      const call = open.get(e.tool_use_id);
      if (call) call.running = true;
    } else if (e?.type !== 'user') return;
    else if (own) for (const b of contentBlocks(e.message?.content)) open.delete(b.tool_use_id);
    // A subagent started, a call ended, or a subagent’s own call did (one that waited for the person’s answer, say).
    move();
  };
  /** A message started to wait, or may go now. */
  const free = () => {
    maybe = true;
    move();
  };
  return { read, free };
}
