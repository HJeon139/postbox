// The review block’s renderer, moved out of app/js/blocks.mjs. blocks.mjs imports this module, so the helpers it
// shares with the other renderers come in as kit: draft, seen, renderBlock, head, submit, errLine and
// outcomeLine.

import { diffLines } from '/shared/line-diff.mjs';
import { renderMarkdown } from '/shared/markdown.mjs';
import { splitLines } from '/shared/review-diff.mjs';
import { reviewFileKeys } from '/shared/review-files.mjs';
import { followLines } from '/shared/review-follow.mjs';
import { groupReviewLines, rowUnit } from '/shared/review-lines.mjs';
import { enhanceMarkdown } from './apps.mjs';
import { keepBlockFocus } from './block-focus.mjs';
import { h, trusted } from './dom.mjs';
import { rerenderAround, reviewApp } from './review-app.mjs';
import { reviewFoot } from './review-bar.mjs';
import { followOpen, newReviewDraft, reviewDraft, startComment, stopComment } from './review-draft.mjs';
import { keepReviewDraft } from './review-draft-store.mjs';
import { reviewBox } from './review-head.mjs';
import { threadsInItem } from './review-places.mjs';
import './review-press.mjs';
import { holdFull } from './review-full-hold.mjs';
import { inlineMd, itemWords, words } from './review-inline.mjs';
import { drawnOn } from './review-mark.mjs';
import { openSaid } from './review-one-line.mjs';
import { focusQuote, renderPreview } from './review-preview.mjs';
import { comparedWith, inDraft, viewed, writingIn } from './review-revisions.mjs';
import { keepSelection } from './review-selection.mjs';
import { withDelimiter } from './review-table.mjs';
import { hasPlace, threadsAlone, threadBox as threadsFor } from './review-threads.mjs';
import { viewOf } from './review-view.mjs';
import { lostNote, restNote, saidSince, writesIn } from './review-whole.mjs';
// ── Review ──────────────────────────────────────────────────────────────────────────────
// Markdown is read in Preview, and commented on by selection there or line by line in Lines (#179); code is
// commented line by line; apps by the anchors they register. Comments stay drafts until you submit them all with a
// verdict. A revision shows as a diff, with each of your comments marked resolved or open.

