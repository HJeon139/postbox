// The wake tools’ definitions (#458; their handlers are server/schedule-tools.mjs): an agent asks to be woken later,
// and cancels a wake it no longer needs. shared/mcp-tools.mjs lists them with the others, which the shim on a remote
// host serves too, so this file imports only shared/, as host code must (#120).

import { PENDING_WAKES } from './limits.mjs';

export const WAKE_TOOL_DEFS = [
  {
    name: 'schedule_wake',
    description: `Ask to be woken later, with a note to yourself, up to ${PENDING_WAKES} pending at once. To wait for a pull request’s checks, give checks instead of in_minutes: you’re woken once, when they end, with what they found. It says the wake’s id: if you finish its work before then, cancel it with cancel_wake, which frees its place.`,
    inputSchema: {
      type: 'object',
      properties: {
        in_minutes: { type: 'number', description: 'When to wake you. With checks, the most to wait: 360 if you leave it out.' },
        note: { type: 'string' },
        checks: { type: 'string', description: 'A GitHub pull request, as its URL or owner/name#12, whose checks end the wait.' },
      },
    },
  },
  {
    name: 'cancel_wake',
    description: 'Cancel a wake you scheduled, by the id schedule_wake gave you, once its work is done, so it doesn’t wake you for nothing.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
];
