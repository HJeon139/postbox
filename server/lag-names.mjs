// What the lag log may say of a request (#821, lag-log.mjs): an action and a method from these lists, and a fixed route
// pattern, so nothing anyone wrote, and no id, path or query, reaches the file.

export const LAG_ACTIONS = new Set(['switch-project', 'open-conversation', 'open-thread', 'close-thread', 'send', 'type', 'page-transcript', 'answer-block']);

export const LAG_METHODS = new Set(['GET', 'POST', 'PUT', 'DELETE', 'HEAD', 'OPTIONS', 'PATCH']);

/** Keep only allowed action names; anything else becomes 'other' so no caller text reaches the log. @param {unknown} v */
export function lagActionOf(v) {
  return typeof v === 'string' && LAG_ACTIONS.has(v) ? v : 'other';
}

/** Keep only standard HTTP method names; anything else becomes 'OTHER' so no caller text reaches the log. @param {unknown} v */
export function lagMethodOf(v) {
  const m = typeof v === 'string' ? v.toUpperCase() : '';
  return LAG_METHODS.has(m) ? m : 'OTHER';
}

/** @type {readonly [RegExp, string][]} */
const ROUTE_PATTERNS = [
  [/^\/$/, '/'],
  [/^\/index\.html$/, '/index.html'],
  [/^\/health$/, '/health'],
  [/^\/mcp$/, '/mcp'],
  [/^\/favicon\.svg$/, '/favicon.svg'],
  [/^\/media\/.+$/, '/media/:file'],
  [/^\/sandbox\/app\/[^/]+\/[^/]+$/, '/sandbox/app/:id/:version'],
  [/^\/sandbox\/diagram\/[^/]+$/, '/sandbox/diagram/:id'],
  [/^\/api\/state$/, '/api/state'],
  [/^\/api\/stream$/, '/api/stream'],
  [/^\/api\/permissions$/, '/api/permissions'],
  [/^\/api\/store\/retry$/, '/api/store/retry'],
  [/^\/api\/threads\/[^/]+\/work\/git$/, '/api/threads/:id/work/git'],
  [/^\/api\/threads\/[^/]+\/work\/files\/[^/]+\/diff$/, '/api/threads/:id/work/files/:file/diff'],
  [/^\/api\/threads\/[^/]+\/work\/commands\/[^/]+\/output$/, '/api/threads/:id/work/commands/:id/output'],
  [/^\/api\/threads\/[^/]+\/(.+)$/, '/api/threads/:id/:rest'],
  [/^\/api\/threads\/[^/]+$/, '/api/threads/:id'],
  [/^\/api\/conversations\/[^/]+$/, '/api/conversations/:id'],
  [/^\/api\/sessions\/[^/]+$/, '/api/sessions/:id'],
  [/^\/api\/projects\/[^/]+$/, '/api/projects/:id'],
  [/^\/api\/personas\/[^/]+$/, '/api/personas/:id'],
  [/^\/api\/assets\/[^/]+$/, '/api/assets/:id'],
  [/^\/api\/apps\/[^/]+$/, '/api/apps/:id'],
  [/^\/api\/[^/]+$/, '/api/:route'],
];

/** Normalizes a URL pathname to a fixed route pattern so no query strings or ids reach the log. @param {string} path */
export function lagRoutePattern(path) {
  const clean = String(path || '/').split('?')[0];
  for (const [re, pattern] of ROUTE_PATTERNS) if (re.test(clean)) return pattern;
  if (clean.startsWith('/app/')) return '/app/:asset';
  return '/other';
}
