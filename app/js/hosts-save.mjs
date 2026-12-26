// The host editor’s Save and Cancel (app/js/hosts-editor.mjs): Save checks every field as the server does, says which
// need a change, and then saves the host and each changed project folder. Its answer closes the editor it was sent
// from, or shows a refusal there, only while that editor is still open; Cancel closes it.

import { checkDestination, checkHostPath, checkHostSettings } from '/shared/remote-settings.mjs';
import { api, client, S } from './client.mjs';
import { h, plural } from './dom.mjs';
import { FIELDS, parse, shown } from './hosts-settings.mjs';
import { shortPatch } from './hosts-short.mjs';
import { toast } from './ui.mjs';

/** @typedef {import('./hosts.mjs').Panel} Panel @typedef {import('./hosts.mjs').Draft} Draft */

/**
 * Each host’s save on its way, by host id: the editor’s values it was sent with (draft), the editor’s own values it
 * was sent from (from), whether the stream has brought what it sent (landed), and each editor of the host opened with
 * the values it sent (opened). It’s the page’s, not one Hosts tab’s, since the tab left and opened again meanwhile is
 * drawn anew, and its editor too waits for the save (#2766).
 * @typedef {{ draft: Draft, from: Draft, landed: boolean, opened: [Panel, Draft][] }} Sending
 * @type {Map<string, Sending>}
 */
const sending = new Map();

/** How many saves have been sent, and by host id, the number of the latest one whose host was saved. */
let saves = 0;
/** @type {Map<string, number>} */
const lastSaved = new Map();

/**
 * The values for an editor of the host p opens: while a save of the host is on its way, the values it was sent with,
 * since the page doesn’t hold them yet and saving the older values would undo it (#2766); otherwise, as the page
 * holds them.
 * @param {Panel} p @param {any} host @returns {Draft}
 */
export const editorValues = (p, host) => {
  const s = sending.get(host.id);
  if (!s) return stored(host);
  const d = structuredClone(s.draft);
  d.was = { name: d.name.trim(), short: d.short.trim() };
  s.opened.push([p, d]);
  return d;
};

/** The host’s values as the page holds them, as its editor shows them. @param {any} host @returns {Draft} */
const stored = (host) => {
  /** @type {Draft} */
  const d = { name: host.name, short: host.short ?? '', was: { name: host.name, short: host.short ?? '' }, v: {}, folders: {} };
  for (const f of FIELDS) d.v[f.key] = shown(f, host.settings);
  for (const pr of Object.values(S().projects)) d.folders[pr.id] = pr.hostFolders?.[host.id] ?? '';
  return d;
};

/** @param {Panel} p */
export const closeEditor = (p) => {
  const id = p.editing;
  p.editing = null;
  p.draft = null;
  p.paint();
  if (id) document.getElementById(`ho-${id}-edit`)?.focus();
};

/** The editor’s actions, pinned under the sheet so they’re in view however long the settings are (#1735). @param {Panel} p @param {any} host */
export const editorActions = (p, host) => {
  // A save of this host on its way holds its Save in the editor it was sent from until its answer, and in another of
  // its editors until the stream brings what it sent; another host’s stays on.
  const s = sending.get(host.id);
  const saving = Boolean(s && (p.draft === s.from || !s.landed));
  return [
    h('button.btn', { type: 'button', id: `ho-${host.id}-cancel`, onclick: () => closeEditor(p) }, 'Cancel'),
    h('span.grow'),
    h(
      'button.btn.send',
      { type: 'button', id: `ho-${host.id}-save`, disabled: saving, onclick: () => save(p, S().hosts[host.id] ?? host) },
      saving ? 'Saving…' : 'Save',
    ),
  ];
};

/**
 * Checks every field as the server would, keeping each error under its field: the settings, the destination, and
 * each project’s folder that changed.
 * @param {Panel} p @param {any} host
 */
