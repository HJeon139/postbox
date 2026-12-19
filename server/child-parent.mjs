// Whether a message to a temporary agent is from the agent that started it (#1614, designs/architecture/child-sessions.md,
// “When its task is done”): its task, or a later word from its parent, as when a mention woke it while it waited for a
// place. Its result reaches that agent by itself, so neither tells it to @-mention its parent (#2477's review).

/**
 * The marks a message given to an agent carries: `task` for a temporary agent’s task, `parent` for another message from
 * the agent that started it, or none. @param {any} rt @param {{ source: string, sessionId: string, from?: string }} e
 * @returns {{ task?: true, parent?: true }}
 */
export function fromParent(rt, e) {
  if (e.source === 'task') return { task: true };
  const child = rt.store.pending.persona(rt.store.pending.session(e.sessionId)?.personaId)?.child;
  return child && rt.store.pending.session(child.by)?.handle === e.from ? { parent: true } : {};
}
