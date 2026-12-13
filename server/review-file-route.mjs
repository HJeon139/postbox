// A review’s file, as its route answers it (#780, #2219, designs/architecture/review-media.md, “The route”): only one its
// item names, now or before, by its name and its copy’s id, or for one from before copies, its SHA-256. A range gets at
// most REVIEW_FILES.rangeBytes, and the browser asks for more: a longer answer, waiting while a video is paused, held a
// connection, and with six of them the person’s next message waited too.

import { REVIEW_FILES } from '../shared/limits.mjs';
import { rangeOf } from './file-range.mjs';
import { httpError } from './helpers.mjs';
import { openCopy } from './review-copies.mjs';
import { findReviewFile, reviewFileHeaders, servedReviewFile } from './review-files.mjs';
import { sendAll } from './stored-files.mjs';

/**
 * Answers a request for a review’s file. Every miss is the same 404, whatever it missed and whatever range it asked for.
 * @param {import('./asset-service.mjs').Assets} assets @param {{ threadId: string, itemId: string, name: string, query: URLSearchParams }} asked
 * @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res
 */
export async function sendReviewFile(assets, { threadId, itemId, name, query }, req, res) {
  const missing = () => httpError(404, 'That file doesn’t exist.');
  const copy = query.get('copy');
  if (copy === null) {
    const served = await servedReviewFile(assets, threadId, itemId, name, query.get('sha') ?? '');
    if (!served) throw missing();
    res.writeHead(200, served.headers);
    res.end(served.bytes);
    return;
  }
  const file = findReviewFile(assets, threadId, itemId, (f) => f.name === name && f.copy === copy);
  const fh = file?.copy ? await openCopy(assets.store, threadId, itemId, /** @type {any} */ (file)) : null;
  if (!file || !fh) throw missing();
  try {
    const etag = `"${copy}"`;
    const headers = { ...reviewFileHeaders(file), 'accept-ranges': 'bytes', etag };
    // A range of another file’s bytes is no use: the page asks so when it has part of one (If-Range).
    const other = (req.headers['if-range'] ?? etag) !== etag;
    const range = other ? null : rangeOf(req.headers.range, file.size, REVIEW_FILES.rangeBytes);
    if (range === 'none') {
      res.writeHead(416, { ...headers, 'content-range': `bytes */${file.size}` });
      res.end();
      return;
    }
    const { from, to } = range ?? { from: 0, to: file.size - 1 };
    const span = range ? { 'content-range': `bytes ${from}-${to}/${file.size}` } : {};
    res.writeHead(range ? 206 : 200, { ...headers, ...span, 'content-length': String(to - from + 1) });
    await sendAll(res, fh.createReadStream({ start: from, end: to, autoClose: false }), `${itemId}/${name}`);
  } finally {
    await fh.close();
  }
}
