// What a Settings form started from (#2794), one mechanism for every form that saves an item: Profile, a persona, a
// project, a room and a host’s editor. A form keeps, for each field, the stored value it started from. Save sends only
// the fields whose value differs from that, and nothing when none does. Nothing but the person changes a field: a
// save’s answer moves where its own form starts from, never what it shows, and a field another page stored something
// else in says so under it, and to what (designs/architecture/front-end.md, “What a Settings form started from”).

import { client } from './client.mjs';
import { h } from './dom.mjs';

/** @typedef {Record<string, any>} Fields */
/**
 * A form on an item (key): the stored value each field started from (start), and what its tab gives it once drawn:
 * its values now, a way to set one field, whether it’s still on the page, and where it shows a refusal, if it does.
 * @typedef {{ key: string, start: Fields, values: () => Fields, set: (field: string, value: any) => void, alive: () => boolean,
 *   refused?: (text: string) => void }} Form
 */
/**
 * A save on its way: what it sent, where its form started from, and the forms opened on the item meanwhile, which
 * start from what it sent.
 * @typedef {{ sent: Fields, start: Fields, opened: Form[] }} Saving
 */

/** The latest save of each item still on its way, by key. It’s the page’s, since Settings closed and opened again draws its forms anew. @type {Map<string, Saving>} */
const saving = new Map();

/** Two values of a field are the same when their JSON is: a host’s duration is { n, unit }, a persona’s tools a list. */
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
  const form = { key, start: { ...stored, ...s?.sent }, values: () => ({}), set: () => {}, alive: () => false };
  s?.opened.push(form);
  return form;
}

/** What a save of the item on its way sent, if one is. @param {string} key @returns {Fields | undefined} */
export const sentOf = (key) => saving.get(key)?.sent;

/** The fields whose value differs from where the form started. @param {Form} form @returns {Fields} */
const changes = (form) => Object.fromEntries(Object.entries(form.values()).filter(([k, v]) => !same(v, form.start[k])));

/**
 * What Save sends: the fields whose value differs from where the form started. In a form opened again while a save
 * of the item is still on its way, each field that save sent and the form still shows goes too: a later save stands
 * for the earlier one, whose answer may never come, and a host’s skips the folders it hadn’t sent yet (#2766).
 * @param {Form} form @returns {Fields}
 */
export function toSend(form) {
  const patch = changes(form);
  const s = saving.get(form.key);
  if (!s?.opened.includes(form)) return patch;
  const now = form.values();
  for (const [k, v] of Object.entries(s.sent)) if (Object.hasOwn(now, k) && same(now[k], v) && same(form.start[k], v)) patch[k] = v;
  return patch;
}

/**
 * Sends a form’s changes with request. Accepted, the fields sent start from what was sent; refused, from where they did
 * before. The answer says whether anything in the form changed since the save was sent (moved): only a form with
 * nothing new may close. A refusal also puts back each form opened again from this save (putBack), and the error
 * carries what it put back in the one on the page (reopened).
 * @template T @param {Form} form @param {Fields} patch @param {(patch: Fields) => Promise<T>} request
 * @returns {Promise<{ answer: T, moved: boolean }>}
 */
export async function saveChanges(form, patch, request) {
  /** @type {Saving} */
  const mine = { sent: patch, start: { ...form.start }, opened: [] };
  saving.set(form.key, mine);
  try {
    const answer = await request(patch);
    Object.assign(form.start, patch);
    return { answer, moved: Object.keys(changes(form)).length > 0 };
  } catch (e) {
    throw Object.assign(/** @type {any} */ (e) ?? {}, { reopened: putBack(mine) });
  } finally {
    if (saving.get(form.key) === mine) saving.delete(form.key);
  }
}

/**
 * A refused save, in each form opened again from it that’s still on the page: each field it sent starts from before
 * it again, and one that still shows what was sent goes back to that, as the lead decided on #2794. What the person
 * typed there since stays. @param {Saving} mine
 * @returns {{ form: Form, put: [string, any][] } | null}  the form on the page, and each field put back with the value that wasn’t saved
 */
function putBack(mine) {
  /** @type {{ form: Form, put: [string, any][] } | null} */
  let shown = null;
  for (const form of mine.opened) {
    if (!form.alive()) continue;
    /** @type {[string, any][]} */
    const put = [];
    const now = form.values();
    for (const [k, v] of Object.entries(mine.sent)) {
      if (!same(form.start[k], v)) continue;
      form.start[k] = mine.start[k];
      if (!same(now[k], v)) continue;
      form.set(k, mine.start[k]);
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
 * The fields another page stored something else in since the form started from them, with what’s stored now. A save
 * of the item on its way, this form’s or another’s on this page, is this page’s own: its value, or the one before it,
 * isn’t another page’s. @param {Form} form @param {Fields} stored @returns {[string, any][]}
 */
export function othersChanged(form, stored) {
  const s = saving.get(form.key);
  return Object.entries(stored).filter(
    ([k, v]) => Object.hasOwn(form.start, k) && !same(v, form.start[k]) && !(s && Object.hasOwn(s.sent, k) && (same(v, s.sent[k]) || same(v, s.start[k]))),
  );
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
 * Each form’s lines on the page, by the first of them, with what paints them. One listener on the stream paints them
 * all, so a form drawn again adds none, and a save that ends leaves the stream as it found it (#2794, item 1). A form
 * no longer on the page is dropped at the next change, as it’s drawn before it’s put on the page.
 * @type {Map<HTMLElement, () => void>}
 */
const following = new Map();
/** Whether the one listener is on the stream: it is from the first form with lines. */
let listening = false;

/**
 * Keeps the form’s lines current as the page hears of changes: each line under its field (otherPageLine), and the one
 * for '*' listing, by label, the fields with no line of their own. The fields keep what they show.
 * @param {HTMLElement[]} lines  the form’s lines; they stop once the first leaves the page
 * @param {Form} form @param {() => Fields | null} stored  the item as the page holds it now, as the form shows it
 * @param {{ show?: (field: string, value: any) => any, label?: (field: string) => string }} [how]
 */
export function followStored(lines, form, stored, { show = (_k, v) => v, label = (k) => k } = {}) {
  const own = new Set(lines.map((el) => el.dataset.otherPage));
  const paint = () => {
    const now = stored();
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
  if (lines[0]) following.set(lines[0], paint);
  if (listening) return;
  listening = true;
  client.on(() => {
    for (const [first, again] of following) {
      if (first.isConnected) again();
      else following.delete(first);
    }
  });
}
