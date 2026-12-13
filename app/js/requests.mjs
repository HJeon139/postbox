// A request to the server, as the page makes one: with the page’s token, tried again once after a restart made it
// stale, and with an error that carries the server’s own words. Moved from app/js/client.mjs, which keeps api(), the
// request a click makes; what asks with no control held imports ask() from here.

/**
 * A write with the page’s token (#74), which the browser sends as a cookie. The server makes a new token each time
 * it starts, so after a restart this page’s cookie is stale: loading the page again (`/`) gets the new one, then
 * the write is tried once more.
 * @param {string} path @param {RequestInit} init
 */
async function write(path, init) {
  const r = await fetch(path, init);
  if (r.status !== 403 || init.method === 'GET') return r;
  const data = await r
    .clone()
    .json()
    .catch(() => ({}));
  if (data.code !== 'token') return r;
  await fetch('/', { cache: 'no-store' });
  return fetch(path, init);
}

/** How long a write with no answer yet keeps the page from loading itself (page-version.mjs): some are never answered. */
const ANSWER_MS = 10_000;
/** The writes and uploads on their way, each with when it stops counting. @type {Set<{ until: number }>} */
const going = new Set();
/** Whether something the person did is on its way. */
export const pendingRequests = () => [...going].some(({ until }) => Date.now() < until);
/** Counts a write or an upload until it’s answered. @template T @param {Promise<T>} answer @param {number} [until] @returns {Promise<T>} */
export function onItsWay(answer, until = Date.now() + ANSWER_MS) {
  const one = { until };
  going.add(one);
  return answer.finally(() => going.delete(one));
}

/**
 * A request, with no control held: what api() (client.mjs) makes, a POST that only reads, and the composer’s own send
 * (outbox.mjs). Errors carry the server’s plain-English message, and for a host’s failure what to do next (#120).
 */
export async function ask(path, body, method = 'POST') {
  let r;
  try {
    const sent = write(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    r = await (method === 'GET' ? sent : onItsWay(sent));
  } catch {
    throw Object.assign(new Error('You’re offline, so that didn’t go through. It will work again once the connection is back.'), { offline: true });
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok)
    throw Object.assign(new Error(data.error ?? `The server answered ${r.status}.`), {
      status: r.status,
      fieldErrors: data.fieldErrors,
      code: data.code,
      next: data.next ?? null,
    });
  return data;
}
