// Claude Code’s cross-session messaging (from 2.1.224, the docs’ cross-session messaging page): each session binds a
// socket, and any process running as the person can write a message into its turn there, past the room (#2056).
// Postbox delivers its own turns through the room and never through that socket, so every session it starts refuses
// what arrives on it. Here, in shared/, so a host’s daemon applies it to what it starts too.

/**
 * Settings for every Claude Code session Postbox starts, passed in --settings. `refuse` drops each message from another
 * session, from a process with no token and from the session’s own children alike: the per-message default, which lets
 * a session’s own children through, applies only when no value is set. From the --settings flag it holds over the
 * person’s user settings; only managed settings rank above it.
 */
export const REFUSE_OTHER_SESSIONS = Object.freeze({ crossSessionInbound: 'refuse' });

/** What a Claude Code session exports to its hooks and commands so they can write into its turn as its own child. */
export const SESSION_CREDENTIALS = Object.freeze(['CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN']);

/**
 * Drops a Claude Code session's messaging socket and token from `env`. Postbox started from such a session holds them,
 * and every agent it starts inherits its environment, so an agent's command could otherwise write into the person's own
 * session, past the room (#2056). Postbox never writes there itself.
 * @param {NodeJS.ProcessEnv} [env]
 */
export function dropSessionCredentials(env = process.env) {
  for (const key of SESSION_CREDENTIALS) delete env[key];
}
