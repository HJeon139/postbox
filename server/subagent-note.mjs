// An agent that used a subagent of its harness’s own hears, at its next turn, to use a temporary agent instead (#2413; the
// owner, 16 December 2026: “stronger wording, warn when subagent is used”). Nothing is turned off. One note at a time, for
// agents the person keeps: a temporary one is already in a session of its own, so what it uses holds no one up.

const NOTE =
  'You used a subagent of your own in your last turn. Use start_agent for such work instead: messages to you may wait until a subagent ends, and nobody can talk to it.';

/** @param {any} rt */
export function listenSubagents(rt) {
  rt.bus.on('turn.ended', (/** @type {any} */ { turn, se }) => {
    const used = turn.steps?.some((/** @type {any} */ s) => s.kind === 'agent' && !s.who);
    if (!used || rt.store.pending.persona(se.personaId)?.child) return;
    if (rt.store.pending.session(se.id)?.context?.some((/** @type {string} */ c) => c.includes(NOTE))) return;
    rt.sessions.tell(se.id, NOTE);
  });
}
