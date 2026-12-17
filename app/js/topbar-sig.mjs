// What the top bar draws from the state (#986), so main.mjs rebuilds the bar only when one of those changes: any
// conversation’s event used to rebuild it, and fitting the new bar laid out the whole page. topbarSig reads exactly
// what topbar() (shell.mjs) reads for the bar it draws; a part the bar comes to show has to join it here, or the bar
// goes stale (tests/browser/topbar-cost.spec.mjs changes each part in turn). It covers only what the bar draws: the
// bar’s handlers read the state when they run (the places menu, the conversation’s menu, the rail toggle).

import { childOf } from './child-agents.mjs';
import { needsYou, S } from './client.mjs';

/**
 * A conversation’s agents that are here: in the state, and not a retired fork (#228). A stored conversation with no
 * list of members has none, as sessionsOf reads it: the top bar’s read of it stopped the page from loading (#2094).
 * A temporary agent (#1614) isn’t counted: the view is drawn again when these change, and one that came or went took
 * the thread you had open with it, though only the Agents section shows it.
 */
export const liveMembers = (t) => (t.members ?? []).filter((id) => S().sessions[id] && !S().sessions[id].retiredFork && !childOf(S().sessions[id])).join(',');

/**
 * What the top bar shows for the view it’s drawn for, as one string.
 * @param {{ title?: string, threadId?: string | null, projectId?: string | null }} view  topbar()’s own arguments
 */
export function topbarSig({ title = '', threadId = null, projectId = null }) {
  const t = threadId ? S().threads[threadId] : null;
  const pid = t?.projectId ?? projectId;
  const parts = [title, t ? liveMembers(t) : '', pid, pid ? S().projects[pid]?.name : '', needsYou().length];
  return JSON.stringify(parts);
}
