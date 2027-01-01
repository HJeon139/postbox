// What the page gets of a subagent at work (turn-reports.mjs, its status callback).

import { cutText } from '../shared/text-parts.mjs';

/** A subagent as the page gets it, bounded: what it was asked, its step now, its latest narration and what started it (#73). @param {any} x */
export const subagentShown = (x) => ({
  ...(typeof x.id === 'string' && x.id ? { id: x.id.slice(0, 100) } : {}),
  name: cutText(String(x.name), 40),
  state: x.state,
  ctx: Number.isFinite(x.ctx) ? Math.max(0, Math.min(100, x.ctx)) : null, // null: unknown (#189)
  ...(Number.isFinite(x.tokens) ? { tokens: Math.max(0, Math.round(x.tokens)) } : {}),
  doing: x.doing ? cutText(String(x.doing), 120) : '',
  ...(x.thinking === true ? { thinking: true } : {}),
  ...(x.asked ? { asked: cutText(String(x.asked), 120) } : {}),
  ...(x.said ? { said: cutText(String(x.said), 200) } : {}),
  ...(x.since === true ? { since: true } : {}),
  ...(typeof x.parent === 'string' && x.parent ? { parent: x.parent.slice(0, 100) } : {}),
  ...(x.bg === true ? { bg: true } : {}),
});
