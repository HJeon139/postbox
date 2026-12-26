// The host editor’s Save and Cancel (app/js/hosts-editor.mjs): Save checks every field as the server does, says which
// need a change, and then saves the host and each changed project folder; either closes the editor.

import { checkDestination, checkHostPath, checkHostSettings } from '/shared/remote-settings.mjs';
import { api, client, S } from './client.mjs';
import { h, plural } from './dom.mjs';
import { FIELDS, parse } from './hosts-settings.mjs';
import { shortPatch } from './hosts-short.mjs';
import { toast } from './ui.mjs';

/** @typedef {import('./hosts.mjs').Panel} Panel @typedef {import('./hosts.mjs').Draft} Draft */

/**
 * Each host’s save on its way, by host id: the editor’s values it was sent with. It’s the page’s, not one Hosts tab’s,
 * since the tab left and opened again meanwhile is drawn anew, and its editor too waits for the save (#2766).
 * @type {Map<string, Draft>}
 */
const sending = new Map();

/** The Hosts tab drawn last, the one on the page while Settings shows it. @type {Panel | null} */
let onPage = null;

/** Notes the Hosts tab just drawn, whose editor’s Save a save’s answer turns on. @param {Panel} p */
export const showing = (p) => {
  onPage = p;
};

/** The values a save of the host on its way was sent with, if one is. @param {string} id */
export const sentWith = (id) => sending.get(id);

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
  // A save of this host on its way holds its Save, in whichever of its editors is open; another host’s stays on.
  const saving = sending.has(host.id);
  return [
    h('button.btn', { type: 'button', id: `ho-${host.id}-cancel`, onclick: () => closeEditor(p) }, 'Cancel'),
    h('span.grow'),
    h('button.btn.send', { type: 'button', id: `ho-${host.id}-save`, disabled: saving, onclick: () => save(p, host) }, saving ? 'Saving…' : 'Save'),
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
  const short = shortPatch(d, host);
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
  sending.set(host.id, structuredClone(d));
  p.paint();
  try {
    await send(host, { ...(validDest.value !== host.name ? { name: validDest.value } : {}), ...short, settings }, folders);
    sent(host);
    toast({ title: `Saved ${validDest.value}` });
    if (open()) closeEditor(p);
  } catch (e) {
    sent(host);
    refused(p, open(), host, [e.message, e.next].filter(Boolean).join(' '));
  }
};

/**
 * A save of the host answered: its Save is on again. The host’s editor on the page has its Save drawn again alone, so
 * what the person is typing there stays as it is.
 * @param {any} host
 */
const sent = (host) => {
  sending.delete(host.id);
  const p = onPage;
  const now = S().hosts[host.id];
  if (p && now && p.editing === host.id && p.root.isConnected) p.setFoot(...editorActions(p, now));
};

/**
 * Saves the host, then each project’s folder that changed. The stream brings these too; each answer is folded in as
 * well (fold), so reopening before a late event shows what was saved.
 * @param {any} host @param {Record<string, any>} patch @param {[string, string | null][]} folders
 */
const send = async (host, patch, folders) => {
  const hostWas = S().hosts[host.id];
  fold('hosts', hostWas, await api(`/api/hosts/${host.id}`, patch, 'PATCH'));
  for (const [pid, folder] of folders) {
    const projectWas = S().projects[pid];
    fold('projects', projectWas, await api(`/api/projects/${pid}/hosts/${host.id}/folder`, { folder }, 'PUT'));
  }
};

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
 * A save refused, or lost on the way: under the editor it was sent from while that’s still open, and otherwise in a
 * toast that names the host, so it shows in no other host’s editor and isn’t lost with a tab left (#2766).
 * @param {Panel} p @param {boolean} open  whether that editor is still open @param {any} host @param {string} why
 */
const refused = (p, open, host, why) => {
  if (!open) return void toast({ title: `Couldn’t save ${host.name}`, text: why, level: 'blocking' });
  p.formError = why;
  p.paint();
  document.getElementById(`ho-${host.id}-save`)?.focus();
};
