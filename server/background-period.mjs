// Writes between turns (#2146; designs/architecture/background-processes.md, “Writes between turns”). When a turn in a
// live Claude Code process settles, the process opens a background period in that turn’s thread, `<turn id>:bg`. A
// write while no turn is open lands there, and the next turn in the process, or its exit, settles the period once.
// What needs a turn stays refused. A security boundary beside the token check (mcp.mjs): it decides what a caller
// already authenticated may write, never who the caller is.

import { periodId } from '../shared/background-period.mjs';
import { ASKING } from '../shared/catalog.mjs';
import { sameToken } from './helpers.mjs';

/** Why a call between turns that needs a turn didn’t run. */
export const NEEDS_TURN = 'This needs a turn; the job’s end wakes you, and you can ask then.';

/** Why a write between turns didn’t run when the thread it would land in is gone. */
export const THREAD_GONE = 'Your last turn’s thread is gone; the job’s end wakes you.';

/** Why a write between turns that waited didn’t land: the next turn settled its period, or the process exited or began
 * retiring, meanwhile (stoppedSince, review-change.mjs). */
export const PERIOD_ENDED = 'Nothing was changed: your next turn ended, or your process did, while this call waited. Call it again if it’s still needed.';

/**
 * What a call between turns may write: what shows or keeps work. Not a block that asks the person, nor ask_for_tool:
 * their need is decided by a running turn. Not open_topic, propose_agent or bring_to_conversation, which start a
 * conversation, ask for a teammate, or are offered only to a running turn. Nor anything not listed here. An
 * update_block that asks again is refused where update_block decides it does (block-written.mjs, written), and an
 * update_app whose new code would revise an open review where update_app runs (app-service.mjs, updateApp).
 */
const WRITES = new Set([
  'show_block',
  'update_block',
  'show_app',
  'update_app',
  'retire_app',
  'define_term',
  'react',
  'write_asset',
  'rename_asset',
  'delete_asset',
  'restore_asset',
  'schedule_wake',
  'cancel_wake',
]);

/**
 * The period a write between turns lands in, or why it can’t run. Reads run as in the first step, and never get here.
 * @param {any} rt @param {any} execution  the live process the call’s token is @param {string} name @param {any} args
 * @returns {{ period: { id: string, threadId: string, turnId: string } } | { refused: string }}
 */
export function periodFor(rt, execution, name, args) {
  if (!WRITES.has(name) || (name === 'show_block' && ASKING.has(args?.block?.type))) return { refused: NEEDS_TURN };
  const period = execution.period;
  if (!period) return { refused: NEEDS_TURN };
  if (!rt.store.pending.thread(period.threadId)) return { refused: THREAD_GONE };
  return { period };
}

/** The backend whose live process opens a period: Claude Code on this computer. A Codex app-server’s writes between
 * turns stay refused (background-processes.md, “Codex”). */
const OPENS_PERIOD = 'claude-code';

/**
 * A turn in a live process settled: it takes the period open before it, whose items its end records with its own
 * (turn.period, ledger.mjs recordPublishes), and a new period opens in its thread while a Claude Code process runs on.
 * Its thread is noted, where the exit stalls the steps held since (processGone). A turn whose message the process never
 * took didn’t run there, and leaves the period as it was.
 * @param {any} rt @param {any} turn @param {any} err
 */
export function settlePeriod(rt, turn, err) {
  const execution = rt.running.executionOf(turn.sessionId);
  if (!execution || !sameToken(execution.token, turn.token) || err?.notTaken) return;
  (execution.threads ??= new Set()).add(turn.threadId);
  turn.period = execution.period ?? null;
  endPeriod(turn.period);
  const opens = execution.outlived && !execution.retiring && execution.backend === OPENS_PERIOD;
  execution.period = opens ? { id: periodId(turn.id), threadId: turn.threadId, turnId: turn.id, abort: new AbortController() } : null;
}

/**
 * A period ends for the writes still waiting in it (stoppedSince, review-change.mjs): a turn took it, or its process
 * began retiring or exited (Running.retire and closeExecution). What it wrote before stays, to be recorded.
 * @param {any} period
 */
export function endPeriod(period) {
  period?.abort.abort();
}

/**
 * The process exited with a period no turn settled: what it showed is recorded as published under the turn whose
 * period it is, which has a ledger entry, as that turn’s own items are. A turn’s other end checks read its reply or
 * the blocks that ask, which a period has none of; its progress steps stall at the exit (processGone).
 * @param {any} rt @param {any} se @param {any} execution
 */
export function settleAtExit(rt, se, execution) {
  const period = execution.period;
  execution.period = null;
  if (!se || !period || !rt.store.pending.thread(period.threadId)) return;
  const work = { convId: rt.ledger.convOf(period.threadId), se: { id: se.id, handle: se.handle }, host: null };
  rt.ledger.recordPublishes({ id: period.turnId, threadId: period.threadId, work, period }, { own: false });
}
