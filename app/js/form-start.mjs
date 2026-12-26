// What a Settings form started from (#2794), one mechanism for every form that saves an item: Profile, a persona, a
// project, a room and a host’s editor. A form keeps, for each field, the stored value it started from. Save sends only
// the fields whose value differs from that, and nothing when none does. Nothing but the person changes a field: a
// save’s answer moves where its own form starts from, never what it shows, and a field another page stored something
// else in says so under it, and to what (designs/architecture/front-end.md, “What a Settings form started from”).

import { client } from './client.mjs';
import { h } from './dom.mjs';

/** @typedef {Record<string, any>} Fields */
/**
 * A form on an item (key): the stored value each field started from (start), the text a save sent where the server
 * stored it in its own form (typed), which reads as unchanged too, and what its tab gives it: its values, a way to
 * set one, whether it’s on the page, the item as the page holds it now (null once gone), how it compares two values
 * of a field, where it shows a refusal, if it does, and a way to draw its lines again.
 * @typedef {{ key: string, start: Fields, typed: Fields, values: () => Fields, set: (field: string, value: any) => void, alive: () => boolean,
 *   stored: () => Fields | null, same: (a: any, b: any) => boolean, refused?: (text: string) => void, lines?: () => void }} Form
 */
/**
 * A save on its way: the form it was sent from, what it sent, where that form started from, and the forms opened on
 * the item meanwhile, which start from what it sent.
 * @typedef {{ form: Form, sent: Fields, start: Fields, opened: Form[] }} Saving
 */

/** The latest save of each item still on its way, by key. It’s the page’s, since Settings closed and opened again draws its forms anew. @type {Map<string, Saving>} */
const saving = new Map();

