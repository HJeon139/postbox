// What a host’s editor (app/js/hosts-editor.mjs) started from, on the mechanism every Settings form uses
// (form-start.mjs): its destination, its short name, each setting and each project’s folder, as one field each, so
// Save sends only the ones the person changed, and the editor says which of those another page changed too, and to what.

import { S } from './client.mjs';
import { followStored, openForm, otherPageLine } from './form-start.mjs';
import { FIELDS, shown } from './hosts-settings.mjs';

/** @typedef {import('./hosts.mjs').Panel} Panel @typedef {import('./hosts.mjs').Draft} Draft @typedef {import('./form-start.mjs').Fields} Fields */

const SETTING = 's:';
const FOLDER = 'pf:';

/** An editor’s values as fields: a setting under s:key, a project’s folder under pf:id. @param {Omit<Draft, 'form'>} d @returns {Fields} */
const fieldsOf = (d) => ({
  name: d.name.trim(),
  short: d.short.trim(),
  ...Object.fromEntries(FIELDS.map((f) => [SETTING + f.key, d.v[f.key]])),
  ...Object.fromEntries(Object.entries(d.folders).map(([pid, v]) => [FOLDER + pid, v.trim()])),
});

/** The host as the page holds it, as its editor shows it. @param {any} host @returns {Fields} */
export const storedFields = (host) => {
  const v = Object.fromEntries(FIELDS.map((f) => [f.key, shown(f, host.settings)]));
  const folders = Object.fromEntries(Object.values(S().projects).map((pr) => [pr.id, pr.hostFolders?.[host.id] ?? '']));
  return fieldsOf({ name: host.name, short: host.short ?? '', v, folders });
};

/** Sets one of the editor’s fields. @param {Draft} d @param {string} k @param {any} value */
const setField = (d, k, value) => {
  const v = structuredClone(value);
  if (k.startsWith(SETTING)) d.v[k.slice(SETTING.length)] = v;
  else if (k.startsWith(FOLDER)) d.folders[k.slice(FOLDER.length)] = v;
  else if (k === 'name' || k === 'short') d[k] = v;
};

/**
 * The values for an editor of the host p opens, from where its form starts: what the page holds, or while a save of
 * the host is on its way, what that save sent (#2766). A refusal of that save shows in it, under its fields.
 * @param {Panel} p @param {any} host @returns {Draft}
 */
export function editorValues(p, host) {
  const form = openForm(host.id, storedFields(host));
  /** @type {Draft} */
  const d = { name: '', short: '', v: {}, folders: {}, form };
  for (const [k, v] of Object.entries(form.start)) setField(d, k, v);
  form.values = () => fieldsOf(d);
  form.alive = () => p.draft === d && p.root.isConnected;
  // The editor is drawn from its values, so a field set here shows once it’s drawn again.
  form.set = (k, v) => {
    setField(d, k, v);
    if (form.alive()) p.paint();
  };
  form.stored = () => (S().hosts?.[host.id] ? storedFields(S().hosts[host.id]) : null);
  form.refused = (text) => {
    p.formError = text;
    p.paint();
  };
  return d;
}

/** The fields a save sends: the settings by key, the folders by project, and the destination and short name. @param {Fields} patch */
export const patchParts = (patch) => {
  const keys = Object.keys(patch);
  return {
    settings: keys.filter((k) => k.startsWith(SETTING)).map((k) => k.slice(SETTING.length)),
    folders: keys.filter((k) => k.startsWith(FOLDER)).map((k) => k.slice(FOLDER.length)),
  };
};

/** A field’s control, by its id in the editor (hosts-editor.mjs). @param {string} id  the host’s @param {string} k */
const fieldId = (id, k) => {
  if (k.startsWith(FOLDER)) return `ho-${id}-pf-${k.slice(FOLDER.length)}`;
  return `ho-${id}-${(k.startsWith(SETTING) ? k.slice(SETTING.length) : k).replace('.', '-')}`;
};

/** What the editor’s line calls a field. @param {string} k */
const label = (k) => {
  if (k === 'name') return 'SSH destination';
  if (k === 'short') return 'Short name';
  if (k.startsWith(FOLDER)) return `${S().projects[k.slice(FOLDER.length)]?.name ?? 'a project'}’s folder`;
  return FIELDS.find((f) => SETTING + f.key === k)?.label ?? k;
};

/** A field’s value as the line and a refusal say it: a duration with its unit, a switch on or off. @param {string} _k @param {any} v */
export const shownValue = (_k, v) => {
  if (v && typeof v === 'object' && 'n' in v) return `${v.n} ${v.unit}`;
  if (typeof v === 'boolean') return v ? 'on' : 'off';
  return String(v ?? '');
};

/** The editor’s line saying which fields the person changed that another page changed too, and to what. @param {Draft} d @param {string} id  the host’s */
export function otherPageNote(d, id) {
  const line = otherPageLine('*');
  line.id = `ho-${id}-other`;
  followStored([line], d.form, { show: shownValue, label, control: (k) => document.getElementById(fieldId(id, k)) });
  return line;
}
