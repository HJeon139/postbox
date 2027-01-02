// A changed role or instruction must replace the guide a resumed Claude Code session started with (#2320), which a claude
// too old for --system-prompt-snapshot off keeps (claude-code-args.mjs, FRESH_PROMPT).

/** @param {any} persona */
export const guideRevision = (persona) => (Number.isSafeInteger(persona?.guideRevision) && persona.guideRevision >= 0 ? persona.guideRevision : 0);

/** The revision to store with a persona edit, or no change if neither guide field changed. @param {any} before @param {any} after */
export function changedGuideRevision(before, after) {
  if ((before.description ?? '') === (after.description ?? '') && (before.instructions ?? '') === (after.instructions ?? '')) return {};
  return { guideRevision: guideRevision(before) + 1 };
}

/**
 * The message for a resumed session whose persona changed. Zero is the baseline for sessions created before this
 * revision existed; a fresh session gets its current role and instructions in its system prompt instead. A slash
 * command gets none: it runs only when the prompt starts with it (#67), so the change waits for the next turn.
 * @param {any} persona @param {any} state @param {any} message @param {{ fork?: boolean }} [o]
 */
export function personaGuideUpdate(persona, state, message, { fork = false } = {}) {
  if (message.slash) return '';
  const revision = guideRevision(persona);
  const previous = Number.isSafeInteger(state.claudeGuideRevision) ? state.claudeGuideRevision : 0;
  if ((!state.claudeSessionId && !fork) || (!fork && previous === revision) || (fork && revision === 0)) return '';
  return `[Postbox] Your role and instructions have changed. These replace the role and instructions you were given earlier:\n\nYour role: ${persona.description || '(none)'}\n\nThe person’s instructions for you:\n${persona.instructions || '(none)'}\n\n`;
}

/** Save only after a turn that could carry the change has completed, so anything else retries it. @param {any} ctx @param {any} message */
export function saveGuideRevision(ctx, message) {
  if (message.slash) return;
  const revision = guideRevision(ctx.persona);
  if ((ctx.state.claudeGuideRevision ?? 0) === revision) return;
  ctx.state.claudeGuideRevision = revision;
  ctx.saveState({ claudeGuideRevision: revision });
}