/** Two values of a field are the same when their JSON is: a host’s duration is { n, unit }. */
export const same = (/** @type {any} */ a, /** @type {any} */ b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * A form opened on an item as the page holds it (stored). While a save of the item is on its way, the fields it sent
 * start from what it sent, since the page doesn’t hold that yet and starting from the older values would send them
 * back (#2766). The tab draws the fields from start, then gives the form its values, set and alive.
 * @param {string} key @param {Fields} stored @returns {Form}
 */
export function openForm(key, stored) {
  const s = saving.get(key);
  /** @type {Form} */
  const form = { key, start: { ...stored, ...s?.sent }, typed: {}, values: () => ({}), set: () => {}, alive: () => false, stored: () => null, same };
  s?.opened.push(form);
  return form;
}

/** What a save of the item on its way sent, if one is. @param {string} key @returns {Fields | undefined} */
/** Two values the same as sets where they’re lists, as a persona’s tools are: one turned off and on again is no change. @param {any} a @param {any} b */
export const sameSet = (a, b) => same(Array.isArray(a) ? [...a].sort() : a, Array.isArray(b) ? [...b].sort() : b);

export const sentOf = (key) => saving.get(key)?.sent;

/** Whether a field’s value is where the form started, or the text its last save sent there. @param {Form} form @param {string} k @param {any} v */
const unchanged = (form, k, v) => form.same(v, form.start[k]) || (Object.hasOwn(form.typed, k) && form.same(v, form.typed[k]));

/** The fields whose value differs from where the form started. @param {Form} form @returns {Fields} */
const changes = (form) => Object.fromEntries(Object.entries(form.values()).filter(([k, v]) => !unchanged(form, k, v)));

/**
 * What Save sends: the fields whose value differs from where the form started. In a form opened again while a save
 * of the item is still on its way, each field that save sent and the form still shows goes too: a later save stands
 * for the earlier one, whose answer may never come, and a host’s skips the folders it hadn’t sent yet (#2766). One
 * another page stored something else in since, neither that save’s value nor the one before it, is theirs: untouched
 * here, it isn’t sent. @param {Form} form @returns {Fields}
 */
export function toSend(form) {
  const patch = changes(form);
  const s = saving.get(form.key);
  if (!s?.opened.includes(form)) return patch;
  const now = form.values();
  const stored = form.stored();
  const theirs = (/** @type {string} */ k) => stored && Object.hasOwn(stored, k) && !form.same(stored[k], s.sent[k]) && !form.same(stored[k], s.start[k]);
  for (const [k, v] of Object.entries(s.sent)) if (Object.hasOwn(now, k) && form.same(now[k], v) && form.same(form.start[k], v) && !theirs(k)) patch[k] = v;
  return patch;
}

/**
 * Sends a form’s changes with request. Accepted, the fields sent start from what the server stored, as kept gives it
 * from the answer, else from what was sent; refused, from where they did before. The answer says whether anything in the form changed since the save was sent (moved): only a form with
 * nothing new may close. A refusal also puts back each form opened again from this save (putBack), and the error
 * carries what it put back in the one on the page (reopened).
 * @template T @param {Form} form @param {Fields} patch @param {(patch: Fields) => Promise<T>} request
 * @param {(answer: T) => Fields} [kept]  the item the answer holds, as the form shows it
 * @returns {Promise<{ answer: T, moved: boolean }>}
 */
export async function saveChanges(form, patch, request, kept) {
  /** @type {Saving} */
  const mine = { form, sent: patch, start: { ...form.start }, opened: [] };
  saving.set(form.key, mine);
  try {
    const answer = await request(patch);
    const stored = kept?.(answer);
    for (const [k, v] of Object.entries(patch)) {
      form.start[k] = stored && Object.hasOwn(stored, k) ? stored[k] : v;
      if (form.same(form.start[k], v)) delete form.typed[k];
      else form.typed[k] = v;
    }
    return { answer, moved: Object.keys(changes(form)).length > 0 };
  } catch (e) {
    throw Object.assign(/** @type {any} */ (e) ?? {}, { reopened: putBack(mine) });
  } finally {
    if (saving.get(form.key) === mine) saving.delete(form.key);
    for (const f of [form, ...mine.opened]) f.lines?.();
  }
}

/**
 * A refused or lost save, in each form opened again from it that’s on the page with no save of its own on its way
 * (that one stands for it): each field it sent starts from what’s stored now, and one still showing what was sent
 * goes back to that, as the lead decided on #2794. A sent value that’s stored (it landed) stays, unnamed. What the
 * person typed since stays. @param {Saving} mine
 * @returns {{ form: Form, put: [string, any][] } | null}  the form on the page, and each field put back with the value that wasn’t saved
 */
function putBack(mine) {
  /** @type {{ form: Form, put: [string, any][] } | null} */
  let shown = null;
  for (const form of mine.opened) {
    if (!form.alive() || saving.get(form.key)?.form === form) continue;
    /** @type {[string, any][]} */
    const put = [];
    const now = form.values();
    const stored = form.stored();
    for (const [k, v] of Object.entries(mine.sent)) {
      if (!form.same(form.start[k], v)) continue;
      const back = stored && Object.hasOwn(stored, k) ? stored[k] : mine.start[k];
      form.start[k] = back;
      if (form.same(back, v) || !form.same(now[k], v)) continue;
      form.set(k, back);
      put.push([k, v]);
    }
    shown = { form, put };
  }
  return shown;
}

/**
 * What a refusal says when it put values back: “12 wasn’t saved: why”, naming each one, so nothing the person entered
 * is lost from sight. @param {string} why @param {string[]} values  each as the form shows it
 */
export function notSaved(why, values) {
  if (!values.length) return why;
  const named = values.length === 1 ? values[0] : `${values.slice(0, -1).join(', ')} and ${values.at(-1)}`;
  return `${named} ${values.length === 1 ? 'wasn’t' : 'weren’t'} saved: ${why}`;
}

/**
 * The fields another page stored something else in since the form started from them, with what’s stored now. A field
 * a save of the item on its way sent, this form’s or another’s on this page, is this page’s own until its answer:
 * the stream may bring it as the server stored it. @param {Form} form @param {Fields} stored @returns {[string, any][]}
 */
function othersChanged(form, stored) {
  const s = saving.get(form.key);
  return Object.entries(stored).filter(([k, v]) => Object.hasOwn(form.start, k) && !form.same(v, form.start[k]) && !(s && Object.hasOwn(s.sent, k)));
}

/** The line under a field another page changed, empty while none did. @param {string} field */
export const otherPageLine = (field) => h('span.help.other-page', { dataset: { otherPage: field }, hidden: true });

/** A value as a line says it: on one line, and cut short when long. @param {any} v */
const plain = (v) => {
  let text = String(v ?? '');
  if (Array.isArray(v)) text = v.join(', ');
  else if (v && typeof v === 'object') text = JSON.stringify(v);
  const line = text.replace(/\s*\n\s*/g, ', ').trim();
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
};

/**
 * Keeps the form’s lines current as the page hears of changes: each line under its field (otherPageLine), and the one
 * for '*' listing, by label, the fields with no line of their own. The fields keep what they show.
 * @param {HTMLElement[]} lines  the form’s lines; they stop once the first leaves the page
 * @param {Form} form @param {{ show?: (field: string, value: any) => any, label?: (field: string) => string }} [how]
 */
export function followStored(lines, form, { show = (_k, v) => v, label = (k) => k } = {}) {
  const own = new Set(lines.map((el) => el.dataset.otherPage));
  const paint = () => {
    const now = form.stored();
    const changed = new Map(now ? othersChanged(form, now) : []);
    const said = (/** @type {string} */ k, /** @type {string} */ name) => {
      const v = plain(show(k, changed.get(k)));
      return v ? `changed ${name} to “${v}”` : `cleared ${name}`;
    };
    for (const el of lines) {
      const k = /** @type {string} */ (el.dataset.otherPage);
      const rest = k === '*' ? [...changed.keys()].filter((f) => !own.has(f)) : [];
      const text =
        k === '*'
          ? rest.length && `Another page ${rest.map((f) => said(f, label(f))).join(', ')}. Save keeps that unless you edit them here.`
          : changed.has(k) && `Another page ${said(k, 'this')}. Save keeps that unless you edit it here.`;
      el.textContent = text || '';
      el.hidden = !text;
    }
  };
  paint();
  form.lines = paint;
  const off = client.on(() => (lines[0]?.isConnected ? paint() : off()));
}
