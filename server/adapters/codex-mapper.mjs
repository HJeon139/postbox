// Reads a Codex app-server turn’s notifications into the harness-event contract (server/harness-events.mjs), for the
// Codex adapter (codex.mjs).

import { HarnessEvents } from '../harness-events.mjs';
import { withNetwork, withQuota } from '../harness-failure.mjs';
import { itemCompleted, itemStarted } from './codex-events.mjs';
import { codexSubagents } from './codex-subagents.mjs';
import { codexContextPercent } from './context-usage.mjs';
import { codexQuota, emitQuota } from './quota-windows.mjs';
import { effortOf } from './setup.mjs';
import { codexTurnTokens } from './turn-tokens.mjs';

export const codexEffortOf = (persona) => (effortOf(persona) === 'max' ? 'xhigh' : effortOf(persona));

export const errorText = (x) => String(x?.error?.message ?? x?.message ?? 'Codex app-server failed.');

/** Wraps a Codex turn error with its structured quota and network marks (#442, #1924). */
export const codexError = (text, result) =>
  withNetwork(withQuota(new Error(result?.modelStop ? `The model stopped this turn: ${text}` : text), result?.quota), Boolean(result?.network));

// Values from CodexErrorInfo in the app-server schema: policy or provider stops, not tool or transport failures.
const MODEL_STOPS = new Set([
  'cyberPolicy',
  'bioPolicy',
  'misalignmentPolicyViolation',
  'serverOverloaded',
  'rateLimitExceeded',
  'policyCapacityUnavailable',
  'flexUnavailable',
]);

/**
 * Whether a CodexErrorInfo object names a transport/network failure with no HTTP status (#1924):
 * `httpConnectionFailed`, `responseStreamConnectionFailed`, or `responseStreamDisconnected` with `httpStatusCode: null`.
 * A non-null HTTP status is a server response rather than a lost connection.
 * @param {unknown} info
 */
export function isCodexNetworkError(info) {
  if (!info || typeof info !== 'object') return false;
  const o = /** @type {Record<string, any>} */ (info);
  const detail = o.httpConnectionFailed ?? o.responseStreamConnectionFailed ?? o.responseStreamDisconnected;
  return Boolean(detail && typeof detail === 'object' && detail.httpStatusCode == null);
}

/**
 * A turn’s agent messages as they stream: their text, held while only white space has come, and each one open until
 * its item completes. @param {(e: any) => void} emit
 */
function messageStream(emit) {
  const streamed = new Set(); // messages whose visible text arrived as deltas
  const held = new Map(); // a message’s leading whitespace-only deltas, held until it has visible text (#1543)
  const open = new Set(); // streamed messages not yet completed: their text is open (#1293)
  return {
    /** @param {any} item */
    completed(item) {
      held.delete(item.id);
      if (item.text && !streamed.has(item.id)) emit({ kind: 'text', text: item.text, block: item.id });
      else if (open.delete(item.id)) emit({ kind: 'text_end', block: item.id });
    },
    /** @param {any} p */
    delta(p) {
      if (typeof p.delta !== 'string') return;
      // Only visible text marks a message streamed, or an empty or blank delta would hide its completed text
      // (#1543). Blank deltas before it are held, and go out with it, so a streamed reply keeps its whitespace.
      if (!streamed.has(p.itemId) && !/\S/.test(p.delta)) {
        held.set(p.itemId, (held.get(p.itemId) ?? '') + p.delta);
        return;
      }
      streamed.add(p.itemId);
      open.add(p.itemId);
      // Open until its item completes: two agent messages can stream at once, narrating parallel calls (#1293).
      emit({ kind: 'text', text: (held.get(p.itemId) ?? '') + p.delta, block: p.itemId, open: true });
      held.delete(p.itemId);
    },
    /**
     * The turn ended however it did: every message still open ends with it, so the words another one held back reach
     * the reply rather than being lost with the turn (#1293). Stop’s abort runs this before deliver’s own listener,
     * while the turn still takes text; a crash, a failure or any other end closes the harness’s lines in deliver’s
     * finally.
     */
    end() {
      for (const id of open) emit({ kind: 'text_end', block: id });
      open.clear();
    },
  };
}

/**
 * Tracks structured failure marks across a Codex turn (#442, #1924): retries after a stream disconnect carry
 * `responseStreamDisconnected` (`httpStatusCode: null`), then Codex’s final `error` (`willRetry: false`) and
 * `turn/completed` (`status: "failed"`) downgrade `codexErrorInfo` to `"other"`. Any real output clears the retry mark.
 */
function failureMarks() {
  let retryNetwork = false;
  let lastModelStop = false;
  let lastQuota = /** @type {{ until: null } | null} */ (null);
  return {
    progress() {
      retryNetwork = false;
      lastModelStop = false;
    },
    /** @param {unknown} info @param {boolean} willRetry */
    onError(info, willRetry) {
      const modelStop = typeof info === 'string' && MODEL_STOPS.has(info);
      if (modelStop || (info && info !== 'other')) lastModelStop = modelStop;
      const quota = info === 'usageLimitExceeded' ? { until: null } : null;
      if (quota) lastQuota = quota;
      const directNetwork = isCodexNetworkError(info);
      if (directNetwork) retryNetwork = true;
      else if (!willRetry && info && info !== 'other') retryNetwork = false;
      const network = directNetwork || (!willRetry && retryNetwork && (!info || info === 'other'));
      return { ...(quota ? { quota } : {}), ...(network ? { network: true } : {}), ...(modelStop ? { modelStop: true } : {}) };
    },
    /** @param {unknown} info */
    onCompleted(info) {
      const modelStop = (typeof info === 'string' && MODEL_STOPS.has(info)) || (lastModelStop && (!info || info === 'other'));
      const quota = info === 'usageLimitExceeded' ? { until: null } : lastQuota;
      const network = isCodexNetworkError(info) || (retryNetwork && (!info || info === 'other'));
      return { ...(quota ? { quota } : {}), ...(network ? { network: true } : {}), ...(modelStop ? { modelStop: true } : {}) };
    },
  };
}

