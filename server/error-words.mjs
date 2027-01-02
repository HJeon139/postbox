// What an agent is told of an error (#732): Postbox’s own words, and a Node error only by its code. A Node error’s
// message can name a path, a temporary folder or a command line on this computer, so it stays in the server’s log.

/**
 * A Node error’s code, such as ENOENT or EACCES, or null for an error that has none, or whose code isn’t one.
 * @param {unknown} e @returns {string | null}
 */
export function codeOf(e) {
  const code = /** @type {any} */ (e)?.code;
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(code) ? code : null;
}

/**
 * An error whose message Postbox wrote for agents, marked as httpError’s are (userMessage), so a tool’s answer passes it
 * on as it is (wordsFor). @param {string} message @param {string | null} [code]  a Node error’s code, kept for callers that branch on it
 */
export function agentError(message, code = null) {
  return Object.assign(new Error(message), { userMessage: message, ...(code ? { code } : {}) });
}

/**
 * What failed, in Postbox’s words, with the error’s code, and what to do next: “Postbox couldn’t save the file: EACCES.”
 * @param {string} failed  what didn’t happen, without its period @param {unknown} e @param {string} [next]  what to do next
 */
export function failedWith(failed, e, next = '') {
  const code = codeOf(e);
  return `${failed}${code ? `: ${code}` : ''}.${next ? ` ${next}` : ''}`;
}

/**
 * The text an agent gets for an error: the words Postbox wrote for it (httpError’s, agentError’s), else what failed and
 * the error’s code (failedWith). @param {unknown} e @param {string} failed @param {string} [next]
 */
export function wordsFor(e, failed, next = '') {
  const own = /** @type {any} */ (e)?.userMessage;
  return typeof own === 'string' && own.trim() ? own : failedWith(failed, e, next);
}

/**
 * Why a harness’s CLI didn’t start, for a turn or a try. Node’s own error (a syscall’s, or an ERR_ code), which can name
 * the CLI’s place on this computer, is said by its code, with what to do next; one a host’s link gave, in Postbox’s
 * words, is said as it is.
 * @param {string} name  the harness’s, as a sentence starts with it @param {unknown} e  the spawn’s error
 * @param {string | null} [binVar]  the setting that names another CLI
 */
export function startFailed(name, e, binVar = null) {
  const err = /** @type {any} */ (e);
  const nodes = typeof err?.syscall === 'string' || /^ERR_/.test(codeOf(e) ?? '');
  if (!nodes && typeof err?.message === 'string') return `${name} couldn’t start: ${err.userMessage ?? err.message}`;
  return failedWith(`${name} couldn’t start`, e, `Check that it’s installed and that you can run it${binVar ? `, or set ${binVar}` : ''}.`);
}

/**
 * A tool call’s answer when the call threw (server/mcp.mjs and its host twin, server/remote/turns-tools.mjs): the words
 * Postbox wrote for agents as they are, else the error by its code, so a Node call under a tool can’t reach an agent in
 * Node’s words. The server’s log keeps the error. @param {string} tool @param {unknown} e
 */
export function toolFailed(tool, e) {
  const own = /** @type {any} */ (e)?.userMessage;
  if (typeof own === 'string' && own.trim()) return own;
  console.error(`The ${tool} call failed:`, e);
  return failedWith(`Postbox couldn’t finish ${tool}`, e, 'The server’s log has why; check what the call changed before you call it again.');
}
