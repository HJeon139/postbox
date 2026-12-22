// A shim’s connection to the daemon’s broker (#120): its hello, with its turn and that turn’s own token, then its calls,
// prompts and the notices that a prompt ended, each handled in the order it came.

import { createHash, timingSafeEqual } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import { encode, HOST_DEFAULTS, message, parseLine, REMOTE_LIMITS, TURN_FILES } from '../../../shared/remote-protocol.mjs';
import { cutText } from '../../../shared/text-parts.mjs';
import { endFromShim, permission } from './broker-prompts.mjs';
import { refusal } from './broker-records.mjs';
import { CANCELED, CANCELED_MSG } from './broker-state.mjs';
import { call } from './broker-tools.mjs';

/**
 * @typedef {import('./broker-state.mjs').Broker} Broker
 * @typedef {import('./broker-state.mjs').ShimConn} ShimConn
 * @typedef {(code: string, text: string) => void} Refuse
 */

/**
 * A shim’s connection to the daemon’s socket. Its first line is its hello.
 * @param {Broker} b @param {{ first: string, write: (s: string) => boolean, end: () => void }} io
 */
export function shimConnection(b, { first, write, end }) {
  /** @type {ShimConn} */
  const c = {
    turn: null,
    owner: '', // set at its hello, before anything is answered
    closed: false,
    send(type, body) {
      if (c.closed) return;
      try {
        write(encode(message('daemon-to-shim', type, body)));
      } catch (e) {
        b.log(`Couldn’t send ${type} to turn ${c.turn}’s shim: ${e.message}`);
      }
    },
  };
  /** @type {Refuse} */
  const refuse = (code, text) => {
    c.send('error', { code, message: cutText(text, REMOTE_LIMITS.messageChars) });
    close();
    try {
      end();
    } catch {}
  };
  const close = () => closeShim(b, c);
  /** @type {Promise<void>} */
  let queue = Promise.resolve();
  const line = (text) => {
    queue = queue.then(() => (c.closed ? undefined : handle(b, c, refuse, text))).catch((e) => b.log(`A shim message failed: ${e.stack ?? e.message}`));
  };
  line(first);
  return { line, close };
}

/** @param {Broker} b @param {ShimConn} c */
function closeShim(b, c) {
  if (c.closed) return;
  c.closed = true;
  if (c.turn) b.shims.get(c.turn)?.delete(c);
  if (c.turn && !b.shims.get(c.turn)?.size) b.shims.delete(c.turn);
}

/** One line from a shim. @param {Broker} b @param {ShimConn} c @param {Refuse} refuse @param {string} text */
async function handle(b, c, refuse, text) {
  const r = parseLine('shim-to-daemon', text);
  if (!r.ok) {
    if (!c.turn) return refuse('bad-message', r.error);
    return c.send('error', { code: 'bad-message', message: cutText(r.error, REMOTE_LIMITS.messageChars) });
  }
  const m = r.msg;
  if (!c.turn) return hello(b, c, refuse, m);
  const turn = c.turn;
  switch (m.type) {
    case 'hello':
      return c.send('error', { code: 'bad-message', message: 'This connection has said hello already.' });
    case 'call':
      return call(b, c, turn, m);
    case 'permission':
      return permission(b, c, turn, m);
    case 'features':
      // It takes a result with a review’s pictures (#2581): only then is one sent to it, or asked of Postbox for it.
      c.images = m.images === true;
      return;

    case 'permission-expired':
    case CANCELED_MSG:
      return endFromShim(b, c, turn, m, m.type === 'permission-expired' ? 'expired' : CANCELED);
  }
}

/**
 * Whether a shim’s token is its turn’s, compared in constant time. Read each time: a turn’s folder can go.
 * @param {Broker} b @param {string} turn  checked by the protocol, so a turn ID, not a path @param {unknown} given
 */
async function turnTokenMatches(b, turn, given) {
  let want;
  try {
    want = Buffer.from((await fsp.readFile(b.p.turn(turn, TURN_FILES.shimToken), 'utf8')).trim());
  } catch {
    return false;
  }
  const got = Buffer.from(String(given ?? ''));
  return want.length > 0 && got.length === want.length && timingSafeEqual(got, want);
}

/** A shim’s first message, which must be its hello. @param {Broker} b @param {ShimConn} c @param {Refuse} refuse @param {any} m */
async function hello(b, c, refuse, m) {
  if (m.type !== 'hello') return refuse('not-ready', 'Say hello with your turn and its token first.');
  // Every shim of this version sends its key, and a shim reaches only its own version’s daemon, so a hello without one
  // is from older code (a checkout pulled mid-turn) or a client choosing not to say which shim it is. Either would share
  // one owner with every other such connection, so it’s refused (#908).
  if (typeof m.shim !== 'string')
    return refuse(
      'version',
      'This shim sends no key, so it’s from an older Postbox than this host’s daemon. Install Postbox on this host again, then start the turn again.',
    );
  // The turn’s own token, not the host’s: a shim speaks only for the turn it was started for (#120).
  if (!(await turnTokenMatches(b, m.turn, m.token))) return refuse('bad-token', `The token doesn’t match turn ${m.turn}’s, in its folder on this host.`);
  const no = await refusal(b, m.turn);
  if (no) return refuse(no.code, no.text);
  if (c.closed) return;
  c.turn = m.turn;
  // Which shim this is, across its reconnects: its key’s hash, the only form kept or written down (#353).
  c.owner = createHash('sha256').update(m.shim).digest('hex');
  if (!b.shims.has(m.turn)) b.shims.set(m.turn, new Set());
  b.shims.get(m.turn)?.add(c);
  c.send('welcome', { turn: m.turn, permissionWaitMax: b.settings().permissionWaitMax ?? HOST_DEFAULTS.permissionWaitMax });
}
