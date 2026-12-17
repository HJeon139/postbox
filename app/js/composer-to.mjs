// Who a message from the composer goes to, as sendMessage decides it (server/runtime.mjs), for the composer’s hint: a
// message wakes the agents it @-mentions, and only them (#107); one that @-mentions no one goes to the next speaker,
// and one that names an agent without its @ may not reach it (#134).

import { EVERY_AGENT } from '/shared/limits.mjs';
import { allIsFree, clip, namesAll, parseMentions, unaddressed } from '/shared/text.mjs';
import { mockMarker } from './agent-facts.mjs';
import { handles } from './agent-markdown.mjs';
import { S, sessionsOf } from './client.mjs';
import { h } from './dom.mjs';
import { say } from './ui.mjs';

/**
 * Who answers a message that @-mentions no one: in a conversation, the agent that spoke last, else its first; in a
 * topic or side thread, the agent that spoke last there, else the one it started with (threadPersona,
 * server/side-threads.mjs), from its session in the conversation. last: it spoke last. Null when there’s no one.
 * @param {string} threadId @returns {{ handle: string, agent: any, last: boolean } | null}
 */
export function nextSpeaker(threadId) {
  const t = S().threads[threadId];
  if (!t) return null;
  const last = S().sessions[t.lastSpeaker];
  if (t.kind === 'topic' || t.kind === 'side') {
    const handle = last?.handle ?? t.woke ?? t.pair?.split('|')[1] ?? S().sessions[t.members?.[0]]?.handle;
    const agent = sessionsOf(t.parentId).find((x) => x.handle === handle) ?? Object.values(S().personas).find((p) => p.handle === handle);
    return handle ? { handle, agent, last: !!last } : null;
  }
  const members = sessionsOf(threadId).filter((x) => !x.retiredFork);
  const se = members.find((x) => x.id === t.lastSpeaker) ?? members[0];
  return se ? { handle: se.handle, agent: se, last: se === last } : null;
}

/** The agents @all names in a thread: those of its conversation, not retired and not temporary (agentsHere, server/room-mentions.mjs). @param {string} threadId */
export function agentsHere(threadId) {
  const t = S().threads[threadId];
  const here = sessionsOf(t?.kind === 'topic' || t?.kind === 'side' ? t.parentId : threadId).filter((x) => !x.retiredFork);
  return here
    .map((x) => S().personas[x.personaId])
    .filter((p) => p && !p.retired && !p.child)
    .map((p) => p.handle);
}

/** Whom a draft wakes: the agents it names, each once, with @all as every agent here (#2261). */
function wakesOf(threadId, draft) {
  const named = parseMentions(draft, handles());
  return namesAll(draft, handles()) ? [...new Set([...named, ...agentsHere(threadId)])] : named;
}

/** The agent a draft names without its @ (“critic: …”), when the message wouldn’t reach it: the UAT tester’s rule. */
const named = (threadId, draft) => unaddressed(draft, handles(), { lastSpeaker: nextSpeaker(threadId)?.handle ?? null })[0] ?? null;

/** Handles as the hint lists them. @param {string[]} hs */
const listed = (hs) => hs.flatMap((x, i) => [i ? ', ' : '', h('b', x)]);

/** What the address part of the hint depends on, so the composer repaints it only when that changes as you type. */
export const addressSig = (threadId, draft) => JSON.stringify([wakesOf(threadId, draft), named(threadId, draft)]);

/**
 * The hint’s first part. A draft that @-mentions agents: “Wakes critic, not researcher (last speaker)”, since the
 * agent it would otherwise go to isn’t woken, and reads it at its next turn (#107). Otherwise “Did you mean @critic?”,
 * a button that adds the @, when the draft opens with an agent’s name and “:” or “,”; then “Replying to researcher”,
 * in a room or a topic or side thread. It names no count of agent wakes: the chain’s cap is a loop guard, not a
 * number for the person to watch (#1623).
 * @param {string} threadId @param {string} draft @param {{ room: boolean, addAt: () => void }} opts
 */
export function addressLine(threadId, draft, { room, addAt }) {
  const next = nextSpeaker(threadId);
  const wakes = wakesOf(threadId, draft);
  if (wakes.length) {
    const not = next && !wakes.includes(next.handle) ? [', not ', h('b', next.handle), next.last ? ' (last speaker)' : ''] : [];
    return [h('span.wakes', 'Wakes ', listed(wakes), ...not)];
  }
  const name = named(threadId, draft);
  return [
    name ? h('button.btn.sm.ghost.did-you-mean', { type: 'button', onclick: addAt }, 'Did you mean ', h('b', `@${name}`), '?') : null,
    room && next ? h('span', 'Replying to ', h('b', next.handle), mockMarker(next.agent), next.last ? ' (last speaker)' : '') : null,
  ];
}