function collect(p, host) {
  const d = /** @type {NonNullable<Panel['draft']>} */ (p.draft);
  p.errors = {};
  /** @type {Record<string, any>} */
  const settings = {};
  /** @type {Record<string, number>} */
  const keepAlive = {};
  for (const f of FIELDS) {
    const r = parse(f, d.v[f.key], host.settings);
    if (!r.ok) p.errors[f.key] = r.error;
    else if (f.key.startsWith('keepAlive.')) keepAlive[f.key.slice(10)] = r.value;
    else settings[f.key] = r.value;
  }
  settings.keepAlive = keepAlive;
  const dest = checkDestination(d.name);
  if (!dest.ok) p.errors.name = dest.error;
  // Against what the editor opened with: one another page changed meanwhile, and the person didn’t, isn’t sent back.
  const short = shortPatch(d, d.was);
  if (short.error) p.errors.short = short.error;
  const folderLabel = `The project’s folder on ${dest.ok ? dest.value : host.name}`;
  /** @type {[string, string | null][]} */
  const folders = [];
  for (const pr of Object.values(S().projects)) {
    const v = (d.folders[pr.id] ?? '').trim();
    if (v === (pr.hostFolders?.[host.id] ?? '')) continue;
    const r = v ? checkHostPath(v, folderLabel) : { ok: true };
    if (!r.ok) p.errors[`pf:${pr.id}`] = /** @type {any} */ (r).error;
    else folders.push([pr.id, v || null]);
  }
  return { settings, dest, short: short.patch, folders };
}

/** Checks everything, then saves what changed: the host, then each project’s folder. @param {Panel} p @param {any} host */
const save = async (p, host) => {
  const { settings, dest, short, folders } = collect(p, host);
  const { errors } = p;
  const bad = Object.keys(errors).filter((k) => errors[k]);
  if (!bad.length) {
    const all = checkHostSettings(settings, host.settings);
    if (!all.ok) errors.form = all.error;
  }
  if (bad.length || errors.form) {
    p.formError = errors.form ?? `${plural(bad.length, 'field needs', 'fields need')} a change before this can be saved: see the message under each.`;
    p.paint();
    const first = bad[0];
    document
      .getElementById(
        first ? (first.startsWith('pf:') ? `ho-${host.id}-pf-${first.slice(3)}` : `ho-${host.id}-${first.replace('.', '-')}`) : `ho-${host.id}-save`,
      )
      ?.focus();
    return;
  }
  const validDest = /** @type {{ ok: true, value: string }} */ (dest);
  // The editor the save is sent from. Its answer closes it, or shows a refusal in it, only while it’s still the one
  // open on the page: another host’s editor, this host’s opened again, or another tab is what the person is working
  // in now (#2766).
  const d = /** @type {Draft} */ (p.draft);
  const open = () => p.draft === d && p.root.isConnected;
  p.formError = '';
  /** @type {Sending} */
  const mine = { draft: structuredClone(d), from: d, landed: false, opened: [] };
  sending.set(host.id, mine);
  p.paint();
  // Once the stream brings what it sent, the host’s other editors may save again; the one it was sent from waits.
  const landed = () => {
    mine.landed = true;
    if (sending.get(host.id) === mine && !open()) saveOn(host.id);
  };
  try {
    await send(host, { ...(validDest.value !== d.was.name ? { name: validDest.value } : {}), ...short, settings }, folders, landed, ++saves);
    sent(host, mine);
    toast({ title: `Saved ${validDest.value}` });
    if (open()) closeEditor(p);
  } catch (e) {
    sent(host, mine);
    refused(p, open(), host, [e.message, e.next].filter(Boolean).join(' '), mine);
  }
};

/** A save of the host answered: its Save is on again, unless a later save of the host is on its way. @param {any} host @param {Sending} mine */
const sent = (host, mine) => {
  if (sending.get(host.id) !== mine) return;
  sending.delete(host.id);
  saveOn(host.id);
};

/**
 * Turns on the Save of the host’s editor on the page where it is, so what the person is typing there, and the
 * control with focus, stay as they are.
 * @param {string} id
 */
const saveOn = (id) => {
  const b = /** @type {HTMLButtonElement | null} */ (document.getElementById(`ho-${id}-save`));
  if (!b?.disabled) return;
  b.disabled = false;
  b.textContent = 'Save';
};

/**
 * Saves the host, then each project’s folder that changed, each once the step before it is answered: only a save’s own
 * answer says it was saved (#2794). The stream brings these too; each answer is folded in as well (fold), so reopening
 * before a late event shows what was saved. Once the stream brings what a step sent, landed() is called, so an answer
 * that never comes doesn’t hold the host’s Save in its other editors until the page is loaded again (#2766).
 * @param {any} host @param {Record<string, any>} patch @param {[string, string | null][]} folders @param {() => void} landed
 * @param {number} n  this save’s number
 */
