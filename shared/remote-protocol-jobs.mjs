// The protocol’s checks on the background jobs a turn on a host leaves running (shared/remote-protocol.mjs, #1614): the
// ones a `stop` keeps, and what `jobs` says of each.

import { fields, id, list, oneOf, str, unique } from './remote-protocol-checks.mjs';
import { REMOTE_LIMITS } from './remote-protocol-constants.mjs';

/** stop.keep: [{ id, command }], the command as the agent gave it, by which the host finds the job’s shell. @param {any} v */
export const checkKeep = (v) =>
  list(v, 'stop.keep', REMOTE_LIMITS.jobs, (j, i) => {
    const at = `stop.keep[${i}]`;
    return fields(j, at, ['id', 'command']) || id(j.id, `${at}.id`) || str(j.command, `${at}.command`, REMOTE_LIMITS.commandChars);
  }) ||
  unique(
    v.map((/** @type {any} */ j) => j.id),
    'stop.keep',
    'job',
  );

/** jobs.jobs: [{ id, state }], each running or ended. @param {any} v */
export const checkJobStates = (v) =>
  list(v, 'jobs.jobs', REMOTE_LIMITS.jobs, (j, i) => {
    const at = `jobs.jobs[${i}]`;
    return fields(j, at, ['id', 'state']) || id(j.id, `${at}.id`) || oneOf(j.state, `${at}.state`, ['running', 'ended']);
  });
