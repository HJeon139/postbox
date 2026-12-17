// A Codex turn that ends with its own command still running (#2412). Postbox stops the app-server as a turn ends, which stops
// the command, so a temporary agent started to run one long command left with “still running” and no result. For an agent
// that waits (ctx.lateCommands, which the runtime gives a temporary one), the turn’s end is held back until the command has
// ended, at no cost in tokens, and what it printed is handed over for the agent’s next turn: Codex tells its client how
// the command ended, and not the model. It waits as long as a host turn may for a background task (QUIET.backgroundMax), since a whole browser run or a
// large build can take that long, and one that never ends, such as a server, mustn’t hold its agent for good.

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