/**
 * Which hint the line under the composer shows for a / or ! line (#67), or '' for none.
 * @param {string} line  the draft, without leading space
 * @param {{ offline: boolean, commands: boolean, slashTarget: any, resolved: (line: string) => any }} at
 *   commands: whether this composer runs commands; slashTarget: the skill the / menu picked; resolved: resolveCommand
 * @returns {'' | 'no-shell' | 'shell' | 'skill' | 'command'}
 */
export function hintMode(line, { offline, commands, slashTarget, resolved }) {
  if (offline) return '';
  // ! outside a conversation’s own composer would go to the agent as plain text: say so before it’s sent (#104).
  if (!commands) return line.startsWith('!') ? 'no-shell' : '';
  if (line.startsWith('!')) return 'shell';
  if (slashTarget && line.startsWith(`/${slashTarget.name}`)) return 'skill';
  const r = resolved(line);
  // A command aimed at one agent, a line that goes as a message, an argument Postbox’s own command drops, or an
  // agent’s command named like one of Postbox’s (#546).
  return r?.named || r?.missing || r?.dropped || r?.shadows ? 'command' : '';
}

/**
 * What Enter runs and for whom: a skill picked from the / menu (#67), or a command aimed at one agent with
 * `@handle /name` (#405); or, when that agent offers no such command or isn’t here, that the line goes as a message.
 * @param {any} r  resolveCommand’s answer (shared/slash-line.mjs), or { name, hint, named } for a picked skill
 * @param {string} threadId
 */
export function commandHint(r, threadId) {
  if (r?.missing === 'agent') {
    const everyone = r.handle.toLowerCase() === EVERY_AGENT && allIsFree(handles()) ? agentsHere(threadId) : [];
    if (everyone.length) return h('span', 'A command runs for one agent, so Enter sends this to ', listed(everyone), ' as a message');
    const next = nextSpeaker(threadId);
    return h('span', 'No agent ', h('b', `@${r.handle}`), ' here, so Enter sends this', next ? [' to ', h('b', next.handle)] : null, ' as a message');
  }
  // Postbox’s own command doesn’t take what was typed after it: Enter runs it without that, or sends nothing (#546).
  if (r?.dropped) {
    const own = h('span.mono', `/${r.name}`);
    // Cut, so a paragraph pasted after the command isn’t echoed whole.
    const typed = h('span.mono', `“${clip(r.dropped, 40)}”`);
    // With files, a command can’t go either, so both are what to remove (#546).
    const also = r.files ? ' and the attached files' : '';
    if (r.refused) return h('span', own, ' takes no argument here, so Enter sends nothing. Remove ', typed, also, ' to run it');
    const forWho = r.se ? [' for ', h('b', r.se.handle)] : null;
    return h('span', own, ' takes no argument here, so Enter runs it', forWho, ' without ', typed);
  }
  if (!r?.named && !r?.shadows) return null;
  const who = h('b', (r.named ?? r.se).handle);
  if (r.missing) return h('span', who, ' has no ', h('span.mono', `/${r.name}`), ' skill or command, so Enter sends this to it as a message');
  const hint = r.hint ? [' ', h('span.mono.dim', r.hint)] : null;
  return h('span', 'Enter runs ', h('span.mono', `/${r.name}`), hint, r.own ? ' for ' : ' as ', who, r.own ? '' : '’s turn');
}

/**
 * What Enter does with a refused line (#546): sends nothing, and says the hint’s words to a screen reader, which reads
 * the line under the composer only when asked. Resolves false, so the draft stays.
 * @param {any} r  resolveCommand’s refused answer @param {string} threadId
 */
export const refusal = (r, threadId) => async () => {
  say(commandHint(r, threadId)?.textContent ?? '');
  return false;
};

/**
 * The composer’s placeholder: a topic thread’s reply, a side thread to join, or whom a message goes to. A conversation’s
 * adds the help that doesn’t change as you type, where it fits on the box’s line (#1437); a thread’s note goes on the
 * line under its box instead, since a thread panel is narrow.
 * @param {{ topic: boolean, side: boolean, members: any[], last: any, fits: (text: string) => boolean }} where
 */
export function placeholderFor({ topic, side, members, last, fits }) {
  if (topic) return 'Reply in thread';
  if (side) return 'Join this side thread…';
  const to = `${members.length > 1 ? 'Reply to' : 'Message'} ${(last ?? members[0])?.handle ?? 'an agent'}`;
  const help = `${to} · @ to wake an agent, / for commands, ! to run`;
  return fits(help) ? help : to;
}
