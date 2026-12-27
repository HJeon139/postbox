// How the daemon answers Postbox (#120; designs/architecture/remote-hosts.md, “The daemon” and “Postbox and the
// daemon”): a message or an error on one connection, or to the driving Postbox, whichever connection that is now.

import { encode, message, REMOTE_LIMITS, TURN_FILES } from '../../../shared/remote-protocol.mjs';
import { cutText } from '../../../shared/text-parts.mjs';
import { exists } from './daemon-files.mjs';

/** @typedef {import('./daemon-constants.mjs').Daemon} Daemon @typedef {import('./daemon-constants.mjs').Conn} Conn */

/**
 * Sends one message. The promise, when there is one, only resolves, once the output has drained: a caller that doesn’t
 * pace itself on it marks it void.
 * @param {Conn} c @param {string} type @param {Record<string, unknown>} body @returns {Promise<void> | undefined}
 */
export function send(c, type, body) {
  if (c.closed) return;
  const ok = c.output.write(encode(message('daemon-to-postbox', type, body)));
  if (!ok && c.output.once) return new Promise((resolve) => c.output.once?.('drain', () => resolve()));
}
/**
 * @param {Conn} c @param {string} code @param {string} text @param {string} [re] @param {string} [turn]
 * @param {{ id?: string, log?: 'in' | 'out' }} [detail]  the prompt, call or log it refuses
 * @returns {undefined}
 */
export function fail(c, code, text, re, turn, { id, log } = {}) {
  void send(c, 'error', {
    code,
    message: cutText(text, REMOTE_LIMITS.messageChars),
    ...(re ? { re } : {}),
    ...(turn ? { turn } : {}),
    ...(id ? { id } : {}),
    ...(re === 'read' ? { log: log ?? 'out' } : {}),
  });
}

/** The turn’s folder, or an error to the connection. @param {Daemon} d @param {Conn} c @param {string} turn @param {string} re @param {'in' | 'out'} [log] */
export async function needTurn(d, c, turn, re, log) {
  if (await exists(d.p.turn(turn, TURN_FILES.start))) return true;
  fail(c, 'no-turn', `There’s no turn ${turn} on this host.`, re, turn, { log });
  return false;
}

/** Whether a Postbox that said hello drives the daemon. @param {Daemon} d */
export const attached = (d) => Boolean(d.driver && !d.driver.closed && d.driver.ready);
/** Sends a message to the driving Postbox, if one is attached. Returns whether it went. @param {Daemon} d @param {string} type @param {Record<string, unknown>} body */
export const toPostbox = (d, type, body) => {
  if (!d.driver || !attached(d)) return false;
  void send(d.driver, type, body);
  return true;
};
