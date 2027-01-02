// The routes of the button beside the version (designs/architecture/live-update.md, “The click”), which server/index.mjs’s
// route() calls in one line. Every write needs the page’s token, as every other does (tests/server-token.test.mjs reads
// this file), and comes from this computer alone. A request names a version Postbox offered, and never an address.

import { httpError } from './helpers.mjs';
import { updatesOf } from './update/updates-of.mjs';

/**
 * The answer for an update’s route, or null when the path isn’t one.
 * @param {any} rt @param {string} path @param {import('node:http').IncomingMessage} req @param {any} body
 * @param {{ hereAlone: (req: import('node:http').IncomingMessage, does: string) => void }} gate
 */
export function updateRoute(rt, path, req, body, gate) {
  const { method } = req;
  if (path !== '/api/update' && path !== '/api/update/cancel') return null;
  const updates = updatesOf(rt);
  if (!updates) throw httpError(409, 'This Postbox doesn’t update itself: it was started without its starter, as the demo, or for a team.');
  if (path === '/api/update' && method === 'GET') return updates.touches();
  gate.hereAlone(req, 'Updates start and stop');
  if (path === '/api/update' && method === 'POST') updates.start(body?.version);
  if (path === '/api/update/cancel' && method === 'POST') updates.cancel();
  return { update: updates.shown };
}
