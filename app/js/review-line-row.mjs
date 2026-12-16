import { h, trusted } from './dom.mjs';
import { inlineMd } from './review-inline.mjs';

// code: a line of a fence, drawn as part of one code box ('first' carries the language label).
// raw: a line shown as its source, such as a changed fence marker or delimiter row in a diff.
export function lineRow(
  u,
  depth,
  { code = /** @type {{ first: boolean, last: boolean, lang: string } | null} */ (null), raw = false } = {},
  { format, files, unitClass, quoted, onLine, gutter, listed, threadsOf },
) {
  const t = u.rows[0].t;
  const heading = !code && !raw && format === 'markdown' && /^#{1,6}\s/.test(t);
  const text = heading ? t.replace(/^#{1,6}\s+/, '') : t;
  const plain = format !== 'markdown' || code || raw;
  return [
    h(
      'div.rv-line',
      {
        class: [
          unitClass(u),
          heading ? 'h' : '',
          code ? `code ${code.first ? 'code-first' : ''} ${code.last ? 'code-last' : ''}` : '',
          quoted(depth),
          onLine(u) ? 'can-c' : '',
        ].join(' '),
        role: 'listitem',
        onclick: onLine(u),
      },
      gutter(u),
      h(
        'span.tx',
        plain ? null : { html: trusted(inlineMd(text, files)) },
        code?.first && code.lang ? h('span.code-lang', code.lang) : null,
        plain ? text || ' ' : null,
      ),
    ),
    listed(threadsOf(u)),
  ];
}
