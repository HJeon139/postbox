// One pass of the start over what’s stored, kept apart from the rest (#2094). At each start Postbox walks every stored
// session, item and schedule to settle what the last run left (server/index.mjs). A stored record in a shape a pass
// doesn’t expect, such as what a crash or an older Postbox left (#2091), threw there, and with nothing between one
// record and the start, Postbox didn’t start at all: every conversation was out of reach for one record.

/**
 * Runs a pass. One that throws is logged with what it was doing, and the start goes on: what that pass hadn’t reached
 * stays as the last run left it, which the log says, and every conversation opens.
 * @param {string} what  what the pass does, as the log says it  @param {() => void} pass
 */
export function startupPass(what, pass) {
  try {
    pass();
  } catch (e) {
    const reason = e instanceof Error ? e.stack : String(e);
    console.error(
      `Postbox started, but stopped partway through ${what}: something stored isn’t in the shape it expects. Please report it, with this:\n${reason}`,
    );
  }
}
