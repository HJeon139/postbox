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

/**
 * A request, with no control held: what api() (client.mjs) makes, a POST that only reads, and the composer’s own send
 * (outbox.mjs). Errors carry the server’s plain-English message, and for a host’s failure what to do next (#120).
 */
export async function ask(path, body, method = 'POST') {
  let r;
  try {
    r = await write(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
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
