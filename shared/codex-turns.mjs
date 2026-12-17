// Which turn a Codex app-server notification is about. One app-server runs the agent’s turn and its subagents’, each a
// thread with turns of its own, and sends them all on one stream (recorded: tests/fixtures/codex-app-server/subagent.jsonl,
// codex-cli 0.174.0). Read by Postbox (server/adapters/codex.mjs) and by a host’s daemon (server/remote/host/broker-codex.mjs).

/**
 * Whether a turn/started or turn/completed is a subagent’s: its turn names the agent’s as its root. The agent’s own names
 * itself, and a Codex from before subagents names none.
 * @param {any} params
 */
export const isSubagentTurn = (params) => typeof params?.turn?.rootTurnId === 'string' && params.turn.rootTurnId !== params.turn.id;

/**
 * How long a command may run on after the turn that started it, where its agent waits for it (#2412): long enough for a
 * project’s whole check, and short enough that one which never ends, such as a server, holds no one for good.
 */
export const LATE_COMMAND_MS = 15 * 60_000;

/**
 * The commands running in an app-server, by the turn that started each. Codex can end a turn with a command still running:
 * it goes on with the thread, and its end comes when it has one, with no turn running (recorded:
 * tests/fixtures/codex-app-server/late-command.jsonl, codex-cli 0.174.0).
 */
export function runningCommands() {
  /** @type {Map<string, { turnId: string | undefined, item: any }>} */
  const open = new Map();
  return {
    /** Reads a notification. @param {any} msg */
    read(msg) {
      const { item, turnId } = msg?.params ?? {};
      if (item?.type !== 'commandExecution' || !item.id) return;
      if (msg.method === 'item/started') open.set(item.id, { turnId, item });
      else if (msg.method === 'item/completed') open.delete(item.id);
    },
    /** Those a turn started that still run. @param {string | undefined} turnId @returns {any[]} */
    of: (turnId) => [...open.values()].flatMap((c) => (c.turnId === turnId ? [c.item] : [])),
  };
}