/**
 * The turn’s own notifications: its context, its start and end, its quota, and an error. Returns how the turn ended,
 * or null while it goes on.
 * @param {any} ctx @param {(e: any) => void} emit @param {string | undefined} method @param {any} p
 * @param {{ seen: { contextWindow: number | null, started: boolean }, marks: ReturnType<typeof failureMarks>, spent: (u: any, started: boolean) => any, key: string }} state
 * @returns {any}
 */
function turnNotice(ctx, emit, method, p, { seen, marks, spent, key }) {
  switch (method) {
    case 'thread/tokenUsage/updated': {
      const u = p.tokenUsage ?? p.token_usage;
      const last = u?.last ?? u?.total ?? {};
      const contextWindow = u?.modelContextWindow ?? u?.model_context_window ?? null;
      const tokens = spent(u, seen.started);
      if (tokens) ctx.usage?.({ key, tokens }); // Work’s count of the turn’s tokens (#2890)
      if (typeof contextWindow === 'number' && Number.isFinite(contextWindow) && contextWindow > 0) {
        const rounded = Math.round(contextWindow);
        if (rounded !== seen.contextWindow) {
          seen.contextWindow = rounded;
          ctx.reported?.({ contextWindow: rounded });
        }
      }
      emit({
        kind: 'context',
        percent: codexContextPercent(last.inputTokens ?? last.input_tokens ?? 0, contextWindow),
      });
      return null;
    }
    case 'turn/started':
      seen.started = true;
      emit({ kind: 'status', state: 'think' });
      return null;
    case 'turn/completed': {
      const status = p.turn?.status;
      if (p.turn?.model) ctx.reported?.({ model: p.turn.model, effort: p.turn.effort ?? codexEffortOf(ctx.persona) });
      if (p.turn?.id) ctx.checkpoint?.({ turnId: p.turn.id, threadId: ctx.state.codexThreadId });
      emit({ kind: 'turn_end', isError: status === 'failed' });
      // A failed turn’s TurnError, for its reason and structured marks when no error notification came before it (#425, #1924).
      return {
        completed: true,
        status,
        reason: typeof p.turn?.error?.message === 'string' ? p.turn.error.message : null,
        ...(status === 'failed' ? marks.onCompleted(p.turn?.error?.codexErrorInfo ?? null) : {}),
      };
    }
    case 'account/rateLimits/updated':
      emitQuota(emit, codexQuota(p.rateLimits)); // the quota’s usage, for the composer’s quota line (#442)
      return null;
    case 'error':
      // Out of quota (#442) or transport/network loss (#1924), read from codexErrorInfo.
      return { error: errorText(p), ...marks.onError(p.error?.codexErrorInfo ?? null, p.willRetry === true) };
    default:
      return null;
  }
}

/**
 * Reads app-server notifications into the harness-event contract (server/harness-events.mjs). io.lines: the harness’s
 * line reader, whose close ends the turn’s open messages; io.read: a file’s text,
 * for what a change replaced (codex-events.mjs).
 */
export function createCodexMapper(ctx, io = {}) {
  const emit = new HarnessEvents(ctx).event;
  const messages = messageStream(emit);
  const seen = { contextWindow: null, started: false };
  const marks = failureMarks();
  // This process’s tokens, under a key of its own: a turn can run more than one process (claude-stream.mjs).
  const spent = codexTurnTokens();
  const key = Math.random().toString(36).slice(2);
  const subagents = codexSubagents(emit, io);
  const push = (msg) => {
    const p = msg?.params ?? {};
    if (subagents.push(msg)) return null;
    switch (msg?.method) {
      case 'item/started':
        marks.progress();
        if (p.item?.type === 'contextCompaction') emit({ kind: 'status', step: 'Summarizing the conversation' });
        else itemStarted(emit, p.item);
        return null;
      case 'item/completed':
        marks.progress();
        // Codex says only that it compacted (recorded with codex-cli 0.167.0): no summary, and no count of the context
        // before or after, so the compaction carries none.
        if (p.item?.type === 'contextCompaction') emit({ kind: 'compaction', summary: 'Codex summarized the earlier conversation to make room.' });
        else if (p.item?.type === 'agentMessage') messages.completed(p.item);
        else itemCompleted(emit, p.item, io.read);
        return null;
      case 'item/agentMessage/delta':
        marks.progress();
        messages.delta(p);
        return null;
      case 'item/commandExecution/outputDelta':
        marks.progress();
        if (p.itemId) emit({ kind: 'tool_output', id: p.itemId, text: String(p.delta ?? '') });
        return null;
      default:
        return turnNotice(ctx, emit, msg?.method, p, { seen, marks, spent, key });
    }
  };
  const end = messages.end;
  if (ctx.signal instanceof EventTarget) ctx.signal.addEventListener('abort', end, { once: true }); // a turn’s; a test’s context may have none
  io.lines?.on('close', end);
  // A command its turn ends with still running goes on as a background job of the same id (codex-live.mjs).
  const background = (/** @type {string} */ id) => emit({ kind: 'tool_result', id, background: { job: id, named: true } });
  return { push, end, background, ofSubagent: subagents.has };
}
