// How a remote turn’s child ends (designs/architecture/remote-hosts.md, “The link and the remote process on the
// laptop”): exit, then close, as a local child’s.

/** @typedef {import('./process.mjs').RemoteProcess} RemoteProcess */

/**
 * exit, then close once stdout and stderr have ended, as a local child’s close waits for its stdio.
 * @param {RemoteProcess} p
 * @param {{ code: number | null, signal: string | null } | null} exit  null: interrupted
 * @param {{ lost?: boolean }} [o]  lost: the connection failed, which isn’t the turn’s end on the host
 */
export function finish(p, exit, { lost = false } = {}) {
  if (p.ended) return;
  if (p.ackTimer) clearTimeout(p.ackTimer);
  p.ackTimer = null;
  p.ended = true;
  p.interrupted = exit === null && !lost;
  p.exitCode = exit?.code ?? null;
  p.signalCode = exit?.signal ?? null;
  p.queue = [];
  p.conn.off('message', p.onMessage);
  p.conn.off('connected', p.onConnected);
  p.conn.off('error', p.onError);
  const ends = [p.stdout, p.stderr].map(
    (s) =>
      new Promise((resolve) => {
        s.once('end', resolve);
        s.push(null);
        // Nobody reads it: let it drain, so close still comes.
        if (s.readableFlowing === null) s.resume();
      }),
  );
  p.emit('exit', p.exitCode, p.signalCode);
  void Promise.all(ends).then(() => p.emit('close', p.exitCode, p.signalCode));
}
