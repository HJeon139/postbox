// The one hook for whatever ends a hold on a temporary agent with no turn of its own ending (#2548; designs/architecture/
// child-sessions.md, “When its task is done”). A child whose turn failed while something held it, a job on its host, a
// quota mark, a retry’s wait, a reattach or a card of its own, closes once that hold ends, and its parent hears why: with
// nothing checking it again, it stayed, and its parent was never told. It’s an event, so a place where a hold ends needn’t
// import the close (child-close.mjs, listenChildren, settles it).

/** The bus event a hold’s end sends. */
export const HOLD_ENDED = 'child.hold-ended';

/** Something that may have held an agent ended: a child is checked again, as at its turn’s end. @param {any} rt @param {string} sessionId */
export const recheckChild = (rt, sessionId) => rt.bus.emit(HOLD_ENDED, { sessionId });
