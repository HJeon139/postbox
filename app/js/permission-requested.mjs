import { api } from './client.mjs';
import { h } from './dom.mjs';
import { checkField } from './hosts-parts.mjs';

/**
 * Whether, in Auto, a call the person asked for runs without a card (#296): on unless the persona turns it off.
 * @param {{ id: string, handle: string, allowRequested?: boolean }} p @param {(fn: () => Promise<any>, done: string) => Promise<void>} change
 */
export function requestedRow(p, change) {
  return h(
    'li',
    checkField({
      id: 'perm-requested',
      label: 'Writes you asked for run without a card',
      help: `In Auto mode, when Claude Code asks about a write outside Postbox that you asked ${p.handle} for, it runs without a card: one a confirm you confirmed shows word for word, or one your message asks for, as a quick check by Claude Haiku finds. That check sends the call and your message to Anthropic. Each such write leaves a line in the conversation with Stop, five at most a turn. Only plain pushes, gh creates, comments and edits, and tools that create or edit can pass; deletes, merges, force pushes, your own ask rules and Ask me mode always ask.`,
      on: p.allowRequested !== false,
      onToggle: (on) =>
        change(
          () => api(`/api/personas/${p.id}`, { allowRequested: on }, 'PATCH'),
          on ? `Calls you ask ${p.handle} for run without a card.` : `Every call that comes to Postbox asks you first, even one you asked for.`,
        ),
    }),
  );
}
