// The review block’s renderer, moved out of app/js/blocks.mjs. blocks.mjs imports this module, so the helpers it
// shares with the other renderers come in as kit: draft, seen, renderBlock, head, submit, errLine and
// outcomeLine.

import { renderMarkdown } from '/shared/markdown.mjs';
import { onDraft } from '/shared/review-comments.mjs';
import { diffLines, followLines, splitLines } from '/shared/review-diff.mjs';
import { reviewFileKeys } from '/shared/review-files.mjs';
import { groupReviewLines, rowUnit } from '/shared/review-lines.mjs';
import { enhanceMarkdown } from './apps.mjs';
import { keepBlockFocus } from './block-focus.mjs';
import { h, icon, plural, timeOf, trusted } from './dom.mjs';
import { rerenderAround, reviewApp } from './review-app.mjs';
import { addComposing, followOpen, reviewDraft, saveEdit, startComment, stopComment } from './review-draft.mjs';
import { keepReviewDraft } from './review-draft-store.mjs';
import { inlineMd, itemWords, words } from './review-inline.mjs';
import { holdPlace } from './review-place.mjs';
import { focusQuote, renderPreview } from './review-preview.mjs';
import { answerReceipt } from './review-receipt.mjs';
import { withDelimiter } from './review-table.mjs';
import { reviewersOf, threadsCount, threadBox as threadsFor } from './review-threads.mjs';
import { fullScreen, revisedNote, revisionOf, seg, setView, showChanges, viewOf } from './review-view.mjs';
// ── Review ──────────────────────────────────────────────────────────────────────────────
// Markdown is read in Preview, and commented on by selection there or line by line in Lines (#179); code is
// commented line by line; apps by the anchors they register. Comments stay drafts until you submit them all with a
// verdict. A revision shows as a diff, with each of your comments marked resolved or open.

