// A Codex agent’s subagents, read from the same stream as its own turn into the harness-event contract
// (server/harness-events.mjs). Codex says each starts with a subAgentActivity item that names its thread, then sends that
// thread’s events beside the agent’s. Read as the agent’s own, a subagent’s end ended the turn before the agent had
// answered, and its words became the reply.

import { isSubagentTurn } from '../../shared/codex-turns.mjs';
import { itemCompleted, itemStarted } from './codex-events.mjs';

const ENDED = /** @type {Record<string, string>} */ ({ failed: 'failed', interrupted: 'stopped' });

/** A subagent’s name from its path: /root/line_counts is “line counts”. @param {unknown} path */
const nameOf = (path) =>
  String(path ?? '')
    .split('/')
    .at(-1)
    ?.replace(/_/g, ' ')
    .trim() || 'subagent';

/** @param {(e: any) => void} emit @param {{ read?: (path: string) => string|null }} [io] */
export function codexSubagents(emit, io = {}) {
  /** @type {Map<string, { call: string, name: string, open: boolean }>} each subagent by its thread */
  const children = new Map();

  /** A subagent starts, or works again after it had ended: a call of its own, which goes on in the background. */
  const start = (/** @type {string} */ thread, /** @type {string} */ call, /** @type {string} */ name, /** @type {string|undefined} */ by) => {
    const was = children.get(thread);
    if (was?.open) return;
    const parent = by ? children.get(by)?.call : undefined;
    const own = { call, name: was?.name ?? name, open: true };
    children.set(thread, own);
    emit({ kind: 'tool_call', id: call, name: 'Agent', input: { description: own.name }, final: true, parent });
    emit({ kind: 'tool_result', id: call, background: { agent: true }, parent });
  };

  /** One event of a subagent’s thread. @param {{ call: string, open: boolean }} sub @param {any} msg */
  const read = (sub, msg) => {
    const p = msg.params;
    const parent = sub.call;
    const own = (/** @type {any} */ e) => {
      if (e.kind !== 'thinking_end') emit({ ...e, parent, ...(e.kind === 'thinking' && e.text ? { whole: true } : {}) });
    };
    if (msg.method === 'item/started') itemStarted(own, p.item);
    else if (msg.method === 'item/completed') {
      if (p.item?.type === 'agentMessage') own({ kind: 'text', text: p.item.text ?? '' });
      else itemCompleted(own, p.item, io.read);
    } else if (msg.method === 'item/commandExecution/outputDelta') {
      if (p.itemId) emit({ kind: 'tool_output', id: p.itemId, text: String(p.delta ?? '') });
    } else if (msg.method === 'thread/tokenUsage/updated')
      own({ kind: 'context', tokens: p.tokenUsage?.last?.inputTokens, window: p.tokenUsage?.modelContextWindow });
    else if (msg.method === 'turn/completed') {
      sub.open = false;
      emit({ kind: 'tool_end', id: parent, status: ENDED[p.turn?.status] ?? 'completed', summary: p.turn?.error?.message ?? '' });
    }
  };

  return {
    /** Whether a thread is a subagent’s. @param {string} thread */
    has: (thread) => children.has(thread),
    /** Takes a subagent’s event, and the items that start one; false for the agent’s own. @param {any} msg */
    push(msg) {
      const p = msg?.params ?? {};
      const item = p.item;
      if (item?.type === 'subAgentActivity') {
        // Its end is its turn’s, which says how it went: its “completed” comes first, and the same for one that failed.
        if (item.agentThreadId && item.kind === 'started') start(item.agentThreadId, item.id, nameOf(item.agentPath), p.threadId);
        return true;
      }
      // One no item announced, or one its agent gave more to do.
      if (msg?.method === 'turn/started' && isSubagentTurn(p)) start(p.threadId, `subagent-${p.turn.id}`, 'subagent', undefined);
      const sub = children.get(p.threadId);
      if (sub) read(sub, msg);
      return Boolean(sub) || isSubagentTurn(p);
    },
  };
}
