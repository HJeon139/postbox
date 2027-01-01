// What a Settings form started from (#2794), one mechanism for every form that saves an item: Profile, a persona, a
// project, a room and a host’s editor. A form keeps, for each field, the stored value it started from. Save sends only
// the fields whose value differs from that, and those a save not yet answered sent, and nothing when there are none. An
// accepted save moves where a form starts from, never what it shows, and a field the person changed that another page
// changed too says so, and to what (designs/architecture/front-end.md, “What a Settings form started from”).

import { client } from './client.mjs';
import { h } from './dom.mjs';

/** @typedef {Record<string, any>} Fields */
/**
 * A form on an item (key): the stored value each field started from (start), the text a save sent where the server
 * stored it otherwise (typed), the save that last sent each field, until it’s answered (asked), what the page still
 * holds of a field just saved (behind), and what its tab gives it: its values, a way to set one, whether it’s on the
 * page, the item as stored now (null once gone), how two values compare, which fields go along with the person’s, and
 * how it shows a refusal and draws its lines.
 * @typedef {{ key: string, start: Fields, typed: Fields, asked: Map<string, Saving>, behind: Fields, values: () => Fields,
 *   set: (field: string, value: any) => void, alive: () => boolean, stored: () => Fields | null, same: (a: any, b: any) => boolean,
 *   along?: (mine: string[], stored: Fields) => string[], refused?: (text: string) => void, lines?: () => void }} Form
 */
/**
 * A save on its way: the form it was sent from, what it sent, where that form started from, what the page held of the
 * item (held), its number, and the forms opened on the item meanwhile, which start from what it sent.
 * @typedef {{ form: Form, sent: Fields, start: Fields, held: Fields | null, n: number, opened: Form[] }} Saving
 */

/** The latest save of each item still on its way, by key. It’s the page’s, since Settings closed and opened again draws its forms anew. @type {Map<string, Saving>} */
const saving = new Map();

/** How many saves have been sent, and for each form’s field, the number of the latest one that stored it. */
let saves = 0;
/** @type {WeakMap<Form, Record<string, number>>} */
const settled = new WeakMap();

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
  const form = {
    key,
    start: { ...stored, ...s?.sent },
    typed: {},
    asked: new Map(),
    behind: {},
    values: () => ({}),
    set: () => {},
    alive: () => false,
    stored: () => null,
    same,
  };
  s?.opened.push(form);
  return form;
}

/** Two values the same as sets where they’re lists, as a persona’s tools are: one turned off and on again is no change. @param {any} a @param {any} b */
export const sameSet = (a, b) => same(Array.isArray(a) ? [...a].sort() : a, Array.isArray(b) ? [...b].sort() : b);

/** What a save of the item on its way sent, if one is. @param {string} key @returns {Fields | undefined} */
export const sentOf = (key) => saving.get(key)?.sent;

/** Whether a field’s value is where the form started, or the text its last save sent there. @param {Form} form @param {string} k @param {any} v */
const unchanged = (form, k, v) => form.same(v, form.start[k]) || (Object.hasOwn(form.typed, k) && form.same(v, form.typed[k]));

/**
 * The fields to save: each whose value differs from where the form started, or that a save not yet answered sent, and
 * those that go along with them. @param {Form} form @returns {Fields}
 */
function changes(form) {
  const now = Object.entries(form.values());
  const mine = now.filter(([k, v]) => form.asked.has(k) || !unchanged(form, k, v)).map(([k]) => k);
  const stored = form.stored();
  const along = (stored && form.along?.(mine, stored)) ?? [];
  return Object.fromEntries(now.filter(([k]) => mine.includes(k) || along.includes(k)));
}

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
  const mine = { form, sent: patch, start: { ...form.start }, held: form.stored(), n: ++saves, opened: [] };
  saving.set(form.key, mine);
  for (const k of Object.keys(patch)) form.asked.set(k, mine);
  try {
    const answer = await request(patch);
    const stored = kept?.(answer);
    for (const f of [form, ...mine.opened])
      for (const [k, v] of Object.entries(patch))
        if (f === form || f.same(f.start[k], v)) accept(f, mine, k, v, stored && Object.hasOwn(stored, k) ? stored[k] : v);
    return { answer, moved: Object.keys(changes(form)).length > 0 };
  } catch (e) {
    // Without a status the server never answered: what it sent may be stored, so each field stays asked for.
    const { status, code } = /** @type {any} */ (e) ?? {};
    if (status || code === 'kept') refuse(mine);
    throw Object.assign(/** @type {any} */ (e) ?? {}, { reopened: putBack(mine) });
  } finally {
    if (saving.get(form.key) === mine) saving.delete(form.key);
    for (const f of [form, ...mine.opened]) f.lines?.();
  }
}

/**
 * A field’s save accepted: the form starts from what the server stored (to), and the text sent (v) reads as unchanged
 * too. An answer that comes after a later save’s of the field changes nothing.
 * @param {Form} form @param {Saving} mine @param {string} k @param {any} v @param {any} to
 */
function accept(form, mine, k, v, to) {
  if (form.asked.get(k) === mine) form.asked.delete(k);
  const done = settled.get(form) ?? {};
  if ((done[k] ?? 0) > mine.n) return;
  settled.set(form, { ...done, [k]: mine.n });
  form.start[k] = to;
  if (form.same(to, v)) delete form.typed[k];
  else form.typed[k] = v;
  const stored = form.stored();
  if (stored && mine.held && !form.same(stored[k], to) && form.same(stored[k], mine.held[k])) form.behind[k] = stored[k];
}