export function renderReview(b, item, ctx, kit) {
  const { draft, seen, renderBlock, head, submit, errLine, outcomeLine } = kit;
  const d = reviewDraft(item, b.content, draft);
  const files = reviewFileKeys(ctx.threadId, item); // its attached images, as Preview resolves them (#780)
  const onPage = d.on;
  // Draft comments name lines of the text they were written on. If the agent changed it under them (#123), each
  // follows its line into the new text; one whose line changed or went moves to the next line, marked. One on a
  // selection follows its quote (#179).
  if (b.format !== 'app' && d.on !== b.content) {
    d.comments = followLines(d.comments, d.on, b.content);
    // An open comment box goes with its line, or its selection, too.
    followOpen(d, d.on, b.content);
    d.on = b.content;
  }
  if (!item.answered) keepReviewDraft(item.id, item.revision ?? 1, d);
  // An app review keeps its app’s frame across it (#1726): only what’s around the app changes.
  const rerender = () => rerenderAround(item.id, node, () => renderBlock(item, ctx));
  const compose = (key) => {
    startComment(d, key);
    rerender();
  };
  // Closing a comment box puts focus back where it was opened: the line, or the text selected in Preview.
  const closeComposer = (key) => {
    stopComment(d);
    const n = rerender();
    if (typeof key === 'object' && key) return focusQuote(n, key);
    /** @type {HTMLElement | null} */ (n.querySelector(`.g-mark[data-line="${CSS.escape(String(key))}"]`))?.focus();
  };
  const done = item.answered;
  // After the agent changed the draft on screen (blocks.mjs, track), the diff is from the text the person first saw,
  // unless that is exactly the agent’s own previous, whose diff the review offers as it always did. The change alone
  // never switches Preview to Lines: which view is open stays the person’s.
  const stale = done ? null : (seen.get(item.id)?.stale ?? null);
  const saw = stale && b.format !== 'app' ? String(stale.block.content ?? '') : null;
  const since = saw !== null && saw !== b.previous ? saw : null;
  const before = since ?? b.previous;
  const hasDiff = since !== null || !!b.previous;
  const mode = viewOf(item, b, d, !!b.previous);
  const isDiff = hasDiff && d.view === 'diff' && mode === 'lines';
  const views = [];
  if (b.format === 'markdown')
    views.push(
      seg(
        'View',
        [
          ['preview', 'Preview'],
          ['lines', 'Lines'],
        ],
        mode,
        (m) => {
          setView(item, b, d, /** @type {'preview' | 'lines'} */ (m));
          return rerender();
        },
      ),
    );
  if (hasDiff && mode === 'lines') {
    // One count, written “revision N” in the header, the receipt and the bar (#2214).
    const diff = since !== null ? 'Changes since you looked' : `Diff revision ${revisionOf(item, b) - 1} → ${revisionOf(item, b)}`;
    const plain = since !== null ? 'Current' : `Revision ${revisionOf(item, b)}`;
    views.push(
      seg(
        'Changes',
        [
          ['diff', diff],
          ['plain', plain],
        ],
        isDiff ? 'diff' : 'plain',
        (v) => {
          d.view = v;
          return rerender();
        },
      ),
    );
  } else views.push(h('span.small.dim', `Revision ${revisionOf(item, b)}`));
  const full = b.format === 'app' ? null : fullScreen(item.id, rerender);
  const [hd, titleId] = head(b, [...views, full?.btn], `Review · ${{ markdown: 'Markdown', code: 'Code', app: 'App' }[b.format]}`);
  hd.querySelector('.title').classList.add('mono');
  hd.querySelector('.title').style.fontSize = '13px';
  // A review takes the transcript’s width (#179); box is what goes full screen.
  const box = h('div.rv-box', hd, answerReceipt(item));
  const node = h('div.rv-wide', { 'aria-labelledby': titleId }, box);
  queueMicrotask(holdPlace(item, node, onPage, d.on));
  requestAnimationFrame(keepBlockFocus(item.id, onPage, d.on));
  full?.fit(node, box, titleId);

  // A thread whose text went in a revision is on no line of this one (#2213).
  const threadsAt = (key) => onDraft(b).filter((t) => (b.format === 'app' ? t.anchor === key : t.line === key));
  const draftsAt = (key) => d.comments.filter((c) => (b.format === 'app' ? c.anchor === key : c.line === key));
  // correct: the person’s correction of a comment they sent (#858), which doesn’t answer the block again.
  const correct = (threadId, text) => ctx.act('@correct', { threadId, text });
  const closed = item.closed?.by === 'agent' || Boolean(item.deletedAgent);
  const threadBox = (key) => threadsFor(key, { b, d, done, closed, rerender, closeComposer, correct, itemId: item.id });

  if (b.format === 'app') box.append(reviewApp(b, { itemId: item.id, d, done, rerender, threadBox }));
  else if (mode === 'preview') {
    const all = [...onDraft(b), ...d.comments];
    // The lines with threads or drafts, and a line’s open comment box, which a revision can leave on a line (#123).
    const keys = [...new Set([...all.map((x) => x.line), d.composing].filter((n) => typeof n === 'number'))].sort((x, y) => x - y);
    const ranged = all.filter((x) => typeof x.col === 'number');
    // A click that selects nothing chooses its line: Lines, with that line’s comment box open.
    const pick = (line) => {
      setView(item, b, d, 'lines');
      compose(line);
    };
    box.append(renderPreview(b.content, { item, threadId: ctx.threadId, done, keys, composing: d.composing, ranged, threadBox, comment: compose, pick }));
  } else {
    const lines = splitLines(b.content);
    const doc = h('div.rv-doc', { class: b.format === 'code' ? 'code-doc code' : '', role: 'list', 'aria-label': 'Lines' });
    const rows = isDiff ? diffLines(splitLines(before), lines) : lines.map((t, i) => ({ t, kind: 'same', n: i + 1 }));
    if (rows.some((r) => (r.n ?? r.o ?? 0) > 99)) doc.classList.add('wide-ln');
    // Markdown renders by block (a table, list or fence as a whole), with a target per line inside it.
    const groups = b.format === 'markdown' ? groupReviewLines(rows) : rows.map((r) => ({ type: 'line', depth: 0, unit: rowUnit(r) }));
    const marked = (u) => u.lines.some((k) => threadsAt(k).length || draftsAt(k).length);
    const unitClass = (u) => [u.kind === 'same' ? '' : u.kind, marked(u) ? 'marked' : ''].join(' ');
    // The line is the comment target: clicking it, or its gutter mark (the button keyboards and screen
    // readers reach), opens its comment box. A click on a link or a thread inside it does its own thing.
    const gutter = (u, cls = '') => {
      const n = String(u.key ?? u.rows[0].o);
      if (done || u.key === null) return h(`span.g-ln${cls}`, h('span.sr-only', u.key === null ? 'Removed line ' : 'Line '), n);
      return h(
        `span.g-ln${cls}`,
        h(
          'button.g-mark',
          { type: 'button', 'aria-label': `Comment on line ${u.key}`, dataset: { line: n }, onclick: () => compose(u.key) },
          n,
          h('span.dot', { 'aria-hidden': 'true' }),
        ),
      );
    };
    const onLine = (u, el = null) =>
      done || u.key === null
        ? null
        : (e) => {
            if (el && e.target.closest('.rv-u') !== el) return;
            if (e.target.closest('a, button, textarea, input, summary, .term, .rv-thread') || getSelection()?.toString()) return;
            compose(u.key);
          };
    // A box opened on a selection in Preview shows under its first line here, so a change of view never closes it.
    const onSelection = (k) => (typeof d.composing === 'object' && d.composing?.line === k ? threadBox(d.composing) : []);
    const threadsOf = (u) => u.lines.flatMap((k) => [...threadBox(k), ...onSelection(k)]);
    // A thread under a line is an item of the Lines list too, so the list holds only its items (#858: axe’s
    // aria-required-children, once a thread has a button).
    const listed = (/** @type {HTMLElement[]} */ els) => {
      for (const el of els) el.setAttribute('role', 'listitem');
      return els;
    };
    const quoted = (depth) => (depth ? `quote q${Math.min(depth, 3)}` : '');
    // code: a line of a fence, drawn as part of one code box ('first' carries the language label).
    // raw: a line shown as its source, such as a changed fence marker or delimiter row in a diff.
    const lineRow = (u, depth, { code = null, raw = false } = {}) => {
      const t = u.rows[0].t;
      const heading = !code && !raw && b.format === 'markdown' && /^#{1,6}\s/.test(t);
      const text = heading ? t.replace(/^#{1,6}\s+/, '') : t;
      const plain = b.format !== 'markdown' || code || raw;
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
    };
    // A hidden line (a delimiter row, a fence marker) that a diff changed shows as its source, so the
    // change is visible; an unchanged one shows only its threads.
    const hiddenRow = (r, depth) => {
      if (r.kind !== 'same') return lineRow(rowUnit(r), depth, { raw: true });
      return r.n === undefined ? [] : listed(threadBox(r.n));
    };
    const hiddenRows = (rs, depth) => rs.map((r) => hiddenRow(r, depth));
    // A table or list renders whole. Each row or item gets its own gutter, positioned in the gutter
    // column, and its threads right after it. If the rendered rows or items don't match the targets,
    // the block is drawn line by line, as before.
    const blockRows = (g) => {
      const box = h('div.tx.md', { class: quoted(g.depth), html: trusted(renderMarkdown(g.source, { folds: false, pageOrigin: location.origin, files })) });
      const els = [...box.querySelectorAll(g.type === 'table' ? 'tr' : 'li')];
      const matches =
        els.length === g.units.length && (g.type === 'table' || g.units.every((u, i) => words(els[i].textContent ?? '').startsWith(itemWords(u))));
      if (!matches) return g.rows.map((r) => lineRow(rowUnit(r), g.depth));
      const cols = box.querySelector('tr')?.children.length ?? 1;
      const [units, rows] = g.type === 'table' ? withDelimiter(box, g, els, cols) : [g.units, els];
      units.forEach((u, i) => {
        const el = rows[i];
        el.className = ['rv-u', unitClass(u), onLine(u) ? 'can-c' : ''].join(' ').trim();
        const click = onLine(u, el);
        if (click) el.addEventListener('click', click);
        // A table row's gutter goes in a cell of its own, so it isn't part of a column header's name.
        if (g.type === 'table') el.prepend(h('td.rv-gut', gutter(u, '.g-abs')));
        else el.prepend(gutter(u, '.g-abs'));
        const threads = threadsOf(u);
        if (!threads.length) return;
        if (g.type === 'table') el.after(h('tr.rv-thread-row', h('td.rv-gut'), h('td', { colspan: String(cols) }, threads)));
        else el.append(...threads);
      });
      return [h('div.rv-line.rv-block', { role: 'listitem' }, h('span.g-ln', { 'aria-hidden': 'true' }), box), hiddenRows(g.hidden, g.depth).flat()];
    };
    // A Mermaid or math fence renders whole, with one comment target for its lines, unless a diff changed it (#179).
    const wholeFence = (g) => (g.lang === 'mermaid' || g.lang === 'math') && [...g.hidden, ...g.units.flatMap((u) => u.rows)].every((r) => r.kind === 'same');
    const fenceRow = (g) => {
      const rows = [g.hidden[0], ...g.units.flatMap((u) => u.rows), ...g.hidden.slice(1)];
      const u = { key: g.hidden[0].n, lines: rows.map((r) => r.n), kind: 'same', rows };
      const md = h('div.tx.md', { class: quoted(g.depth), html: trusted(renderMarkdown(rows.map((r) => r.t).join('\n'))) });
      return [
        h('div.rv-line.rv-block', { role: 'listitem', class: [unitClass(u), onLine(u) ? 'can-c' : ''].join(' '), onclick: onLine(u) }, gutter(u), md),
        listed(threadsOf(u)),
      ];
    };
    for (const g of groups) {
      if (g.type === 'line') doc.append(...lineRow(g.unit, g.depth).flat());
      else if (g.type === 'code' && wholeFence(g)) doc.append(...fenceRow(g).flat(2));
      else if (g.type === 'code') {
        const [open, ...close] = g.hidden;
        doc.append(...hiddenRows([open], g.depth).flat(2));
        g.units.forEach((u, i) => {
          const code = { first: i === 0, last: i === g.units.length - 1, lang: g.lang === 'math' ? '' : g.lang };
          doc.append(...lineRow(u, g.depth, { code }).flat());
        });
        doc.append(...hiddenRows(close, g.depth).flat(2));
      } else doc.append(...blockRows(g).flat(2));
    }
    box.append(doc);
    // Diagrams and math draw once the lines are on the page.
    queueMicrotask(() => enhanceMarkdown(doc));
  }

  if (done) {
    box.append(h('div.block-foot', h('span.answered-note', icon('check', 'i-sm'), `${item.answer.voice} · ${timeOf(item.answer.at)}`), outcomeLine(item)));
  } else {
    const verdicts = [
      ['comment', 'Comment'],
      ['approve', 'Approve'],
      ['request_changes', 'Request changes'],
    ];
    const err = h('span');
    const setError = (m) => {
      d.error = m;
      err.replaceChildren(errLine(m) ?? '');
    };
    setError(d.error);
    box.append(
      h(
        'div.block-foot.review-bar',
        h(
          'span.small',
          b.threads?.length ? h('b', threadsCount(b.threads)) : null,
          b.threads?.length && d.comments.length ? ' · ' : '',
          d.comments.length ? h('b', plural(d.comments.length, 'draft comment')) : b.threads?.length ? '' : h('span.dim', 'No comments yet'),
          reviewersOf(item, b),
        ),
        h('span.grow'),
        h(
          'span.seg',
          { role: 'radiogroup', 'aria-label': 'Verdict' },
          verdicts.map(([v, l]) =>
            h(
              'button',
              {
                type: 'button',
                role: 'radio',
                'aria-checked': String(d.verdict === v),
                onclick: () => {
                  d.verdict = v;
                  rerender();
                },
              },
              l,
            ),
          ),
        ),
        h(
          'button.btn.send',
          {
            type: 'button',
            onclick: () => {
              // A comment open for editing goes as last typed, and one typed but not yet added goes too.
              saveEdit(d);
              addComposing(d, b.format === 'app');
              submit(
                item,
                ctx,
                'submit',
                // moved and gone are only for the person: the agent gets each comment where it is now.
                { verdict: d.verdict, comments: d.comments.map(({ moved: _m, gone: _g, ...c }) => c) },
                setError,
              );
            },
          },
          'Submit review',
        ),
        err,
      ),
    );
  }
  if (saw !== null) box.append(revisedNote(revisionOf(item, b), isDiff ? null : () => showChanges(item, b, d, rerender)));
  return node;
}
