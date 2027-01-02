// How the server’s routes answer: the page’s headers, a body as it is, and JSON.

/** The page’s own headers: what it may load, and that nothing may frame it. @param {{ imageOrigins: string[], origin: string }} config */
export function appHeaders(config) {
  const imgs = config.imageOrigins.filter((o) => o !== config.origin).join(' ');
  return {
    'content-security-policy': `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: ${imgs}; font-src 'self'; frame-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  };
}

/** @param {import('node:http').ServerResponse} res @param {number} status @param {any} [body] @param {Record<string, string>} [headers] */
export function raw(res, status, body, headers = {}) {
  res.writeHead(status, headers);
  res.end(body);
}

/** Answers with JSON. @param {import('node:http').ServerResponse} res @param {number} status @param {unknown} obj */
export function send(res, status, obj) {
  // Every route answers with a body. One that answers with nothing is a bug in Postbox, refused before the status is
  // written, so it’s a 500 the page can show and handle() logs with the route, not an empty 200 and a bare TypeError
  // from Buffer.from (#1247’s class).
  if (obj === undefined)
    throw Object.assign(new Error('The route answered with nothing: its runtime call returned undefined, a programming error.'), {
      userMessage: 'Postbox’s server sent no answer to that, a bug in Postbox. Reload the page to see what changed, and report it.',
    });
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  // Bytes, not the string: the socket keeps what it’s given until the page has read it all, and /api/state’s string is
  // as long as the state, two bytes a character once one is past Latin-1. As bytes it leaves the V8 heap at once (#1210).
  res.end(Buffer.from(JSON.stringify(obj)));
}
