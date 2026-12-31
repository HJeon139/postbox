// The commands a Codex turn ended without its agent hearing of (#1614): one that ended after the model’s last request of
// the turn went out. Codex tells the model at its next request, and there’s none, so its end would wake no one
// (codex-live.mjs). Codex sends its token count as each next request goes out, and once more after the last answer, so
// what ended after the count before that one is what the model never heard of (recorded with codex-cli 0.179.0:
// tests/fixtures/codex-app-server/ended-unheard.jsonl).

export function unheardCommands() {
  /** By turn: how many counts came, and what ended before and after the last. @type {Map<string, { counts: number, before: any[], since: any[] }>} */
  const turns = new Map();
  const of = (/** @type {string} */ id) => turns.get(id) ?? { counts: 0, before: [], since: [] };
  return {
    /** Reads a notification. @param {any} msg */
    read(msg) {
      const { item, turnId } = msg?.params ?? {};
      if (!turnId) return;
      const t = of(turnId);
      if (msg.method === 'thread/tokenUsage/updated') turns.set(turnId, { counts: t.counts + 1, before: t.since, since: [] });
      else if (msg.method === 'item/completed' && item?.type === 'commandExecution') turns.set(turnId, { ...t, since: [...t.since, item] });
    },
    /** Those of a turn that has just ended. None without a count for each request, where it can’t be told. @param {string} turnId @returns {any[]} */
    take(turnId) {
      const { counts, before, since } = of(turnId);
      turns.clear();
      return counts > 1 ? [...before, ...since] : [];
    },
  };
}
