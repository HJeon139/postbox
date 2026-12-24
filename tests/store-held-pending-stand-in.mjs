// Where the stand-in (#2590) reads store.pending, as tests/store-held-pending-sites.mjs places the rest: that file had
// reached its length limit. The room as a held write leaves it decides whether the stand-in asks, what it writes, and
// what drops its answer.

export const STAND_IN_PENDING = {
  'stand-in.mjs': ['setStandIn', 'setStandIn', 'checkStandIn', 'lookAt', 'lookAt'],
  'stand-in-waits.mjs': ['waitsIn', 'idleWait', 'movedPast', 'movedPast'],
  'stand-in-ask.mjs': ['ask', 'goneSince', 'goneSince', 'goneSince', 'goneSince', 'goneSince', 'goneSince'],
  'stand-in-act.mjs': ['markVoice', 'message'],
  'stand-in-wake.mjs': ['wakeFor', 'wakeFor'], // whom a message wakes, and the failures it dismisses first
  'stand-in-away.mjs': ['personAt'], // the person’s newest word in each thread, found once after a restart
  // The suggested reply (#2604): the room as a held write leaves it decides whether a suggestion is due and kept.
  'suggestions.mjs': ['checkSuggestions', 'leafOf', 'due', 'agentOf', 'askFor', 'clearSuggestion', 'clearSuggestion'],
};
