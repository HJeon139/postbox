// Catalog block renderers. Each takes a validated block and builds it with Postbox’s own DOM code, so
// nothing an agent sends becomes markup, a style or an attribute name. Answered blocks turn read-only
// and show what you chose. Drafts (selections, typed text, review comments) survive re-renders.

import './md-images.mjs';
import './press-pictures.mjs';
import { ASKING } from '/shared/catalog.mjs';
import { renderMarkdown } from '/shared/markdown.mjs';
import { own } from '/shared/state-assets.mjs';
import { onPageOrigin } from '/shared/urls.mjs';
import { asDrawn, closing } from './block-close.mjs';
import { draft, drafts } from './block-drafts.mjs';
import { keepBlockFocus } from './block-focus.mjs';
import { head } from './block-head.mjs';
import { invalidBlock } from './block-invalid.mjs';
import { choiceKeys } from './choice-keys.mjs';
import { fitChoiceOptions } from './choice-layout.mjs';
import { codeBox, copyControls, showFilename } from './code-block.mjs';
import { h, icon, plural, timeOf, trusted } from './dom.mjs';
import { formField } from './form-field.mjs';
import { guarded } from './md-slow.mjs';
import { startProgressClock, tickProgress } from './progress-clock.mjs';
import { renderReview } from './review.mjs';
import { markSent, sentNow, unmarkSent } from './review-draft.mjs';
import { forgetReviewDraft, keepReviewDraft } from './review-draft-store.mjs';
import { whole } from './review-whole.mjs';
import { scrollStop } from './scroll-stop.mjs';
import { fmtCell } from './table-cells.mjs';
import { scrollFrame } from './table-scroll.mjs';
import { sortedRows } from './table-sort.mjs';

// What the person is answering (#123): the revision of each open choice, form, confirm or review the page last drew.
// The answer says which revision it’s for, so one the agent replaced before the page drew it is refused instead of
// landing on text they didn’t see. When the page draws a newer revision, it says so at once, with the diff from the
// text they saw (stale), and their next click answers what’s on screen: a change never costs a click to find out.
/** @type {Map<string, { revision: number, block: unknown, stale: { block: unknown, revision: number } | null }>} */
const seen = new Map();
/** @param {import('/shared/stored-types.mjs').Item} item */
function track(item) {
  if (!ASKING.has(item.block?.type ?? '') || item.answered) return void seen.delete(item.id);
  const rev = item.revision ?? 1;
  const s = seen.get(item.id);
  if (!s) return void seen.set(item.id, { revision: rev, block: item.block, stale: null });
  if (rev <= s.revision) return;
  // The diff is from the first version the page showed, however many revisions arrive before the person answers, so a
  // change in one of them is never hidden by the next. A refusal’s error, from before this version arrived, is moot.
  Object.assign(s, { revision: rev, block: item.block, stale: s.stale ?? { block: s.block, revision: s.revision } });
  const d = drafts.get(item.id);
  if (d) d.error = null;
}
// A choice, form or confirm the agent changed after the page showed it says so in its header, beside its kind: there it
// moves no button, and nothing is below them (the owner, 12 December 2026). It never takes focus: it reports, and asks
// nothing. A review shows its new revision’s number there instead.
const SAYS_CHANGED = new Set(['choice', 'form', 'confirm']);
/** @param {import('/shared/stored-types.mjs').Item} item */
const staleNote = (item) =>
  SAYS_CHANGED.has(item.block?.type ?? '') && seen.get(item.id)?.stale && !item.answered && !item.closed
    ? h('span.small.dim.stale-note', { id: `${item.id}-stale`, role: 'status' }, 'Changed', h('span', ' since you first saw it'))
    : null;
const md = (src, cls = '') => h(`div.md${cls}`, { html: trusted(renderMarkdown(src)) });

/**
 * @param {import('/shared/stored-types.mjs').Item} item  a transcript item of kind "block"
 * @param {{ act(action, values): Promise<unknown>, threadId: string }} ctx
 */
