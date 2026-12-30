// When agy gives up after retries fail during a network drop, it can write nothing more and never exit (#2880).
// In recorded runs, each retry was an error_message step with duration_seconds: 0, and the step where agy gave up
// had no duration_seconds. Waiting GIVE_UP_WAIT_MS of stream silence before stopping avoids cutting off a slow result
// flush or a turn whose stream goes on after that step.

import { cleanSaid } from '../../shared/text-parts.mjs';

/**
 * How long Postbox waits in silence after a give-up step before stopping agy’s process group: long enough for a
 * normal result flush or host log delivery, short enough that a hung turn fails promptly.
 */
export const GIVE_UP_WAIT_MS = 15_000;

/**
 * Whether a stream event is the step where agy gave up: a finished error_message with no duration_seconds.
 * Retries carry a numeric duration_seconds (0 in recorded runs), so they never match.
 * @param {any} event
 */
export function isGiveUpStep(event) {
  if (event?.event !== 'step_update') return false;
  const s = event.step_update;
  return s?.step_type === 'error_message' && s?.state === 'DONE' && typeof s.duration_seconds !== 'number';
}

/**
 * The failure message when Postbox stops an agy turn that hung after giving up. Uses the result’s error if agy wrote
 * one that says why as it exited, and otherwise says the network or the model couldn’t be reached.
 * @param {{ error?: unknown } | null | undefined} finished
 */
export function giveUpError(finished) {
  const why = cleanSaid(String(finished?.error ?? ''), 400);
  // “interrupted” is agy’s word for Postbox’s own stop, so it says nothing of why.
  if (why && why !== 'interrupted') return `Antigravity couldn’t reach the network or the model: ${why}`;
  return 'Antigravity couldn’t reach the network or the model and stopped responding. Retry the turn once the connection is back.';
}

/**
 * Tracks a remote child’s connection state so the give-up wait pauses while disconnected and resumes only after
 * out.jsonl’s `caught-up` confirms the backlog was read. Returns an unhook function.
 * @param {any} child @param {{ pause: () => void, resume: () => void }} ctl
 */
function watchRemote(child, { pause, resume }) {
  if (!child?.remote) return () => {};
  const conn = child.conn;
  const onState = (/** @type {string} */ s) => {
    if (s !== 'open') pause();
  };
  const onCaughtUp = (/** @type {{ log?: string }} */ m) => {
    if (m?.log === 'out' && conn?.connected !== false) resume();
  };
  conn?.on?.('state', onState);
  child.on?.('caught-up', onCaughtUp);
  return () => {
    conn?.off?.('state', onState);
    child.off?.('caught-up', onCaughtUp);
  };
}

/**
 * Watches one agy run’s parsed stream events. A give-up step arms the timer; any other stream event, a Stop abort,
 * or cancel() disarms it. For a remote child, the timer stays paused while disconnected and until out.jsonl’s
 * `caught-up` arrives, so a continuing turn isn’t stopped before its backlog is read.
 * @param {{ waitMs?: number, onGiveUp: () => void, signal?: AbortSignal | null, child?: any,
 *   setTimer?: typeof setTimeout, clearTimer?: typeof clearTimeout }} opts
 */
export function watchGiveUp({ waitMs = GIVE_UP_WAIT_MS, onGiveUp, signal = null, child = null, setTimer = setTimeout, clearTimer = clearTimeout }) {
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  let pending = false;
  let paused = Boolean(child?.remote);
  let triggered = false;
  let closed = Boolean(signal?.aborted);
  const clear = () => {
    if (timer === null) return;
    clearTimer(timer);
    timer = null;
  };
  const arm = () => {
    clear();
    if (closed || triggered || paused || !pending) return;
    timer = setTimer(() => {
      timer = null;
      if (closed || triggered || paused || !pending) return;
      if (child?.remote && child.conn?.connected === false) return pause();
      triggered = true;
      onGiveUp();
    }, waitMs);
    timer?.unref?.();
  };
  const pause = () => {
    paused = true;
    clear();
  };
  const resume = () => {
    paused = false;
    arm();
  };
  const unhookRemote = closed ? () => {} : watchRemote(child, { pause, resume });
  const cancel = () => {
    closed = true;
    pending = false;
    clear();
    unhookRemote();
    signal?.removeEventListener('abort', cancel);
  };
  if (!closed) signal?.addEventListener('abort', cancel, { once: true });
  return {
    get triggered() {
      return triggered;
    },
    saw(event) {
      if (closed || triggered) return;
      clear();
      pending = isGiveUpStep(event);
      if (pending) arm();
    },
    cancel,
  };
}
