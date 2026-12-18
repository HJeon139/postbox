// Whether agy’s own Auto ran a turn (#2502). Auto needs agy’s terminal sandbox and an account Google offers it to
// (https://antigravity.google/docs/cli/modes); where it isn’t, `agy -p --mode auto` “prints a warning and continues in
// default mode” (https://antigravity.google/docs/cli/headless), which refuses every call it would ask about. Postbox adds
// no card for those, as in Auto it adds none of its own: it reads the warning as the run ends and says in the turn what
// happened and what runs them.

/** agy 1.6.1’s warning: “warning: --mode auto is not available for this account; continuing in the default mode.” */
const UNAVAILABLE = /--mode auto is not available\b/;

/** Whether a run’s stderr says agy ran Auto as its default mode. @param {string} stderr */
export const autoUnavailable = (stderr) => UNAVAILABLE.test(String(stderr ?? ''));

/**
 * Reads a finished run’s stderr, and where an Auto turn ran as agy’s default mode, says so in the turn.
 * @param {any} ctx @param {any} persona @param {string} stderr
 */
export function noteAutoMode(ctx, persona, stderr) {
  if (persona?.permissionMode !== 'auto' || !autoUnavailable(stderr)) return;
  ctx.activity?.({
    id: 'postbox-agy-auto-unavailable',
    label: 'Antigravity’s Auto mode isn’t available here',
    state: 'failed',
    ms: 0,
    detail:
      'agy said --mode auto isn’t available for this account: it needs agy’s terminal sandbox, and an account Google offers it to. So this turn ran in agy’s default mode, which refused each call it would have asked about. Run everything runs them, and Postbox still holds this agent’s Tools there.',
  });
}