const send = async (host, patch, folders, landed, n) => {
  const hostWas = S().hosts[host.id];
  const name = patch.name ?? host.name;
  const hostIn = () => {
    const now = S().hosts[host.id];
    return Boolean(now) && now.name === name && (patch.short === undefined || (now.short ?? '') === patch.short) && holds(now.settings, patch.settings);
  };
  fold('hosts', hostWas, await heard(api(`/api/hosts/${host.id}`, patch, 'PATCH'), hostIn, landed));
  lastSaved.set(host.id, Math.max(n, lastSaved.get(host.id) ?? 0));
  for (const [pid, folder] of folders) {
    // A later save, from the editor opened again with these folders, has each as the person left it there.
    if ((lastSaved.get(host.id) ?? 0) > n) return;
    const projectWas = S().projects[pid];
    const folderIn = () => (S().projects[pid]?.hostFolders?.[host.id] ?? null) === folder;
    fold('projects', projectWas, await heard(api(`/api/projects/${pid}/hosts/${host.id}/folder`, { folder }, 'PUT'), folderIn, landed));
  }
};

/**
 * A request’s answer. A change the stream brings first that leaves the page holding what the request sent calls
 * landed, once; it doesn’t end the request, since that change may be another page’s, and the answer a refusal.
 * @param {Promise<any>} request @param {() => boolean} holds  whether the page holds what the request sent
 * @param {() => void} landed
 */
const heard = (request, holds, landed) => {
  const off = client.on(() => {
    if (!holds()) return;
    off();
    landed();
  });
  return request.finally(off);
};

/** Whether a stored setting is the one sent; keepAlive may hold more than was sent. @param {any} have @param {any} want @returns {boolean} */
const holds = (have, want) =>
  want && typeof want === 'object' && !Array.isArray(want)
    ? Object.entries(want).every(([k, v]) => holds(have?.[k], v))
    : JSON.stringify(have) === JSON.stringify(want);

/**
 * Puts a save’s answer into the page’s state, unless the stream has already moved past it. An answer with its event’s
 * seq goes in while the stream hasn’t brought that event yet, so an older change that lands first doesn’t hide what
 * was saved, and a later change, rename, removal or reload stays (#2766). One held behind a commit has no seq: it goes
 * in only while the page still holds the very entry the save was sent for (#2725).
 * @param {'hosts' | 'projects'} kind @param {any} was  the entry as the save was sent @param {any} answer
 */
const fold = (kind, was, answer) => {
  if (!answer?.id) return;
  const { seq, ...entry } = answer;
  const fresh = typeof seq === 'number' ? client.seq < seq : Boolean(was) && S()[kind][answer.id] === was;
  if (fresh) S()[kind][answer.id] = entry;
};

/**
 * A save refused, or lost on the way: under the editor it was sent from while that’s still open; otherwise under the
 * host’s editor opened with the values it sent, which go back to the stored ones (#2794); otherwise in a toast that
 * names the host, so it shows in no other host’s editor and isn’t lost with a tab left (#2766).
 * @param {Panel} p @param {boolean} open  whether that editor is still open @param {any} host @param {string} why
 * @param {Sending} mine
 */
const refused = (p, open, host, why, mine) => {
  if (open) {
    p.formError = why;
    p.paint();
    document.getElementById(`ho-${host.id}-save`)?.focus();
    return;
  }
  const now = S().hosts[host.id];
  // Still open on the page, and not sending a save of its own.
  const again = mine.opened.find(([q, d]) => q.draft === d && q.root.isConnected && sending.get(host.id)?.from !== d);
  if (!again || !now) return void toast({ title: `Couldn’t save ${host.name}`, text: why, level: 'blocking' });
  const [q, d] = again;
  takeBack(d, mine.draft, stored(now));
  q.formError = why;
  q.paint();
};

/**
 * Sets each of an editor’s values that’s still the one a refused save sent back to the stored one; what the person
 * typed there since stays. @param {Draft} d @param {Draft} sent @param {Draft} was
 */
const takeBack = (d, sent, was) => {
  d.was = was.was;
  if (d.name === sent.name) d.name = was.name;
  if (d.short === sent.short) d.short = was.short;
  for (const k of Object.keys(was.v)) if (holds(d.v[k], sent.v[k])) d.v[k] = was.v[k];
  for (const k of Object.keys(was.folders)) if (d.folders[k] === sent.folders[k]) d.folders[k] = was.folders[k];
};
