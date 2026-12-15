// An Antigravity agent’s subagents, read into the harness-event contract (server/harness-events.mjs). The stream says
// when one starts, and nothing more of it: no step, no usage and no end (recorded: tests/fixtures/antigravity-cli/subagent.jsonl,
// agy 1.5.31). What it does goes in a log of its own, one JSON line a step, which the start names. So Postbox reads that
// log while the subagent works: each model call’s tokens, for its ring, and the step it’s on. Its last line is an answer
// that calls no tool.

import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeTool } from '../tool-labels.mjs';
import { nameOf, stepId, toolOf } from './agy-tools.mjs';

const EVERY_MS = 1_000;
const BRAIN = join(homedir(), '.gemini', 'antigravity-cli', 'brain');

/** The log a subagent’s start names, only in agy’s own folder: the path comes from the stream. @param {unknown} uri @param {string} brain */
function logOf(uri, brain) {
  try {
    const path = resolve(fileURLToPath(String(uri)));
    return path.startsWith(`${brain}/`) && path.endsWith('.jsonl') ? path : null;
  } catch {
    return null;
  }
}

/** A logged call’s arguments: each value is JSON in a string. @param {any} args */
const argsOf = (args) =>
  Object.fromEntries(
    Object.entries(args ?? {}).map(([k, v]) => {
      try {
        return [k, JSON.parse(String(v))];
      } catch {
        return [k, v];
      }
    }),
  );

/**
 * What one line of a subagent’s log says: its context, and its step, or that it has answered.
 * @param {(e: any) => void} emit @param {string} id @param {any} e @param {(model: string) => number|null} windowOf
 * @returns {boolean} whether it has answered
 */
function tell(emit, id, e, windowOf) {
  if (e?.source !== 'MODEL' || e.type !== 'PLANNER_RESPONSE') return false;
  emit({ kind: 'context', tokens: (e.input_tokens ?? 0) + (e.cache_read_tokens ?? 0), window: windowOf(e.model), parent: id });
  const call = e.tool_calls?.at(-1);
  if (!call) return true;
  const tool = toolOf({ tool_name: call.name, tool_info: { parameters: argsOf(call.args) } });
  if (!tool.quiet) emit({ kind: 'progress', text: describeTool(nameOf(tool), tool.input), parent: id });
  return false;
}

/** The log’s whole lines, as steps: its last line can still be on its way, and one that isn’t a step is null. @param {string} text */
const stepsOf = (text) =>
  text
    .split('\n')
    .slice(0, -1)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    });

/**
 * @param {(e: any) => void} emit
 * @param {{ windowOf: (model: string) => number|null, brain?: string, everyMs?: number, read?: (path: string) => Promise<string> }} opts
 */
export function agySubagents(emit, { windowOf, brain = BRAIN, everyMs = EVERY_MS, read = (path) => readFile(path, 'utf8') }) {
  /** @type {Map<string, { log: string|null, seen: number }>} each subagent at work, by its call */
  const open = new Map();
  const started = new Set();
  /** @type {NodeJS.Timeout | undefined} */
  let timer;

  const end = (/** @type {string} */ id) => {
    if (open.delete(id)) emit({ kind: 'tool_end', id, status: 'completed' });
    if (!open.size) clearTimeout(timer);
  };
  const look = async () => {
    for (const [id, sub] of [...open]) {
      const steps = sub.log ? stepsOf(await read(sub.log).catch(() => '')) : [];
      const fresh = steps.slice(sub.seen);
      sub.seen = steps.length;
      // The turn can have ended while the log was read.
      for (const e of fresh) if (open.has(id) && tell(emit, id, e, windowOf)) end(id);
    }
    soon();
  };
  const soon = () => {
    clearTimeout(timer);
    if (open.size) timer = setTimeout(look, everyMs).unref();
  };

  return {
    /** An invoke_subagent step: each subagent it starts is a call of its own. @param {any} s */
    step(s) {
      for (const [i, x] of (s.subagent_info?.subagents ?? []).entries()) {
        const id = `${stepId(s)}-${i}`;
        const input = { description: String(x.role || x.type_name || 'subagent'), prompt: x.initial_prompt };
        if (!started.has(id)) emit({ kind: 'tool_call', id, name: 'Agent', input, final: true });
        started.add(id);
        if (s.state === 'ERROR') emit({ kind: 'tool_result', id, isError: true, text: String(s.tool_info?.error?.message ?? 'It didn’t start.') });
        if (s.state !== 'DONE' || open.has(id)) continue;
        emit({ kind: 'tool_result', id, background: { agent: true } });
        open.set(id, { log: logOf(x.log_uri, brain), seen: 0 });
      }
      soon();
    },
    /** The turn ended, and what still worked in it with it. */
    close() {
      for (const id of [...open.keys()]) end(id);
    },
  };
}
