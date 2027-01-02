// The store.pending reads of server/remote/, by file and function, with the reason each read decides a write, spread
// into tests/store-held-pending-sites.mjs’s PENDING.

/** store.pending reads in server/remote/. */
export const REMOTE_PENDING = {
  // The projects whose folder on a host goes with it, and the project a host folder is set on, any of them maybe deleted
  // behind a held commit, so the write doesn’t bring one back (#119).
  'remote/host-admin.mjs': ['removeHost', 'setProjectHostFolder'],
  // The reply an install from it (#732) finds retried or installed from as written, either maybe held behind a commit, and patches with how it went.
  'remote/install-reconnect.mjs': ['installOnce', 'note'],
  'remote/turns-end.mjs': ['stoppedHung'], // the hung host turn’s own replies
  // The jobs left running on hosts, and the session one’s end wakes: each decides a write (#1614).
  'remote/turns-jobs.mjs': ['jobsOnHosts', 'ended'],
  'remote/turns-prompt-cards.mjs': ['permissionCards'], // a host turn’s own cards, and a question’s blocks (#1059): the sweep its callers settle, and the calls an attach after a restart holds (#353)
  'remote/turns-resume.mjs': ['reattach', 'lostReply'], // the replayed turn’s replies, replaced in a sweep; the reply a lost turn left, which becomes its Interrupted card (#2294)
  // A remote turn’s session as written, for each read that decides a write of its remoteTurn (its replies, stops, state,
  // resume count), and every session as written, for the sweeps that resume or check one: each maybe written behind a
  // held commit (#623).
  'remote/turns-shared.mjs': ['remoteOf', 'remotes'],
  'remote/turns.mjs': ['noteAttach', 'noteAttach'], // the session and the persona: whether it awaits attach, which decides a delivery’s wait, with the persona as written (#1135)
};
