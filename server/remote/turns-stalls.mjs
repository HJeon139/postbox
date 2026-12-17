// Stops a remote turn that has hung: quiet for its host’s stallTimeout with nothing open that explains it. Moved from
// turns-resume.mjs, which was at its size limit.

import { defaultHostSettings } from '../../shared/remote-settings.mjs';
import { wakeForStoppedJobs } from '../live-wakes.mjs';
import { backgroundNames, backgroundStopText, waitingOnBackground } from './turns-background.mjs';
import { clock } from './turns-shared.mjs';

/** @typedef {import('./turns.mjs').RemoteTurns} RemoteTurns */

/** Stops each running remote turn that has been quiet for its host’s stallTimeout with nothing open. @param {RemoteTurns} rts */
export function checkStalls(rts) {
  const now = rts.now();
  for (const live of [...rts.live.values()]) {
    if (live.rt.closed || live.hung || !live.current || !live.link?.connected) continue;
    const host = rts.rt.s.hosts?.[live.hostId];
    const stall = Number(host?.settings?.stallTimeout ?? defaultHostSettings().stallTimeout);
    if (now - live.lastEvent < stall) continue;
    // Waiting on you isn’t hung, and neither is an open tool call for an adapter that prints nothing while one runs.
    if ([...rts.rt.permissionWaits.values()].some((w) => w.sessionId === live.sessionId)) continue;
    if (live.work === 'open-tool-call' && live.rt.steps.some((/** @type {any} */ s) => s.state === 'running')) continue;
    // Nor is a turn held open for its own command, whose adapter ends the wait (#2412, adapters/codex-late.mjs).
    if (live.rt.waitsForCommand) continue;
    // Nor is a reply given with a background task still open, up to its ceiling (#847).
    if (waitingOnBackground(live, now)) continue;
    const background = backgroundStopText(live);
    const text = background ?? `Stopped: no output for ${Math.round(stall / 60_000)} min (the last at ${clock(live.lastEvent)})`;
    live.hung = { at: live.lastEvent, text };
    const names = background ? backgroundNames(live) : [];
    rts.rt.stop(live.sessionId, { by: 'hung', why: text });
    // Its agent had replied, and waits to hear how its work ended: it’s told once the turn has gone.
    if (names.length) wakeForStoppedJobs(rts.rt, live.sessionId, [], 'quiet', { held: { names } });
  }
}
