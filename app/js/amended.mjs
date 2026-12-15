// An agent’s amended message (#212): under the new text, a note that says it was edited by the agent and why, and,
// opened, a diff of the latest change and what it said first. The server keeps those two earlier texts in `edits`.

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

/**
 * The note under an amended message; nothing under any other. What it holds is built when it’s first opened, so a
 * conversation with many edits draws one line for each. @param {any} it  an agent message
 */
export function amendedNote(it) {
  const edits = Array.isArray(it.edits) ? it.edits : [];
  if (!edits.length) return null;
  const last = edits.at(-1);
  const body = h('div.amended-body');
  const fillBody = () => {
    if (body.childElementCount) return;
    body.append(h('b', 'What changed'), diffView(last.text, it.text), h('b', 'What it said first'), h('pre.md-code', h('code', edits[0].text)));
  };
  return h(
    'details.amended',
    { ontoggle: fillBody },
    h('summary', icon('edit', 'i-sm'), ` Edited by the agent${last.n > 1 ? ` · ${last.n} times` : ''} · ${last.reason}`),
    body,
  );
}

/** The conversation’s line for an edit; the message itself shows the diff and what it said before. @param {any} it  a system line */
export const amendedLine = (it) => h('div.col.sys-line', icon('edit', 'i-sm'), h('b', it.handle), ` edited a message: ${it.reason}`);
