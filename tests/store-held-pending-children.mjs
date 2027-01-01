// The pending reads of temporary agents (#1614) of the personas they’re kept as, and of the mentions that reach them, for tests/store-held-guard.test.mjs, as store-held-pending-sites.mjs’s.

export const CHILD_PENDING = {
  // Temporary agents (#1614): who is one, whose, and what it may do, all decide a start, a close or a turn’s grant, and
  // each may have been made, changed or removed behind a held commit.
  // The asking agent, and its harness, decide where its advisor runs (child-advisor.mjs).
  // Where agents sit in the Agents list, whether one is temporary, and who is nested under whom decide a move and whose
  // turns a Stop reaches (agent-nesting.mjs, #2594); each may be new or changed behind a held commit.
  'agent-nesting.mjs': ['cantNest', 'cantNest', 'cantNest', 'placeAgent', 'promote', 'promote', 'nestedUnder'],
  'child-advisor.mjs': ['askAdvisor', 'askAdvisor'],
  // A batch’s lines, and its parent, decide whether the last of them has ended, and what it’s told (child-batch.mjs).
  'child-batch.mjs': ['linesOf', 'settleBatch'],
  // Which persona a child copies, and whether it’s in the room, decide its start (child-copy.mjs).
  'child-copy.mjs': ['copyOf', 'copyOf'],
  // Which children wait for a place, and their lines, decide which starts (child-queue.mjs); a mention of one that waits
  // starts it, whose session and record may be new behind a held commit.
  'child-queue.mjs': ['showWaiting', 'startOne', 'listenWokenWaiting', 'listenWokenWaiting'],
  'child-close.mjs': [
    'settleChild',
    'settleChild',
    'lastWords',
    'readFrom', // the temporary starter a staying agent leaves with, whose folder its commands don’t name
    'readFrom', // and that starter’s session, whose name says whose uncommitted work its branch starts from
    'close',
    'close',
    'close',
    'close',
    'close',
    'close', // its sessions’ ids, for what its harness keeps of them
    'close', // whether a close that failed left it here, to hear what its leaving was to tell (#2545)
    'turnAway',
    'stopWaiting',
    'removeChild',
    'removeChild',
    'listenTasksOver',
    'sweepChildren',
    'sweepChildren',
  ],
  // A staying child’s record says whether it gave its result and since when it’s idle, and its parent and line where the result goes (child-stay.mjs, #2594), and a stopped starter’s context whether it was asked to clean up, each maybe written behind a held commit.
  'child-stay.mjs': ['askToClean', 'firstResult', 'firstResult', 'idleFrom', 'armIdle', 'endIdle', 'endIdle'], // and whether its starter is a temporary agent
  'child-stopped.mjs': ['leaveStopped', 'leaveStopped'], // the stopped agent, and whether it’s temporary, each maybe written behind a held commit
  // the agent a minute after its note, maybe removed behind a held commit, whose name the helper’s task gives
  'busy-handover.mjs': ['answerFor'],
  // whether the agent whose turn starts is one, made maybe behind a held commit
  'busy-nudge.mjs': ['busyHook'],
  'child-command.mjs': ['lateCommandHook', 'lateCommandHook'],
  // a message that waits, whoever wrote it and the agents it’s between, each maybe made or removed behind a held commit
  'child-gone.mjs': ['mentionsGone'], // who has left the conversation, maybe written behind a held commit
  // Which conversations are there, so a start keeps the kept files of one made behind a held commit (child-kept.mjs, #2594).
  'child-kept.mjs': ['sweepKept'],
  // The child’s last step in its own thread, which its closing result names when it was refused (#2889): just written by its turn’s end.
  'child-refused.mjs': ['refusedStep'],
  'child-handed.mjs': ['toHand', 'senderOf', 'taskWith', 'stillOwed', 'answered', 'answeredPerson'],
  // Whether a message to a temporary agent is its parent’s: its session and record may be new behind a held commit.
  'child-parent.mjs': ['fromParent', 'fromParent'],
  // whose turn asked a teammate, and the wakes it set, each maybe written behind a held commit; failsToParent: the failed
  // session, its record and its parent’s, just written by the turn’s end, which decide whether it alerts the person;
  // whyFailed: the failed reply its need names, maybe just written in its parent’s thread, or its own thread’s last (#2548);
  // lastTurnDismissed: its last turn’s failed reply, just dismissed behind a held commit, which decides how it closes (#2555)
  'child-waits.mjs': [
    'questions',
    'waitsFor',
    'failsToParent',
    'failsToParent',
    'failsToParent',
    'lastTurnDismissed',
    'whyFailed',
    'whyFailed',
    'goOnNarrowed',
    'goOnNarrowed',
  ],
  'child-grants.mjs': ['children', 'latest', 'rulesOf', 'rulesOf', 'addDirsOf', 'sameComputerAbove', 'sameComputerAbove', 'ruleFolders'],
  // its parent’s thread and message, which its turn may have made behind a held commit, and the room’s newest item;
  // homeOf: the topic thread its parent names (#2575), which may have opened behind a held commit
  'children.mjs': ['startAgent', 'startAgent', 'startAgent', 'startAgent', 'homeOf', 'threadFor', 'threadFor', 'begin'],
  // whether the agent is one, and the note it may hold from a turn before, behind a held commit
  'subagent-note.mjs': ['listenSubagents', 'listenSubagents'],
  'personas.mjs': ['checked', 'update', 'markChild', 'unmarkChild', 'remove'], // checked: the change as it would be stored, read where update reads it, so narrow-save.mjs compares what update() writes
  'mention-entries.mjs': ['mentionEntries'], // the session whose final reply makes entries, maybe made behind a held commit
  'side-threads.mjs': [
    // the reply with the mention, the conversation’s hop count and the topic the wake answers in, maybe held (#796)
    'agentWake',
    'agentWake',
    'agentWake',
    'endChain', // the conversation’s hops and queued wakes, maybe held behind a commit (#796)
    'endChain', // whether a temporary agent is there, maybe started behind a held commit
    'endChain',
    'dropWakes', // Stop’s stopped entries name the message each sender sent, maybe settled behind a held commit
    // the thread’s members and sessions, so a second mention behind a held commit finds the session the first made
    'threadPersona',
    'threadPersona',
    'deletedFrom', // whether an agent left the conversation, which decides who answers or writes a summary (#283)
    // the side thread whose line it updates, maybe opened behind a held commit (#623), and its items
    'bumpSideLink',
    'bumpSideLink',
    'bumpSideLink',
    // the session whose last messages it keeps, maybe written behind a held commit (#623)
    'recordAgentMessage',
  ],
};
