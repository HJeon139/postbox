// What an inbox entry can come from (server/delivery.mjs; designs/rooms-at-scale.md, “Delivery”). `task` is what an agent
// gave a temporary agent to do, and `result` is how that ended (server/children.mjs).

/** Where an entry comes from (designs/rooms-at-scale.md, “What an entry is”). A notice never starts a turn. */
export const SOURCES = Object.freeze([
  'mention',
  'person',
  'command',
  'review',
  'rereview',
  'answer',
  'event',
  'check',
  'scheduled',
  'task',
  'result',
  'notice',
]);
