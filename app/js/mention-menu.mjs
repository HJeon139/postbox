// The composer’s menu for @ (app/js/thread.mjs, mountComposer): the agents a mention can name, those in the
// conversation first, and @all for every agent here (#2261). The arrow keys move through it from the composer, and Enter or a click picks.

import { EVERY_AGENT } from '/shared/limits.mjs';
import { allIsFree } from '/shared/text.mjs';
import { mockMarker } from './agent-facts.mjs';
import { handles } from './agent-markdown.mjs';
import { S, sessionsOf } from './client.mjs';
import { agentsHere } from './composer-to.mjs';
import { h, icon } from './dom.mjs';
import { ringFor, stateWordOf } from './ring.mjs';

/**
 * The agents whose handle starts with what’s typed after the @, up to six, and @all, in a room of two or more. It’s
 * last, so Enter on a bare @ never wakes everyone, and first once it’s typed whole, before an @allison.
 * @param {string} threadId @param {string} query  lowercased
 */
export function agentsFor(threadId, query) {
  const members = new Set(sessionsOf(threadId).map((x) => x.personaId));
  const agents = Object.values(S().personas)
    // A temporary agent only where it is: no other conversation can wake it (#1614).
    .filter((p) => !p.retired && (!p.child || members.has(p.id)) && p.handle.toLowerCase().startsWith(query))
    .sort((a, b) => Number(members.has(b.id)) - Number(members.has(a.id)) || a.handle.localeCompare(b.handle))
    .slice(0, 6)
    .map((p) => ({ p, se: sessionsOf(threadId).find((x) => x.personaId === p.id) }));
  if (!EVERY_AGENT.startsWith(query) || !allIsFree(handles()) || agentsHere(threadId).length < 2) return agents;
  const everyone = { p: { handle: EVERY_AGENT }, everyone: true };
  return query === EVERY_AGENT ? [everyone, ...agents] : [...agents, everyone];
}

/** The menu for @: each agent with its ring, and whether it’s here or joins when woken, and @all. */
export function agentMenu(list, mention, pick) {
  return h(
    'div.menu.mention-menu',
    { role: 'listbox', id: 'mention-list', 'aria-label': 'Agents' },
    h('div.label', 'Wake an agent'),
    list.map(({ p, se, everyone }, i) => {
      const ring = se ? ringFor(se, 'sm') : h('pb-ring', { name: p.handle, state: 'idle', ctx: '0', size: 'sm' });
      const where = se ? `Here · ${stateWordOf(se).toLowerCase()}` : 'Not here · joins when woken';
      return h(
        'div.mi',
        {
          role: 'option',
          id: `mention-${i}`,
          'aria-selected': String(i === mention.index),
          class: i === mention.index ? 'active' : '',
          onmousedown: (e) => {
            e.preventDefault();
            pick({ p });
          },
        },
        everyone ? icon('agent') : ring,
        h('span.grow', p.handle, everyone ? null : mockMarker(se ?? p), h('span.d', everyone ? 'Every agent here' : where)),
        i === mention.index ? h('span.k', 'Enter') : null,
      );
    }),
  );
}
