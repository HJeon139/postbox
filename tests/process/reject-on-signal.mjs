// Preloaded into a Postbox server (node --import) by tests/process/unhandled-rejection.test.mjs: on SIGWINCH, an async
// timer callback throws, as a persona delete’s purge did in PR #496, and nothing awaits its promise (#510). SIGUSR1
// is the inspector’s, and SIGUSR2 asks a Postbox to finish and stop (#2898). SIGWINCH does nothing by default.

process.on('SIGWINCH', () => {
  setTimeout(async () => {
    throw new Error('A timer callback failed: the #510 test’s rejection.');
  }, 0);
});
