// Where Stop and a stopped turn’s end read store.pending, as tests/store-held-pending-sites.mjs places the rest: that file
// had reached its length limit.

export const STOP_PENDING = {
  'kept-jobs.mjs': ['keptJobs'], // the jobs kept, any maybe kept behind a held commit, which the poll watches and a delete stops (#623)
  'live-stop.mjs': ['processJobs', 'endLiveProcess', 'endLiveProcess', 'releaseHeld', 'watchIdleStop'], // endLiveProcess: the session and its persona whose process no longer runs on, maybe made behind a held commit. The rest: the jobs Stop keeps or stops with the process, maybe recorded behind a held commit; the session whose waiting messages go on, and whose “Stopping” settles, maybe made behind one
  'live-wakes.mjs': ['wakeForStoppedJobs', 'wakeForUncommittedWork'], // the session the wake goes to, maybe made behind a held commit, as Delivery’s send reads it
  // Stop's session as its own write of heldSteps left it, so Keep running's steps run on behind a held commit (#1042).
  // idleAskEnded: the question a refused idle answer clears, as written, so a newer one held behind a commit stays (#2846).
  'turn-stop.mjs': ['stop', 'turnExited', 'idleStop', 'idleAskEnded'],
  'stop-record.mjs': ['recordStopped'], // the stopped turn’s segments still streaming, maybe held behind a commit (#602)
  'stop-unreached.mjs': ['stopUnreached'], // the stopped turn’s own replies, maybe held behind a commit, for the host’s unconfirmed stop (#2081)
  'write-intent.mjs': ['stillOpen', 'stopRequested', 'stopRequested'], // the turn’s own lines, and the person’s held Stop on one; a Stop held behind a commit, and the turn’s allowed calls as written (#2003)
};
