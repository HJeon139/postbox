// A request’s JSON body, as every route but the upload reads it. Moved from server/index.mjs.

import { httpError } from './helpers.mjs';

/** A request’s JSON body, up to 4 MB: {} for none. @param {import('node:http').IncomingMessage} req */
export async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > 4 * 1024 * 1024) throw httpError(413, 'That request is larger than 4 MB.');
    chunks.push(c);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw httpError(400, 'The request body isn’t valid JSON.');
  }
}