/** A save refused, in the form it was sent from: a field of it that’s stored all the same, as a host’s when its folder is refused, starts from that. @param {Saving} mine */
function refuse(mine) {
  const { form } = mine;
  const stored = form.stored();
  for (const [k, v] of Object.entries(mine.sent)) {
    if (form.asked.get(k) === mine) form.asked.delete(k);
    if (stored && form.same(stored[k], v)) form.start[k] = v;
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
 * The fields the person changed that another page stored something else in since the form started from them, with
 * what’s stored now. Only those are at stake: a field the person didn’t touch isn’t sent (#2794). A field a save of
 * the item on its way sent is this page’s own until its answer, as the stream may bring it as the server stored it.
 * @param {Form} form @param {Fields} stored @returns {[string, any][]}
 */
function othersChanged(form, stored) {
  const s = saving.get(form.key);
  const now = changes(form);
  for (const [k, v] of Object.entries(form.behind)) if (!form.same(stored[k], v)) delete form.behind[k];
  const own = (/** @type {string} */ k, /** @type {any} */ v) => {
    const asked = form.asked.get(k);
    return (s && Object.hasOwn(s.sent, k)) || (asked && form.same(v, asked.sent[k])) || Object.hasOwn(form.behind, k);
  };
  return Object.entries(stored).filter(
    ([k, v]) => Object.hasOwn(form.start, k) && Object.hasOwn(now, k) && !form.same(v, form.start[k]) && !own(k, v) && !form.same(v, now[k]),
  );
}

/** The line under a field the person changed that another page changed too, empty while none is. @param {string} field */
export const otherPageLine = (field) => h('div.help.other-page', { dataset: { otherPage: field }, hidden: true });

/** A value as a line says it: on one line, and cut short when long. @param {any} v */
const plain = (v) => {
  let text = String(v ?? '');
  if (Array.isArray(v)) text = v.join(', ');
  else if (v && typeof v === 'object') text = JSON.stringify(v);
  const line = text.replace(/\s*\n\s*/g, ', ').trim();
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
};

/** @typedef {{ show?: (field: string, value: any) => any, label?: (field: string) => string, control?: (field: string) => HTMLElement | null }} How */

/**
 * One field’s notice: what the other page stored, and Use theirs, which puts that in the field and starts it from
 * there, so Save leaves it as stored. Focus goes to the field, as the button leaves.
 * @param {Form} form @param {string} k @param {any} v @param {string} text @param {How} how
 */
function notice(form, k, v, text, how) {
  const words = h('span', { id: `other-page-${form.key}-${k}`.replace(/[^\w-]/g, '-') }, text);
  const take = () => {
    form.start[k] = v;
    delete form.typed[k];
    form.asked.delete(k);
    form.set(k, v);
    form.lines?.();
    how.control?.(k)?.focus();
  };
  return h('div.other-page-row', words, ' ', h('button.btn.sm', { type: 'button', 'aria-describedby': words.id, onclick: take }, 'Use theirs'));
}

/**
 * Each form’s lines on the page, by the first of them, with what paints them. One listener on the stream, and one for
 * each kind of edit, paint them all, so a form drawn again adds none, and a save that ends leaves the stream as it
 * found it (#2794, item 1). A form no longer on the page is dropped at the next change, as it’s drawn before it’s put
 * on the page.
 * @type {Map<HTMLElement, () => void>}
 */
const following = new Map();
/** Whether the listeners are on: they are from the first form with lines. */
let listening = false;

/**
 * Keeps the form’s lines current as the page hears of changes and the person edits: each line under its field
 * (otherPageLine), and the one for '*' with a row for each field with no line of its own, by label. The fields keep
 * what they show until the person takes the other value. A line is drawn again only when what it says changes, so a
 * button in it keeps focus. @param {HTMLElement[]} lines  the form’s lines; they stop once the first leaves the page
 * @param {Form} form @param {How} [how]
 */
export function followStored(lines, form, how = {}) {
  const { show = (_k, v) => v, label = (k) => k } = how;
  const own = new Set(lines.map((el) => el.dataset.otherPage));
  const paint = () => {
    const now = form.stored();
    const changed = now ? othersChanged(form, now) : [];
    for (const el of lines) {
      const k = /** @type {string} */ (el.dataset.otherPage);
      const mine = changed.filter(([f]) => (k === '*' ? !own.has(f) : f === k));
      const said = JSON.stringify(mine);
      if (el.dataset.said === said) continue;
      el.dataset.said = said;
      el.replaceChildren(
        ...mine.map(([f, v]) => {
          const shown = plain(show(f, v));
          const name = k === '*' ? label(f) : 'this';
          const what = shown ? `changed ${name} to “${shown}”` : `cleared ${name}`;
          return notice(form, f, v, `Another page ${what}. Save puts yours in its place.`, how);
        }),
      );
      el.hidden = !mine.length;
    }
  };
  paint();
  form.lines = paint;
  if (lines[0]) following.set(lines[0], paint);
  if (listening) return;
  listening = true;
  // One form’s lines that throw are reported, as the stream reports a listener’s, and don’t stop the others’.
  const again = () => {
    for (const [first, repaint] of following) {
      if (!first.isConnected) {
        following.delete(first);
        continue;
      }
      try {
        repaint();
      } catch (e) {
        console.error('A Settings form couldn’t draw its lines again:', e);
      }
    }
  };
  client.on(again);
  for (const e of ['input', 'change', 'click']) document.addEventListener(e, again);
}
