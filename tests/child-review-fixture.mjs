// A room whose review’s author started a temporary agent (#2417, designs/architecture/child-sessions.md, “Its parent’s
// reviews”): the room of tests/review-updates-fixture.mjs, with @perf then started by @author, for the tests of what a
// temporary agent does to the review of the agent that started it.
import { room } from './review-updates-fixture.mjs';

/** The room, with @perf then started by @author as a temporary agent. @param {ReturnType<typeof room>} s */
export function adopted(s) {
  const { store } = s.rt;
  store.emit('persona', { ...store.pending.persona(s.perf.personaId), child: { by: s.author.id, parent: s.author.personaId } });
  const as = (/** @type {any} */ se, /** @type {any} */ block) => s.rt.toolsFor(se.id).update_block({ block });
  return { ...s, as };
}

/** The room, with @perf started by @author as a temporary agent. @param {any[]} threads */
export const withChild = (threads) => adopted(room(threads));
