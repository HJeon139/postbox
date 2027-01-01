// The wake tools’ definitions (#458; their handlers are server/schedule-tools.mjs): an agent asks to be woken later,
// and cancels a wake it no longer needs. shared/mcp-tools.mjs lists them with the others, which the shim on a remote
// host serves too, so this file imports only shared/, as host code must (#120).

import { PENDING_WAKES } from './limits.mjs';

export const WAKE_TOOL_DEFS = [
  {
    name: 'schedule_wake',
    description: `Ask to be woken later, with a note to yourself, up to ${PENDING_WAKES} pending. With checks, you’re woken when that pull request’s checks end, or at a review or a label change.`,
    inputSchema: {
      type: 'object',
      properties: {
        in_minutes: { type: 'number' },
        note: { type: 'string' },
        checks: { type: 'string', description: 'A pull request URL or owner/name#12; in_minutes caps the wait (360).' },
      },
    },
  },
  {
    name: 'cancel_wake',
    description: 'Cancel a wake you scheduled, by its id, once its work is done.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
];