export function renderBlock(item, ctx) {
  if (!item.valid || !item.block?.type) return invalidBlock(item);
  item = whole(item);
  const b = /** @type {{ type: string }} */ (item.block);
  track(item);
  // An agent’s update keeps the person’s focus on the same control (#2241). A review notes its own: its lines move.
  if (b.type !== 'review') requestAnimationFrame(keepBlockFocus(item.id));
  const r = RENDER[b.type];
  const node = r(b, asDrawn(item), ctx);
  closing(node, item, (setError) => submit(item, ctx, 'dismiss', {}, setError));
  const note = staleNote(item);
  if (note) node.querySelector('.block-head > .kind')?.before(note);
  node.classList.add('block');
  node.setAttribute('role', 'group');
  node.dataset.blockItem = item.id;
  return node;
}

/** @param {import('/shared/stored-types.mjs').Item} item */
function answeredNote(item) {
  return h('span.answered-note', icon('check', 'i-sm'), `Answered at ${timeOf(item.answer?.at)} · only a new block, or an update to it, can ask again`);
}
// A result the agent reported on an answered choice, form, confirm or review (#94, #106), under your answer.
/** @param {import('/shared/stored-types.mjs').Item} item */
const outcomeLine = (item) => (item.answered && item.block?.outcome ? h('div.outcome', icon('check', 'i-sm'), md(item.block.outcome)) : null);
const errLine = (msg) => (msg ? h('span.err', { role: 'alert' }, icon('warn'), msg) : null);

/** @param {import('/shared/stored-types.mjs').Item} item @param {Set<any>} [only]  the draft comments a part of a review’s long send sends (#2217) */
async function submit(item, ctx, action, values, setError, only) {
  setError(null);
  const s = seen.get(item.id);
  const asked = s?.revision ?? item.revision ?? 1;
  // Dismissing a review sends none of its draft: the words are the person’s still if its agent opens it again (#2217).
  const d = item.block?.type === 'review' && action === 'dismiss' ? null : drafts.get(item.id);
  const sent = markSent(d, asked, only);
  // Kept as sent, so a reload while it’s on its way knows what it took (#2215).
  const keep = () => item.block?.type === 'review' && d && keepReviewDraft(item.id, asked, d);
  keep();
  try {
    await ctx.act(action, values, asked);
    // Revised while this answer was on its way: every revision draws from this one draft, so what the person started
    // on the newer one stays (#518). What this answer sent leaves it where that revision is drawn (reviewDraft).
    if ((seen.get(item.id)?.revision ?? 0) > asked) return;
    sentNow(drafts, item, sent);
    if (d) forgetReviewDraft(item.id);
    seen.delete(item.id);
  } catch (e) {
    if (e.code === 'answered') return; // answered already, by a double click or another tab: it redraws from that (#2003)
    unmarkSent(d, sent);
    // With no status the server never answered, as when the page is left: the send may have landed, so it’s kept as sent.
    if (e.status) keep();
    // A refusal for a revision the page hasn’t drawn yet says so; the new version, with its notice, replaces it as it arrives.
    // A code says what the refusal was to what sent it: a long review’s part the server has with other comments (#2217).
    setError(e.message, e.fieldErrors, e.code);
  }
}

// ── Components ──────────────────────────────────────────────────────────────────────────

