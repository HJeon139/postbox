// Which turn a Codex app-server notification is about. One app-server runs the agent’s turn and its subagents’, each a
// thread with turns of its own, and sends them all on one stream (recorded: tests/fixtures/codex-app-server/subagent.jsonl,
// codex-cli 0.174.0). Read by Postbox (server/adapters/codex.mjs) and by a host’s daemon (server/remote/host/broker-codex.mjs).

/**
 * Whether a turn/started or turn/completed is a subagent’s: its turn names the agent’s as its root. The agent’s own names
 * itself, and a Codex from before subagents names none.
 * @param {any} params
 */
export const isSubagentTurn = (params) => typeof params?.turn?.rootTurnId === 'string' && params.turn.rootTurnId !== params.turn.id;
