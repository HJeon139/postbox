// A block the page can’t show, moved out of app/js/blocks.mjs: the agent’s fallback text, why, and the raw block.

import { renderMarkdown } from '/shared/markdown.mjs';
import { cutText } from '/shared/text-parts.mjs';
import { h, icon, trusted } from './dom.mjs';

const md = (src) => h('div.md', { html: trusted(renderMarkdown(src)) });

export function invalidBlock(item) {
  const raw = JSON.stringify(item.raw, null, 2) ?? String(item.raw);
  const why =
    item.reason === 'unknown-type'
      ? 'The block asked for a component this app’s catalog doesn’t have.'
      : item.reason === 'newer-version'
        ? 'The block is a newer version than this app reads.'
        : 'The block had a problem, so it isn’t shown.';
  return h(
    'div.block',
    { role: 'group' },
    h('div.block-head', icon('warn', ''), h('span.title.grow', item.raw?.title ?? 'A block'), h('span.kind', 'Can’t show this block')),
    h(
      'div.block-body',
      md(item.fallback),
      h('p.small.dim', `This is the agent’s plain-text version. ${why} ${item.errors.join(' ')}`),
      h('details.raw', h('summary', 'Show the raw block'), h('pre.mono', cutText(raw, 20000))),
    ),
  );
}
