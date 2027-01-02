// What a build and its starter say to each other. These four messages never change, since either can be years older than
// the other (designs/architecture/live-update.md, “What stays the same for years”):
//
//   the build   { postbox: 'ready' }                  it has loaded everything, and waits
//   the starter { postbox: 'go' }                     it listens now, and agents start
//   the build   { postbox: 'start', folder }          it exits next: start the build in this folder. The last one counts,
//                                                     and null takes it back: nothing is started
//   the starter { postbox: 'failed', version, why }   before go: the build that was asked for didn’t start

/** @typedef {{ version: string, why: string }} Failed */

/** The build’s side of the channel. Throws when no starter started this process. */
export function underStarter() {
  if (!process.send) throw new Error('--started is for Postbox’s own starter. Start Postbox with `postbox`, without it.');
  if (!process.connected) process.exit(1); // it was gone before this could hear it
  /** @type {Failed | null} */
  let failed = null;
  /** @type {() => void} */
  let lost = () => process.exit(1);
  process.once('disconnect', () => lost());
  // A message that can’t be sent means the starter is gone, which `lost` hears.
  const say = (/** @type {object} */ message) => new Promise((done) => process.send?.(message, undefined, undefined, () => done(undefined)));
  const go = new Promise((done) => {
    process.on('message', (/** @type {any} */ m) => {
      if (m?.postbox === 'failed') failed = { version: String(m.version), why: String(m.why) };
      if (m?.postbox === 'go') done(undefined);
    });
  });
  return {
    /**
     * Ends this process if the starter is gone. Called once the folder is held and before it’s opened: from then on, no
     * other start can settle what an update left.
     */
    async stillThere() {
      // Twice: the first can come before Node has read the channel’s end, when this runs as Node reads something else.
      for (let turn = 0; turn < 2; turn++) await new Promise((done) => setImmediate(done));
      if (!process.connected) process.exit(1);
    },
    /** Says it has loaded everything, and waits for go. Gives what failed before it, if an update did. @returns {Promise<Failed | null>} */
    async ready() {
      await say({ postbox: 'ready' });
      await go;
      return failed;
    },
    /** Asks for another build once this one has exited, which it does next, or with null for none after all. @param {string | null} folder */
    startNext: (folder) => say({ postbox: 'start', folder }),
    /** What to do when the starter is gone. Until it’s set, this process exits. @param {() => void} does */
    lost(does) {
      lost = does;
    },
  };
}
