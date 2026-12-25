// Postbox’s own MCP server failing to start for a turn (#1161, #1162; #489 for Kiro). Claude Code, Codex and Kiro
// each report it their own way (claude-init.mjs, codex-thread.mjs, kiro-display-error.mjs), and the person sees a
// failed step that says so. The agent hears of it at its next turn that runs, at least once, since it had no way to
// tell anyone.

const STEP = { id: 'postbox-tools-down', label: 'Postbox’s tools didn’t load', state: 'failed', ms: 0 };

/**
 * A failed step, and a note saved for the next turn.
 * @param {any} ctx @param {string} detail  what happened, for the person
 * @param {{ ran?: boolean }} [o]  ran: the turn went on without the tools (else it didn’t run)
 */
export function toolsDown(ctx, detail, { ran = true } = {}) {
  ctx.activity?.({ ...STEP, detail });
  ctx.saveState?.({ postboxToolsDown: ran ? 'ran' : 'refused' });
}

const NOTE = {
  ran: '[Postbox] In your last turn, Postbox’s tool server didn’t start, so you had none of Postbox’s tools, and nothing you meant to show, send or read through them happened. Postbox starts the server again for this turn: if you meant to use one of its tools, do it now.\n\n',
  refused:
    '[Postbox] In your last turn, Postbox’s tool server didn’t start, so the turn didn’t run and you never got its message: read_conversation has it. Postbox starts the server again for this turn.\n\n',
};

/**
 * The note for this turn when Postbox’s tools didn’t load last turn, or ''. The runtime adds it to the turn’s notices
 * and clears it; a turn that failed or was stopped before it left a reply part or step gives it back (toolsDownLost).
 * @param {any} se  the session @param {any} message
 */
export function toolsDownNote(se, message) {
  // A command is the whole prompt, since Claude Code runs it only when the prompt is /name and its arguments (#67), and
  // a re-attached turn sends the agent nothing (#120): the note waits for the next turn that can carry it.
  if (message.slash || typeof message.attach === 'string') return '';
  const down = se?.backendState?.postboxToolsDown;
  if (!down) return '';
  return (down === 'refused' ? NOTE.refused : NOTE.ran).trim();
}

/**
 * Gives a note back to the session when the turn that took it failed or was stopped before it reached the agent, which
 * never got it: a CLI that couldn’t start, or one stopped before it said anything (#1171). The caller decides that; a
 * turn that ran and then failed told the agent, and isn’t told again. Only when nothing has set a note since, so a
 * newer one stands.
 * @param {any} se  the session as stored now @param {string | null | undefined} took  what the turn took
 * @param {(patch: object) => void} save  saves to the session’s backend state
 */
export function toolsDownLost(se, took, save) {
  if (took && !se?.backendState?.postboxToolsDown) save({ postboxToolsDown: took });
}
