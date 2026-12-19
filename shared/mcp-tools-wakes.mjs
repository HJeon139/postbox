// The wake tools’ definitions (#458; their handlers are server/schedule-tools.mjs): an agent asks to be woken later,
// and cancels a wake it no longer needs. shared/mcp-tools.mjs lists them with the others, which the shim on a remote
// host serves too, so this file imports only shared/, as host code must (#120).

import { PENDING_WAKES } from './limits.mjs';

export const WAKE_TOOL_DEFS = [
  {
    name: 'schedule_wake',
    description: `Ask to be woken later, with a note to yourself, up to ${PENDING_WAKES} pending at once. It says the wake’s id: if you finish its work before then, cancel it with cancel_wake, which frees its place.`,
    inputSchema: { type: 'object', properties: { in_minutes: { type: 'number' }, note: { type: 'string' } }, required: ['in_minutes'] },
  },
  {
    name: 'cancel_wake',
    description: 'Cancel a wake you scheduled, by the id schedule_wake gave you, once its work is done, so it doesn’t wake you for nothing.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
];
