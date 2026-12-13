// The composer’s menu for @ (app/js/thread.mjs, mountComposer): the agents a mention can name, those in the
// conversation first. The arrow keys move through it from the composer, and Enter or a click picks.

import { mockMarker } from './agent-facts.mjs';
import { S, sessionsOf } from './client.mjs';
import { h } from './dom.mjs';
import { ringFor, stateWordOf } from './ring.mjs';

/** The agents whose handle starts with what’s typed after the @, up to six. @param {string} threadId @param {string} query  lowercased */
export function agentsFor(threadId, query) {
  const members = new Set(sessionsOf(threadId).map((x) => x.personaId));
  return Object.values(S().personas)
    .filter((p) => !p.retired && p.handle.toLowerCase().startsWith(query))
    .sort((a, b) => members.has(b.id) - members.has(a.id) || a.handle.localeCompare(b.handle))
    .slice(0, 6)
    .map((p) => ({ p, se: sessionsOf(threadId).find((x) => x.personaId === p.id) }));
}

/** The menu for @: each agent with its ring, and whether it’s here or joins when woken. */
export function agentMenu(list, mention, pick) {
  return h(
    'div.menu.mention-menu',
    { role: 'listbox', id: 'mention-list', 'aria-label': 'Agents' },
    h('div.label', 'Wake an agent'),
    list.map(({ p, se }, i) => {
      const ring = se ? ringFor(se, 'sm') : h('pb-ring', { name: p.handle, state: 'idle', ctx: '0', size: 'sm' });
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
        ring,
        h('span.grow', p.handle, mockMarker(se ?? p), h('span.d', se ? `Here · ${stateWordOf(se).toLowerCase()}` : 'Not here · joins when woken')),
        i === mention.index ? h('span.k', 'Enter') : null,
      );
    }),
  );
}
