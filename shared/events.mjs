// The event builder: turns what you did in a block into the one event the agent receives,
// { blockId, revision, action, values }, plus the short line shown in your voice ("Chose: weekly · Monday 9:00").
// It also validates form input and returns messages that say what to fix. Postbox writes every line in your voice
// from what was actually sent: an app’s own summary is kept apart, as a quote from the app (#51).

import { LIMITS, limitText } from './limits.mjs';
import { numberRange } from './number-range.mjs';
import { commentErrors } from './review-comments.mjs';
import { partOf, SEND_PART } from './review-parts.mjs';
import { cutText } from './text-parts.mjs';

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
const fmtNum = (n) => Number(n).toLocaleString('en-US');

/**
 * @param {{ type: string, id: string, [field: string]: any }} block   a block that passed validateBlock, or an app
 * @param {string} action
 * @param {object} values
 * @param {{ revision?: number }} [at]  the revision of the block that was answered (#123); apps have none
 * @returns {{ ok: true, event: { blockId: string, revision?: number, action: string, values: object, sent?: string, appSummary?: string },
 *           voice: string, quote?: string }
 *         | { ok: false, error: string, fieldErrors?: Record<string, string> }}
 *   For an app, sent is what Postbox counted in the values, and quote (appSummary in the event) is the app’s own
 *   summary, which is never the person’s words.
 */
export function buildEvent(block, action, values = {}, { revision } = {}) {
  const build = BUILDERS[block?.type];
  if (!build) return { ok: false, error: `Blocks of type “${block?.type}” don’t take actions.` };
  if (values === null || typeof values !== 'object' || Array.isArray(values)) return { ok: false, error: 'Values must be an object.' };
  const r = build(block, action, values);
  if (!r.ok) return r;
  const app = r.sent ? { sent: r.sent, ...(r.quote ? { appSummary: r.quote } : {}) } : {};
  return {
    ok: true,
    event: { blockId: block.id, ...(revision ? { revision } : {}), action, values: r.values, ...app },
    voice: r.voice,
    ...(r.quote ? { quote: r.quote } : {}),
  };
}