const RENDER = {
  /** @param {import('/shared/stored-types.mjs').Item} item */
  choice(b, item, ctx) {
    const d = draft(item.id, () => ({ selected: [], other: '', otherOn: false, error: null }));
    // A pick the agent’s new version dropped (#123) isn’t shown, counted or sent.
    d.selected = d.selected.filter((id) => b.options.some((o) => o.id === id));
    if (!b.other) d.otherOn = false;
    const done = !!item.answered;
    const values = done ? (item.answer?.values ?? {}) : {};
    const chosen = done ? new Set(Array.isArray(values.selected) ? values.selected : []) : new Set(d.selected);
    const [hd, titleId] = head(b, [], b.multiple ? 'Choice · several' : 'Choice');
    const node = h('div', { class: done ? 'answered' : '', 'aria-labelledby': titleId });
    // A pick re-renders the block; focus goes back to the same option so the keyboard keeps its place.
    const rerender = () => {
      const active = /** @type {HTMLElement | null} */ (document.activeElement);
      const n = node.contains(active) ? active?.dataset.n : null;
      const next = renderBlock(item, ctx);
      node.replaceWith(next);
      if (n) next.querySelector(`.chip[data-n="${n}"]`)?.focus();
    };
    const chips = fitChoiceOptions(h('div.chips', { role: b.multiple ? 'group' : 'radiogroup', 'aria-labelledby': titleId }));
    const opts = [...b.options, ...(b.other ? [{ id: '__other', label: b.other.label }] : [])];
    opts.forEach((o, i) => {
      let on = chosen.has(o.id);
      if (o.id === '__other') on = done ? !!values?.other : d.otherOn;
      chips.append(
        h(
          'button.chip',
          {
            type: 'button',
            disabled: done,
            class: on ? 'on' : '',
            role: b.multiple ? null : 'radio',
            'aria-checked': b.multiple ? null : String(on),
            'aria-pressed': b.multiple ? String(on) : null,
            dataset: { n: String(i + 1), part: `option:${o.id}` },
            onclick: () => {
              if (o.id === '__other') {
                d.otherOn = !d.otherOn;
                if (!b.multiple && d.otherOn) d.selected = [];
              } else if (b.multiple) {
                d.selected = on ? d.selected.filter((x) => x !== o.id) : [...d.selected, o.id];
              } else {
                d.selected = [o.id];
                d.otherOn = false;
              }
              rerender();
            },
          },
          on ? icon('check') : null,
          o.description ? h('span.chip-text', h('span', o.label), h('span.chip-desc', o.description)) : o.label,
        ),
      );
    });
    const body = h('div.block-body', b.prompt ? md(b.prompt) : null, chips);
    if (b.other && (done ? values?.other : d.otherOn)) {
      const fid = `${item.id}-other`;
      body.append(
        h(
          'div.field',
          h('label.label', { for: fid }, b.other.label),
          h('input.input', {
            id: fid,
            value: done ? values?.other : d.other,
            placeholder: b.other.placeholder ?? '',
            disabled: done,
            oninput: (e) => {
              d.other = e.target.value;
            },
          }),
        ),
      );
    }
    if (done) body.append(answeredNote(item), outcomeLine(item) ?? '');
    node.append(hd, body);
    if (!done) {
      const n = d.selected.length + (d.otherOn && d.other.trim() ? 1 : d.otherOn ? 1 : 0);
      const label = b.submitLabel ?? (b.multiple ? (n ? `Send ${plural(n, 'choice')}` : 'Send choices') : 'Send choice');
      const err = h('span');
      const setError = (m) => {
        d.error = m;
        err.replaceChildren(errLine(m) ?? '');
      };
      setError(d.error);
      node.append(
        h(
          'div.block-foot',
          h(
            'button.btn.send',
            {
              type: 'button',
              dataset: { part: 'send' },
              onclick: () => submit(item, ctx, 'choose', { selected: d.selected, ...(d.otherOn ? { other: d.other } : {}) }, setError),
            },
            label,
          ),
          !b.multiple ? h('span.small.dim', `or press 1–${Math.min(9, opts.length)}`) : null,
          err,
        ),
      );
      choiceKeys(node, chips, b.multiple);
    }
    return node;
  },

  /** @param {import('/shared/stored-types.mjs').Item} item */
  form(b, item, ctx) {
    const d = draft(item.id, () => ({
      values: Object.fromEntries(b.fields.map((f) => [f.id, f.default ?? (f.kind === 'toggle' ? false : '')])),
      errors: {},
      error: null,
    }));
    // A field the agent’s new version added (#123) starts from its default, as it would have.
    for (const f of b.fields) if (!Object.hasOwn(d.values, f.id)) d.values[f.id] = f.default ?? (f.kind === 'toggle' ? false : '');
    const done = !!item.answered;
    const vals = done ? (item.answer?.values ?? {}) : d.values;
    const [hd, titleId] = head(b);
    const grid = h('div.form-grid');
    // rerender is set below, once the form’s node is built.
    for (const f of b.fields) grid.append(formField(f, { itemId: item.id, vals, d, done, rerender: () => rerender() }));
    const node = h(
      'div',
      { class: done ? 'answered' : '', 'aria-labelledby': titleId },
      hd,
      h('div.block-body', b.prompt ? md(b.prompt) : null, grid, done ? answeredNote(item) : null, outcomeLine(item)),
    );
    // submit() clears the error (one re-render) before it sets the new one, so replace the copy on screen now.
    const rerender = () => {
      const live = node.isConnected ? node : document.querySelector(`[data-block-item="${CSS.escape(item.id)}"]`);
      live?.replaceWith(renderBlock(item, ctx));
    };
    if (!done) {
      const setError = (m, fieldErrors) => {
        d.error = m;
        d.errors = fieldErrors ?? {};
        rerender();
        const first = Object.keys(d.errors)[0];
        if (first) document.getElementById(`${item.id}-${first}`)?.focus();
      };
      node.append(
        h(
          'div.block-foot',
          h(
            'button.btn.send',
            {
              type: 'button',
              dataset: { part: 'send' },
              // Only this version’s fields: one the agent removed meanwhile isn’t sent.
              onclick: () => submit(item, ctx, 'submit', Object.fromEntries(b.fields.map((f) => [f.id, own(d.values, f.id)])), setError),
            },
            b.submitLabel ?? 'Send form',
          ),
          errLine(d.error),
        ),
      );
    }
    return node;
  },

  /** @param {import('/shared/stored-types.mjs').Item} item */
  table(b, item, ctx) {
    const d = draft(item.id, () => ({ sort: null, dir: 1, expanded: false, left: 0, top: 0 }));
    const [hd, titleId] = head(b, [
      h('span.small.dim', plural(b.rows.length, 'row')),
      h(
        'button.btn.icon.sm',
        {
          type: 'button',
          'aria-label': d.expanded ? 'Collapse table' : 'Expand table',
          'aria-pressed': String(d.expanded),
          dataset: { part: 'expand' },
          onclick: () => {
            d.expanded = !d.expanded;
            node.replaceWith(renderBlock(item, ctx));
          },
        },
        icon('expand'),
      ),
    ]);
    const rows = sortedRows(b.rows, b.columns, d.sort, d.dir);
    const status = h('span.sr-only', { role: 'status' });
    const th = (c) => {
      const sortBtn = h(
        'button',
        {
          type: 'button',
          dataset: { part: `sort:${c.id}` },
          onclick: () => {
            d.dir = d.sort === c.id ? -d.dir : 1;
            d.sort = c.id;
            const n = renderBlock(item, ctx);
            node.replaceWith(n);
            n.querySelector('th[aria-sort] button')?.focus();
          },
        },
        c.label,
        icon(d.sort === c.id ? 'sortdown' : 'sort', 'i-sm'),
      );
      const label = c.sortable === false ? h('span', { style: { padding: '8px 12px', display: 'block' } }, c.label) : sortBtn;
      return h('th', { class: c.kind === 'number' ? 'num' : '', 'aria-sort': d.sort === c.id ? (d.dir > 0 ? 'ascending' : 'descending') : null }, label);
    };
    const tr = (r) => {
      const cells = b.columns.map((c) => h('td', { class: c.kind === 'number' ? 'num' : '' }, fmtCell(own(r.cells, c.id), c)));
      const actionCell = b.rowAction
        ? h(
            'td.act',
            h(
              'button.btn.sm.ghost',
              {
                type: 'button',
                dataset: { part: `row:${r.id}` },
                onclick: () =>
                  ctx.act(b.rowAction.id, { rowId: r.id }).catch((e) => {
                    status.textContent = e.message;
                  }),
              },
              b.rowAction.label,
            ),
          )
        : null;
      return h('tr', cells, actionCell);
    };
    const table = h(
      'table.tbl',
      { 'aria-labelledby': titleId },
      h('thead', h('tr', b.columns.map(th), b.rowAction ? h('th', h('span.sr-only', 'Action')) : null)),
      h('tbody', rows.map(tr)),
    );
    // A tab stop, and “scrolls” in its name, only while it scrolls (#1968).
    const title = b.title ?? 'Table';
    const wrap = scrollStop(h('div.tbl-wrap', { role: 'region', style: d.expanded ? { maxHeight: 'none' } : {} }, table), {
      scrolls: `${title}, scrolls`,
      fits: title,
    });
    const node = h('div', { 'aria-labelledby': titleId }, hd, scrollFrame(wrap, d), status);
    return node;
  },

  /** @param {import('/shared/stored-types.mjs').Item} item */
  progress(b, item) {
    const done = b.steps.filter((s) => s.state === 'done').length;
    const updated = h('span.small.dim', { dataset: { since: String(item.updatedAt ?? item.at), sinceKind: 'updated' } });
    const [hd, titleId] = head(b, [h('span.small.dim', `${done} of ${b.steps.length}`), updated]);
    const glyph = { done: 'g-done', running: 'g-running', pending: 'g-pending', failed: 'g-failed', stalled: 'g-stalled' };
    const node = h(
      'div',
      { 'aria-labelledby': titleId, dataset: { progress: item.sessionId ?? '', updatedAt: String(item.updatedAt ?? item.at) } },
      hd,
      h(
        'div.block-body',
        h(
          'ol.progress',
          b.steps.map((s) => {
            // How far along: “2 of 4 papers”, or a percent, with a thin bar.
            const pct = s.progress ? (s.progress.done / s.progress.total) * 100 : s.percent;
            const count = s.progress
              ? `${s.progress.done.toLocaleString('en-US')} of ${s.progress.total.toLocaleString('en-US')}${s.progress.unit ? ` ${s.progress.unit}` : ''}`
              : typeof s.percent === 'number'
                ? `${s.percent}%`
                : null;
            const started = item.stepTimes?.[s.id]?.startedAt ?? item.at;
            return h(
              'li',
              { dataset: { s: s.state } },
              h(`span.g.${glyph[s.state] ?? 'g-pending'}`, { role: 'img', 'aria-label': stateName(s.state) }),
              h(
                'span.t',
                s.label,
                s.detail ? (s.state === 'failed' ? h('span.err', s.detail) : h('span.dim.small', ` · ${s.detail}`)) : null,
                count || s.eta
                  ? h('span.p-count.small.dim', [count, s.eta && s.state === 'running' ? `${s.eta} left` : null].filter(Boolean).join(' · '))
                  : null,
                typeof pct === 'number'
                  ? h('span.bar.p-bar', { 'aria-hidden': 'true' }, h('i', { style: { width: `${Math.max(0, Math.min(100, pct))}%` } }))
                  : null,
              ),
              // A running step shows how long it’s been going, live; a finished one, how long it took.
              s.state === 'running' || s.state === 'stalled'
                ? h('span.small.dim', { dataset: { since: String(started), sinceKind: s.state } })
                : h('span.small.dim', s.duration ?? ''),
            );
          }),
        ),
      ),
    );
    tickProgress(node);
    startProgressClock();
    return node;
  },

  card(b, _item, ctx) {
    const [hd, titleId] = head(b);
    const status = h('span');
    return h(
      'div',
      { 'aria-labelledby': titleId },
      hd,
      h(
        'div.block-body',
        b.body ? md(b.body) : null,
        b.facts?.length
          ? h(
              'dl.facts',
              b.facts.map((f) => [h('dt', f.label), h('dd', fmtCell(f.value))]),
            )
          : null,
      ),
      b.actions?.length
        ? h(
            'div.block-foot',
            b.actions.map((a) =>
              h(
                'button.btn',
                {
                  type: 'button',
                  dataset: { part: `action:${a.id}` },
                  onclick: () => ctx.act(a.id, {}).catch((e) => status.replaceChildren(errLine(e.message))),
                },
                a.label,
              ),
            ),
            status,
          )
        : null,
    );
  },

  /** @param {import('/shared/stored-types.mjs').Item} item */
  confirm(b, item, ctx) {
    const done = !!item.answered;
    const [hd, titleId] = head(b);
    const err = h('span');
    const setError = (m) => err.replaceChildren(errLine(m) ?? '');
    const node = h(
      'div',
      { class: done ? 'answered' : '', 'aria-labelledby': titleId, style: done ? {} : { borderColor: 'var(--accent)' } },
      h(
        'div.block-head',
        done ? null : h('span.g.g-needs', { 'aria-hidden': 'true' }),
        h('span.title.grow', { id: titleId }, b.title ?? 'Confirm'),
        h('span.kind', 'Confirm'),
      ),
      h(
        'div.block-body',
        md(b.statement),
        done
          ? h(
              'span.answered-note',
              icon('check', 'i-sm'),
              item.answer?.action === 'confirm' ? `Confirmed at ${timeOf(item.answer?.at)}` : `Not confirmed · ${timeOf(item.answer?.at)}`,
            )
          : null,
        outcomeLine(item),
      ),
    );
    hd.remove();
    if (!done)
      node.append(
        h(
          'div.block-foot',
          h('button.btn', { type: 'button', dataset: { part: 'confirm' }, onclick: () => submit(item, ctx, 'confirm', {}, setError) }, b.confirmLabel),
          h('button.btn', { type: 'button', dataset: { part: 'cancel' }, onclick: () => submit(item, ctx, 'cancel', {}, setError) }, b.cancelLabel ?? 'Cancel'),
          err,
        ),
      );
    return node;
  },

  image(b) {
    const [hd, titleId] = head(b);
    return h(
      'div.img-block',
      { 'aria-labelledby': titleId },
      hd,
      h(
        'div.block-body',
        guarded(
          h(
            'figure',
            h('img', {
              src: onPageOrigin(b.src, location.origin),
              alt: b.alt,
              width: b.width ?? null,
              height: b.height ?? null,
              loading: 'lazy',
              referrerpolicy: 'no-referrer',
              // A failed image says so, in place of a broken-image icon (#180). The alt text stays as the description.
              onerror: (e) => e.target.replaceWith(h('p.err.img-failed', icon('warn'), `This image couldn’t load. It shows: ${b.alt}`)),
            }),
            h('figcaption', b.caption ? `${b.caption} · ` : '', `From ${new URL(b.src).host}`),
          ),
        ),
      ),
    );
  },

  code(b) {
    const [hd, titleId] = head(b, copyControls(b), b.language ? `Code · ${b.language}` : 'Code');
    showFilename(hd, b);
    return h('div', { 'aria-labelledby': titleId }, hd, codeBox(b));
  },

  review: (b, item, ctx) => renderReview(b, item, ctx, { draft, seen, renderBlock, head, submit, errLine, outcomeLine }),
  app(_b) {
    return h('div', h('div.block-body', h('p.dim', 'Apps appear in their own frame.')));
  },
};

// ── Progress blocks: times that move ─────────────────────────────────────────────────────

const stateName = (s) => s[0].toUpperCase() + s.slice(1);
