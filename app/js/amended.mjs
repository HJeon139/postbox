// An agent’s amended message (#212): under the new text, a note that says it was edited by the agent and why, with
// what it said before one click away, and a diff of the change. The server keeps each earlier text in `edits`.

import { diffRows } from '/shared/diff.mjs';
import { h, icon } from './dom.mjs';

/** The rows of a diff as lines: what was removed, what was added, and what stayed. @param {string} before @param {string} after */
function diffView(before, after) {
  const mark = { add: '+', del: '−', same: ' ' };
  return h(
    'pre.md-code.amend-diff',
    { 'aria-label': 'What changed' },
    h(
      'code',
      diffRows(before, after).map((r) => h(`div.amend-${r.kind}`, `${mark[r.kind]} ${r.t}`)),
    ),
  );
}

/** @param {any} it  an agent message */
export function amendedNote(it) {
  const edits = Array.isArray(it.edits) ? it.edits : [];
  if (!edits.length) return null;
  const last = edits.at(-1);
  return h(
    'details.amended',
    h('summary', icon('edit', 'i-sm'), ` Edited by the agent${edits.length > 1 ? ` · ${edits.length} times` : ''} · ${last.reason}`),
    h('div.amended-body', h('b', 'What changed'), diffView(last.text, it.text)),
    edits
      .slice()
      .reverse()
      .map((e, i) =>
        h(
          'details.amended-was',
          h('summary', i === 0 ? 'What it said before' : 'An earlier version'),
          h('pre.md-code', h('code', e.text)),
          h('div.dim.small', e.reason),
        ),
      ),
  );
}

/** The conversation’s line for an edit; the message itself shows the diff and what it said before. @param {any} it  a system line */
export const amendedLine = (it) => h('div.col.sys-line', icon('edit', 'i-sm'), h('b', it.handle), ` edited a message: ${it.reason}`);
