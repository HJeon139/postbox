// A paid guide probe closes its Postbox and agent processes when stopped (#2147).
/**
 * @param {{ once: (event: string, fn: () => void) => unknown, removeListener: (event: string, fn: () => void) => unknown, exit: (code: number) => unknown }} processLike
 * @param {() => Promise<void>} close
 */
export function stopOnSignal(processLike, close) {
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    void close().finally(() => processLike.exit(130));
  };
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  for (const signal of signals) processLike.once(signal, stop);
  return () => {
    for (const signal of signals) processLike.removeListener(signal, stop);
  };
}