export function renderReview(now, item, ctx, kit) {
  const { draft, seen, renderBlock, head } = kit;
  const mine = reviewDraft(item, now.content, draft);
  // An older revision is read in the draft’s place, with nothing of the person’s draft on it, and none of it changed.
  const past = viewed(item, now);
  const b = past ? { ...now, ...past.was, content: past.text ?? '', previous: undefined } : now;
  const d = past ? { ...newReviewDraft(b.content), mode: mine.mode, view: 'plain' } : mine;
  const files = reviewFileKeys(ctx.threadId, past?.files ?? item); // its own, or the older revision’s (#780, #2219)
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
  // Kept whole until a send lands (#2215): a reload while it’s on its way finds it, and leaves out what landed.
  if (!item.closed && !past) keepReviewDraft(item.id, item.revision ?? 1, d);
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
  // Only a dismissal or a withdrawal ends the person’s part: after a verdict it stays open for more (#2215). So does the
  // removal of its agent, who would hear nothing of it (#2217).
  const done = Boolean(item.closed || item.deletedAgent) || past !== null;
  // After the agent changed the draft on screen (blocks.mjs, track), the diff is from the text the person first saw. The
  // change alone switches no view: which is open stays the person’s.
  const compared = past || b.format === 'app' ? null : comparedWith(item, b, done ? null : (seen.get(item.id)?.stale ?? null));
  const mode = viewOf(item, b, d, !!b.previous);
  const isDiff = compared !== null && d.view === 'diff' && mode === 'lines';
  const { box, node } = reviewBox(b, mine, { item, mode, isDiff, compared, past, ctx, head, rerender });
  drawnOn(node, b.content);
  // Once it’s on the page: drawn again, the box there is kept (review-full.mjs).
  if (box.matches('.rv-full')) queueMicrotask(() => holdFull(document.querySelector('.rv-box.rv-full')));
  queueMicrotask(keepSelection(item.id));
  requestAnimationFrame(keepBlockFocus(item.id, onPage, d.on));

  writesIn(item, writingIn(item, mine));
  openSaid(item.id, b.threads ?? [], saidSince(item));
  const drafted = inDraft(item, now, mine, splitLines(now.content ?? '').length);
  const threads = past ? past.threads : drafted;
  const threadsAt = (key) => threads.filter((t) => (b.format === 'app' ? t.anchor === key : t.line === key));
  const draftsAt = (key) => d.comments.filter((c) => (b.format === 'app' ? c.anchor === key : c.line === key));
  // correct: the person’s correction of a comment they sent (#858), which doesn’t answer the block again.
  const correct = (threadId, text) => ctx.act('@correct', { threadId, text });
  const closed = item.closed?.by === 'agent' || Boolean(item.deletedAgent);
  // over: the review takes nothing more. closed: nor does it here, as on an older revision, whose threads are read.
  const over = Boolean(item.closed) || closed;
  const threadEnv = {
    b,
    d,
    mine,
    done,
    over,
    closed: closed || past !== null,
    past: past !== null,
    threads,
    rerender,
    closeComposer,
    correct,
    item,
    ctx,
    itemId: item.id,
  };
  const threadBox = (key) => threadsFor(key, threadEnv);
  const ended = () => {
    const foot = reviewFoot(item, now, mine, {
      done: Boolean(item.closed || item.deletedAgent),
      past: past !== null,
      over,
      ctx,
      kit,
      threads: drafted,
      rerender,
    });
    const rest = restNote(item, { threads: drafted, past: past !== null, isApp: b.format === 'app', threadId: ctx.threadId });
    box.append(...[lostNote(item), rest, foot].filter((x) => x !== null));
    return node;
  };

  const unread = past !== null && (past.text === null || b.format === 'app');
  const alone = unread ? threads : threads.filter((t) => !hasPlace(b, t));
  if (alone.length || unread) box.append(threadsAlone(alone, threadEnv));
  if (unread) return ended();
  if (b.format === 'app') {
    const app = reviewApp(b, { itemId: item.id, d, done, shown: threads, rerender, threadBox });
    const pins = app.querySelector('.rv-pins');
    box.append(app);
    queueMicrotask(() => enhanceMarkdown(pins));
  } else if (mode === 'preview') {
    const all = [...threads, ...d.comments];
    // The lines with threads or drafts, and a line’s open comment box, which a revision can leave on a line (#123).
    const keys = [...new Set([...all.map((x) => x.line), d.composing].filter((n) => typeof n === 'number'))].sort((x, y) => x - y);
    const ranged = all.filter((x) => typeof x.col === 'number' && (past || !x.outdated));
    // A click that selects nothing chooses its line: Lines, with that line’s comment box open.
    const pick = (line) => {
      d.mode = 'lines'; // for now, and not stored: they chose a line, not a view
      compose(line);
    };
    box.append(renderPreview(b.content, { item, files, done, keys, composing: d.composing, ranged, threadBox, comment: compose, pick }));
  } else {
    const lines = splitLines(b.content);
    const doc = h('div.rv-doc', { class: b.format === 'code' ? 'code-doc code' : '', role: 'list', 'aria-label': 'Lines' });
    const rows = isDiff ? diffLines(splitLines(compared.text), lines) : lines.map((t, i) => ({ t, kind: 'same', n: i + 1 }));
    if (rows.some((r) => (r.n ?? r.o ?? 0) > 99)) doc.classList.add('wide-ln');
    // Markdown renders by block (a table, list or fence as a whole), with a target per line inside it.
    const groups = b.format === 'markdown' ? groupReviewLines(rows) : rows.map((r) => ({ type: 'line', depth: 0, unit: rowUnit(r) }));
    const marked = (u) => u.lines.some((k) => threadsAt(k).some((t) => past || !t.outdated) || draftsAt(k).length);
    const unitClass = (u) => [u.kind === 'same' ? '' : u.kind, marked(u) ? 'marked' : ''].join(' ');
    // The line is the comment target: clicking it, or its gutter mark (the button keyboards and screen
    // readers reach), opens its comment box. A click on a link or a thread inside it does its own thing.
    const gutter = (u, cls = '') => {
      const n = String(u.key ?? u.rows[0].o);
      // Its line, or the one a removed line had, is how what’s read there is found again (review-mark.mjs).
      const dataset = u.key === null ? { old: n } : { line: n };
      if (done || u.key === null) return h(`span.g-ln${cls}`, { dataset }, h('span.sr-only', u.key === null ? 'Removed line ' : 'Line '), n);
      return h(
        `span.g-ln${cls}`,
        { dataset },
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
            if (e.target.closest('a, button, textarea, input, summary, .md-player, .term, .rv-thread') || getSelection()?.toString()) return;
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
        else threadsInItem(el, threads);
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

  return ended();
}
