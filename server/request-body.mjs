// A request’s JSON body, as every route but the upload reads it. Moved from server/index.mjs.

import { httpError } from './helpers.mjs';

/**
 * How long a JSON body may take to arrive, in ms (#2022). The server sets no whole-request limit, so this is what ends
 * a client that sends a body slowly: 4 MB in 60 s is about 70 KB a second.
 */
export const BODY_MS = 60_000;

/**
 * A request’s JSON body, up to 4 MB: {} for none. One that hasn’t arrived within `ms` is cut off: the connection is
 * closed, so no answer reaches it, and the 408 keeps it out of the log as a server fault.
 * @param {import('node:http').IncomingMessage} req @param {{ ms?: number }} [opts]
 */
export async function readJson(req, { ms = BODY_MS } = {}) {
  let size = 0;
  const chunks = [];
  let late = false;
  const deadline = setTimeout(() => {
    late = true;
    req.destroy();
  }, ms);
  try {
    for await (const c of req) {
      size += c.length;
      if (size > 4 * 1024 * 1024) throw httpError(413, 'That request is larger than 4 MB.');
      chunks.push(c);
    }
  } catch (e) {
    if (late) throw httpError(408, `The request’s body didn’t arrive within ${ms / 1000} seconds.`);
    throw e;
  } finally {
    clearTimeout(deadline);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw httpError(400, 'The request body isn’t valid JSON.');
  }
}
