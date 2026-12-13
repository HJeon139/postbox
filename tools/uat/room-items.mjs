// The items under test for the room checks (tools/uat/room-checks.mjs): every item in the conversations and topic
// threads under test, each with its thread.

import { parseMentions } from '../../shared/text.mjs';

/** Every item in the threads under test, each with its threadId. @param {any} facts */
export const itemsOf = (facts) => facts.threads.flatMap((t) => (facts.state.items[t] ?? []).map((it) => ({ ...it, threadId: t })));

/**
 * The agents a message addresses: those it names among `handles`, and, for one that says @all, those Postbox kept it
 * went to (#2261), since who was in the room then isn’t who is in it when the run is read.
 * @param {any} it  a message @param {string[]} handles @returns {string[]}
 */
export const addressees = (it, handles) => [...new Set([...parseMentions(it.text, handles), ...(it.toAll ? (it.to ?? []) : [])])];
