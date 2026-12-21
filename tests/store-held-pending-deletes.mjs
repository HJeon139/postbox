// Where a delete reads store.pending, as tests/store-held-pending-sites.mjs places the rest: that file had reached its length limit.

export const DELETE_PENDING = {
  // The members a delete keeps its room for, maybe joined behind a held commit (#796); the session it deletes, and the
  // threads a conversation’s delete covers, any of them maybe made there too; and whether each other member is a retired
  // fork, for −’s last-agent refusal (#1620). Every lookup comes before any change. An agent’s delete (deleteSessionsOf):
  // its sessions, the conversations they’re alone in, and each session again, which deleting another may have erased.
  'session-lifecycle.mjs': [
    'conversationScope',
    'conversationScope',
    'deleteSession',
    'deleteSession',
    'deleteSession',
    'deleteSession',
    'deleteSessionsOf',
    'deleteSessionsOf',
    'deleteSessionsOf',
    'deleteSessionsOf',
    'removeSession',
    'removeSession', // whether it was a temporary agent, whose own line says it left (#1614)
  ],
  // What a removed agent never read, passed on as it goes (#2553): the text of a message it waited on, and whether it was
  // a temporary agent whose starter is still here, any of them maybe written behind a held commit.
  'unread-left.mjs': ['said', 'starterOf', 'starterOf'],
  'review-folders.mjs': ['withReviewsAside'], // the threads a delete that stopped halfway left, whose review files go back (#2217)
  // The project a delete takes, the projects it counts so the last one stays, and its conversations, any of them maybe
  // made or deleted behind a held commit (#119).
  'project-delete.mjs': ['deleteProject', 'deleteProject', 'deleteProject'],
  // Whether a deleted agent’s or project’s worktree is really one’s, and whether anyone else was given its folder, either
  // maybe behind a held commit, so it’s kept (#2230).
  'adapters/worktree-sweep.mjs': ['known', 'inUse', 'inUse'],
  // Whether a deleted session still has a process exiting, which its worktree’s removal waits for, maybe made behind a
  // held commit (#2230).
  'index.mjs': ['start'],
};
