// A Codex turn that ends with its own command still running (#2412): for an agent that waits (ctx.lateCommands), the
// turn’s end is held back until the command ends, for up to QUIET.backgroundMax, and what it printed goes to its next
// turn (designs/architecture/child-sessions.md, “A command of its own can outlast its turn”).

import { isSubagentTurn, runningCommands } from '../../shared/codex-turns.mjs';
import { QUIET } from '../../shared/limits.mjs';
import { unwrapShell } from './work-calls.mjs';

/**
 * @param {{ status: (s: any) => void, lateCommands?: import('../child-command.mjs').LateCommands }} ctx
 * @param {(msg: any) => void} take  what reads each message, in the order the turn’s end should come
 */
export function lateCommands(ctx, take) {
  const commands = runningCommands();
  /** @type {any} the turn’s end, held back */
  let held = null;
  /** @type {any} */
  let timer;
  const left = () => commands.of(held.params.turn.id);
  const told = (/** @type {any} */ item) => ({ id: item.id, command: unwrapShell(item.command) });
  const release = () => {
    clearTimeout(timer);
    const end = held;
    held = null;
    take(end);
  };
  const giveUp = () => {
    for (const item of left()) ctx.lateCommands?.ended({ ...told(item), stopped: true });
    release();
  };
  return {
    /** Reads a message, or holds it back. @param {any} msg */
    read(msg) {
      const running = held ? left().length : 0;
      commands.read(msg);
      const { turn, item } = msg?.params ?? {};
      if (ctx.lateCommands && msg?.method === 'turn/completed' && turn?.status === 'completed' && !isSubagentTurn(msg.params) && commands.of(turn.id).length) {
        held = msg;
        timer = setTimeout(giveUp, QUIET.backgroundMax);
        ctx.lateCommands.waits();
        ctx.status({ state: 'tool', currentStep: 'Waiting for its command to end' });
        return;
      }
      take(msg);
      if (!held || left().length === running) return;
      ctx.lateCommands?.ended({ ...told(item), exitCode: item.exitCode ?? null, output: String(item.aggregatedOutput ?? '') });
      if (!left().length) release();
    },
    /** The turn is over some other way: a Stop, or the app-server’s end. */
    close: () => clearTimeout(timer),
  };
}