/** A size as people read it: “320 bytes”, “14 KB”, “1.2 MB”. @param {number} n */
export const sizeText = (n) =>
  n < 1024 ? `${fmtNum(n)} ${n === 1 ? 'byte' : 'bytes'}` : n < 1024 * 1024 ? `${fmtNum(Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

/**
 * What an app sent, as Postbox counts it (#51): the action, how many items each list holds, and the size. The app
 * can’t change it, so a summary that says 1,258 beside “pairs: 200 items” shows the difference.
 * @param {string} action @param {Record<string, unknown>} values
 */
export function sentFacts(action, values) {
  const lists = Object.entries(values).filter(([, v]) => Array.isArray(v));
  const shown = lists
    .slice(0, 4)
    .map(([k, v]) => `${k}: ${fmtNum(/** @type {unknown[]} */ (v).length)} ${/** @type {unknown[]} */ (v).length === 1 ? 'item' : 'items'}`);
  if (lists.length > 4) shown.push(`${lists.length - 4} more lists`);
  return [action, ...shown, sizeText(JSON.stringify(values).length)].join(' · ');
}

const quote = (s, max = 60) => {
  const t = String(s).replace(/\s+/g, ' ').trim();
  return `“${t.length > max ? cutText(t, max - 1) + '…' : t}”`;
};

const BUILDERS = {
  choice(b, action, v) {
    if (action !== 'choose') return { ok: false, error: 'A choice only accepts the “choose” action.' };
    const selected = Array.isArray(v.selected) ? v.selected : [];
    const known = new Map(b.options.map((o) => [o.id, o.label]));
    for (const s of selected) if (!known.has(s)) return { ok: false, error: `“${s}” isn’t one of the options.` };
    if (new Set(selected).size !== selected.length) return { ok: false, error: 'An option was chosen twice.' };
    const other = typeof v.other === 'string' ? v.other.trim() : '';
    if (other && !b.other) return { ok: false, error: 'This choice doesn’t have an “other” field.' };
    const count = selected.length + (other ? 1 : 0);
    if (count === 0) return { ok: false, error: b.multiple ? 'Choose at least one option.' : 'Choose an option.' };
    if (!b.multiple && count > 1) return { ok: false, error: 'Choose only one option.' };
    if (b.multiple && b.max && count > b.max) return { ok: false, error: `Choose up to ${b.max}.` };
    if (other.length > 500) return { ok: false, error: 'Keep your answer under 500 characters.' };
    const labels = [...selected.map((s) => known.get(s)), ...(other ? [quote(other)] : [])];
    return { ok: true, values: { selected, ...(other ? { other } : {}) }, voice: `Chose: ${labels.join(' · ')}` };
  },

  form(b, action, v) {
    if (action !== 'submit') return { ok: false, error: 'A form only accepts the “submit” action.' };
    // Field ids are the agent’s, and constructor or toString is a fine one: only the values sent count (#352).
    const out = {},
      fieldErrors = {};
    for (const f of b.fields) {
      const r = checkField(f, Object.hasOwn(v, f.id) ? v[f.id] : undefined);
      if (r.error) fieldErrors[f.id] = r.error;
      else if (r.value !== undefined) out[f.id] = r.value;
    }
    for (const k of Object.keys(v)) if (!b.fields.some((f) => f.id === k)) return { ok: false, error: `“${k}” isn’t a field in this form.` };
    const n = Object.keys(fieldErrors).length;
    if (n) return { ok: false, error: n === 1 ? '1 field needs fixing.' : `${n} fields need fixing.`, fieldErrors };
    // Every field that was sent, and only those, so the receipt says what the agent received (#247). Own keys only: an
    // unanswered field with an id like “constructor” would otherwise read Object’s.
    const shown = b.fields
      .filter((f) => Object.hasOwn(out, f.id) && out[f.id] !== '')
      .map(
        (f) =>
          `${f.label} ${f.kind === 'toggle' ? (out[f.id] ? 'on' : 'off') : f.kind === 'select' ? f.options.find((o) => o.id === out[f.id])?.label : f.kind === 'number' ? fmtNum(out[f.id]) : quote(out[f.id], 32)}`,
      );
    return { ok: true, values: out, voice: `Sent: ${b.title ?? 'form'}${shown.length ? ' · ' + shown.join(' · ') : ''}` };
  },

  table(b, action, v) {
    if (!b.rowAction || action !== b.rowAction.id) return { ok: false, error: 'This table has no such row action.' };
    const row = b.rows.find((r) => r.id === v.rowId);
    if (!row) return { ok: false, error: `There’s no row “${v.rowId}”.` };
    // Own keys only: a missing cell under a column with an id like “constructor” would read Object’s (#247).
    const first = Object.hasOwn(row.cells, b.columns[0].id) ? row.cells[b.columns[0].id] : undefined;
    return { ok: true, values: { rowId: row.id }, voice: `${b.rowAction.label}: ${first ?? row.id}` };
  },

  card(b, action, _v) {
    const a = (b.actions ?? []).find((x) => x.id === action);
    if (!a) return { ok: false, error: 'This card has no such action.' };
    return { ok: true, values: {}, voice: b.title ? `${a.label} · ${b.title}` : a.label };
  },

  confirm(b, action) {
    if (action === 'confirm') return { ok: true, values: {}, voice: `Confirmed: ${b.confirmLabel}` };
    if (action === 'cancel') return { ok: true, values: {}, voice: `Didn’t confirm: ${b.cancelLabel ?? b.title ?? b.confirmLabel}` };
    return { ok: false, error: 'A confirm only accepts “confirm” or “cancel”.' };
  },

  review(b, action, v) {
    if (action !== 'submit') return { ok: false, error: 'A review only accepts the “submit” action.' };
    const verdicts = { comment: 'Comment', approve: 'Approve', request_changes: 'Request changes' };
    if (!Object.hasOwn(verdicts, v.verdict)) return { ok: false, error: 'Pick a verdict: comment, approve or request changes.' };
    const comments = Array.isArray(v.comments) ? v.comments : [];
    for (const c of comments) {
      if (typeof c?.text !== 'string' || !c.text.trim()) return { ok: false, error: 'A comment is empty.' };
      if (c.line === undefined && c.anchor === undefined && c.threadId === undefined)
        return { ok: false, error: 'Each comment needs a line, an anchor or a thread.' };
    }
    // The one comment shape (#179): a line, or a selection with its quote, an app’s part, or a thread. A longer send
    // comes in parts of this many, one request each (#2217, sendParts in app/js/review-parts.mjs).
    if (comments.length > SEND_PART) return { ok: false, error: `A review takes up to ${SEND_PART} comments a request: send more in parts.` };
    const part = partOf(v.part);
    if (part === null) return { ok: false, error: 'A part of a send is { send, n, of }: its send’s id, and which of how many it is.' };
    if (part && part.n < part.of && v.verdict !== 'comment') return { ok: false, error: 'Only a send’s last part carries its verdict.' };
    const wrong = comments.flatMap((c, i) => commentErrors(c, `Comment ${i + 1}`))[0];
    if (wrong) return { ok: false, error: wrong };
    if (b.format !== 'app' && comments.some((c) => c.region !== undefined)) return { ok: false, error: 'Only a comment on an app marks a region.' };
    if (v.verdict !== 'approve' && comments.length === 0) return { ok: false, error: 'Add a comment, or approve.' };
    const n = comments.length;
    const said = n ? ` · ${n} comment${n === 1 ? '' : 's'}` : '';
    // A part before the last carries no verdict of its own: the last says it, for the whole send.
    const early = part !== undefined && part.n < part.of;
    return {
      ok: true,
      values: { verdict: v.verdict, comments, ...(part ? { part } : {}) },
      voice: early
        ? `Sending a review, part ${part.n} of ${part.of}${said}`
        : `Submitted review: ${verdicts[v.verdict]}${said}${part ? `, part ${part.n} of ${part.of}` : ''}`,
    };
  },

  app(b, action, v) {
    if (!ID.test(action)) return { ok: false, error: 'An app action must be a short id.' };
    let size = 0;
    try {
      size = JSON.stringify(v).length;
    } catch {
      return { ok: false, error: 'App values must be plain JSON.' };
    }
    if (size > LIMITS.eventBytes) return { ok: false, error: `App values are larger than ${limitText('eventBytes')}.` };
    const { summary, ...values } = v;
    const said = typeof summary === 'string' ? summary.replace(/\s+/g, ' ').trim() : '';
    const sent = sentFacts(action, values);
    return {
      ok: true,
      values,
      voice: `Sent from ${b.title ?? 'the app'}: ${sent}`,
      sent,
      ...(said ? { quote: said.length > 160 ? `${cutText(said, 159)}…` : said } : {}),
    };
  },
};

function checkField(f, raw) {
  const empty = raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim());
  if (f.kind === 'toggle') {
    if (empty) return { value: f.default === true };
    return typeof raw === 'boolean' ? { value: raw } : { error: 'Turn this on or off.' };
  }
  if (empty) return f.required ? { error: 'This field is required.' } : { value: undefined };
  switch (f.kind) {
    case 'number': {
      // Plain decimal only: Number() would also read “0x10” as 16 and “1e3” as 1000.
      const t = String(raw).replace(/,/g, '').trim();
      const n = typeof raw === 'number' ? raw : /^[-+]?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : Number.NaN;
      // The same words as the hint under the field (#822).
      const range = numberRange(f).error;
      if (!Number.isFinite(n)) return { error: range };
      if ((typeof f.min === 'number' && n < f.min) || (typeof f.max === 'number' && n > f.max)) return { error: range };
      if (typeof f.step === 'number' && f.step > 0 && Math.abs((n - (f.min ?? 0)) / f.step - Math.round((n - (f.min ?? 0)) / f.step)) > 1e-9)
        return { error: `Use steps of ${fmtNum(f.step)}.` };
      return { value: n };
    }
    case 'date': {
      const s = String(raw).trim();
      const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      const d = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
      if (!m || !d || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return { error: 'Enter a date as YYYY-MM-DD, for example 2026-10-27.' };
      if (typeof f.min === 'number' || typeof f.max === 'number') return { value: s };
      return { value: s };
    }
    case 'select':
      return f.options.some((o) => o.id === raw) ? { value: raw } : { error: 'Choose one of the options.' };
    default: {
      if (typeof raw !== 'string') return { error: 'Enter text.' };
      const max = f.maxLength ?? (f.kind === 'longtext' ? 20000 : 500);
      if (raw.length > max) return { error: `Keep this under ${fmtNum(max)} characters.` };
      if (f.required && !raw.trim()) return { error: 'This field is required.' };
      return { value: raw };
    }
  }
}
