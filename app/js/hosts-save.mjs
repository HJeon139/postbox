// The host editor’s Save and Cancel (app/js/hosts-editor.mjs): Save checks every field as the server does, says which
// need a change, and then saves the host and each changed project folder; either closes the editor.

import { checkDestination, checkHostPath, checkHostSettings } from '/shared/remote-settings.mjs';
import { api, S } from './client.mjs';
import { h, plural } from './dom.mjs';
import { FIELDS, parse } from './hosts-settings.mjs';
import { shortPatch } from './hosts-short.mjs';
import { toast } from './ui.mjs';

/** @typedef {import('./hosts.mjs').Panel} Panel */

/** @param {Panel} p */
export const closeEditor = (p) => {
  const id = p.editing;
  p.editing = null;
  p.draft = null;
  p.paint();
  if (id) document.getElementById(`ho-${id}-edit`)?.focus();
};

/** The editor’s actions, pinned under the sheet so they’re in view however long the settings are (#1735). @param {Panel} p @param {any} host */
export const editorActions = (p, host) => [
  h('button.btn', { type: 'button', id: `ho-${host.id}-cancel`, onclick: () => closeEditor(p) }, 'Cancel'),
  h('span.grow'),
  h('button.btn.send', { type: 'button', id: `ho-${host.id}-save`, disabled: p.saving, onclick: () => save(p, host) }, p.saving ? 'Saving…' : 'Save'),
];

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
  p.formError = '';
  p.saving = true;
  p.paint();
  try {
    // The stream brings these too. Each answer is folded in only while the page still holds the entry it sent the save
    // for, so reopening before a late event shows what was saved, and an entry the stream removed or changed mid-save
    // stays as the stream left it (#2725).
    const hostWas = S().hosts[host.id];
    const saved = await api(`/api/hosts/${host.id}`, { ...(validDest.value !== host.name ? { name: validDest.value } : {}), ...short, settings }, 'PATCH');
    if (saved?.id && hostWas && S().hosts[saved.id] === hostWas) S().hosts[saved.id] = saved;
    for (const [pid, folder] of folders) {
      const projectWas = S().projects[pid];
      const project = await api(`/api/projects/${pid}/hosts/${host.id}/folder`, { folder }, 'PUT');
      if (project?.id && projectWas && S().projects[project.id] === projectWas) S().projects[project.id] = project;
    }
    p.saving = false;
    toast({ title: `Saved ${validDest.value}` });
    closeEditor(p);
  } catch (e) {
    p.saving = false;
    p.formError = [e.message, e.next].filter(Boolean).join(' ');
    p.paint();
    document.getElementById(`ho-${host.id}-save`)?.focus();
  }
};
