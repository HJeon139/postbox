// What a Claude Code turn’s stdin carried: the text of the stream-json user messages the adapter wrote
// (server/adapters/claude-stdin.mjs, #1975), joined, for tests that check the words the CLI was given.

/** @param {string | Buffer | null} raw */
export function sentText(raw) {
  return String(raw ?? '')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => {
      const e = JSON.parse(l);
      if (e.type !== 'user') throw new Error(`Not a user message on stdin: ${l.slice(0, 80)}`);
      return e.message.content.map((/** @type {any} */ b) => b.text).join('');
    })
    .join('\n');
}
