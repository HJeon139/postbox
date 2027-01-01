// A host’s settings editor, on its card in the Hosts tab (app/js/hosts.mjs): its ssh destination, its short name
// (hosts-short.mjs), whether Postbox keeps itself up to date there (#464-b2b), its settings in the design’s groups
// (hosts-settings.mjs, hosts-fields.mjs) and each project’s folder there. Save and Cancel are in hosts-save.mjs. The
// keep-up-to-date toggle saves at once instead.

import { checkDestination, checkHostPath } from '/shared/remote-settings.mjs';
import { api, S } from './client.mjs';
import { h } from './dom.mjs';
import { errEl, field } from './hosts-fields.mjs';
import { editorValues, otherPageNote } from './hosts-form.mjs';
import { checkField, showError } from './hosts-parts.mjs';
import { GROUPS, PROGRAMS_HELP } from './hosts-settings.mjs';
import { shortField } from './hosts-short.mjs';
import { showStored, switchSaved } from './switch-save.mjs';

/** The toggle’s key, in its id and in the editor’s errors. */
const KEEP_UPDATED = 'keepUpdated';

/** @typedef {import('./hosts.mjs').Panel} Panel @typedef {import('./hosts-fields.mjs').Ed} Ed */

/**
 * Opens the host’s editor with its values, or, while a save of the host is on its way, with the values it was sent
 * with (editorValues).
 * @param {Panel} p @param {any} host @param {string} [focus]  a setting whose field gets focus
 */
export const openEditor = (p, host, focus) => {
  p.editing = host.id;
  p.errors = {};
  p.formError = '';
  p.draft = editorValues(p, host);
  for (const pr of Object.values(S().projects)) p.draft.folders[pr.id] ??= pr.hostFolders?.[host.id] ?? '';
  p.paint();
  document.getElementById(`ho-${host.id}-${focus ?? 'name'}`)?.focus();
};

/** The editor, under the host’s status. @param {Panel} p @param {any} host */
export const editor = (p, host) => {
  const id = host.id;
  editors.set(id, new WeakRef(p));
  /** @type {Ed} */
  const ed = { p, host, d: /** @type {NonNullable<Panel['draft']>} */ (p.draft), fid: (key) => `ho-${id}-${key.replace('.', '-')}` };
  return h(
    'div.ho-editor',
    { style: { display: 'flex', flexDirection: 'column', gap: '14px', borderTop: '1px solid var(--line)', paddingTop: '12px' } },
    nameField(ed),
    shortField(ed),
    keepUpdatedField(ed),
    GROUPS.map(([group, fields]) =>
      h(
        'section',
        { 'aria-labelledby': `ho-${id}-g-${group}`, style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
        h('h4.label', { id: `ho-${id}-g-${group}`, style: { margin: 0 } }, group),
        group === 'Programs' ? h('p.help', { id: `ho-${id}-programs-help`, style: { margin: 0 } }, PROGRAMS_HELP) : null,
        h(
          'div.form-grid',
          fields.map((f) => field(ed, f)),
        ),
      ),
    ),
    foldersSection(ed),
    otherPageNote(ed.d, id),
    h('p.err', { id: `ho-${id}-form-err`, role: 'alert', hidden: !p.formError }, p.formError),
  );
};

/** The host’s ssh destination. @param {Ed} ed */
const nameField = (ed) => {
  const { p, d, fid } = ed;
  return h(
    'div.field',
    h('label.label', { for: fid('name') }, 'SSH destination'),
    h('input.input.mono', {
      id: fid('name'),
      value: d.name,
      spellcheck: 'false',
      autocomplete: 'off',
      'aria-describedby': `${fid('name')}-help ${fid('name')}-err`,
      'aria-errormessage': `${fid('name')}-err`,
      'aria-invalid': p.errors.name ? 'true' : null,
      oninput: (e) => {
        d.name = e.target.value;
      },
      onchange: () => {
        const r = checkDestination(d.name);
        p.errors.name = r.ok ? '' : r.error;
        showError(document.getElementById(`${fid('name')}-err`), p.errors.name);
      },
    }),
    errEl(ed, 'name'),
    h('span.help', { id: `${fid('name')}-help` }, 'Renaming it points it at another machine, so it can’t be renamed while turns run there.'),
  );
};

/**
 * The person’s standing consent to install this Postbox’s version on the host by itself (#464-b2b), as the host’s
 * status has it. It’s kept on this computer, not in the host’s settings, so it saves at once rather than with Save.
 * @param {Ed} ed
 */
const keepUpdatedField = (ed) => {
  const on = S().hostStatus?.[ed.host.id]?.keepUpdated === true;
  const field = checkField({
    id: ed.fid(KEEP_UPDATED),
    label: 'Keep Postbox up to date on this host',
    help: 'Install this Postbox’s version here when it’s missing, once per version.',
    on,
    onToggle: (next) => saveKeepUpdated(ed, next),
    err: ed.p.errors[KEEP_UPDATED] ?? '',
  });
  /** @type {HTMLElement} */ (field.firstElementChild).dataset.stored = String(on);
  return field;
};

/**
 * By host id, the Hosts tab that last drew the host’s editor. Settings closed and opened again draws a new tab, so a
 * save’s answer finds the host’s editor open now there once the tab it was sent from no longer has it open. Held
 * weakly, so a closed tab isn’t kept (#866).
 * @type {Map<string, WeakRef<Panel>>}
 */
const editors = new Map();

/**
 * The tab with the host’s editor open on the page now: the one the save was sent from while it still has it open,
 * since a save’s answer acts on the form it was sent from (#2794), else the tab that last drew it, if that has.
 * @param {Panel} from @param {string} id
 */
const editorOpen = (from, id) => [from, editors.get(id)?.deref()].find((p) => p?.editing === id && p.root.isConnected) ?? null;

/**
 * Saves the consent through PUT /api/hosts/:id/keep-updated. Refused, or its answer lost, the host’s toggle goes back
 * to what the page holds as stored, and what happened shows under it while the host’s editor is open, in the tab it
 * was turned in, else in the tab that last drew it (editorOpen), else in a toast naming the host (switch-save.mjs).
 * @param {Ed} ed @param {boolean} on
 */
const saveKeepUpdated = (ed, on) => {
  const { host, fid } = ed;
  const said = (/** @type {string} */ text) => {
    const p = editorOpen(ed.p, host.id);
    if (!p) return false;
    p.errors[KEEP_UPDATED] = text;
    showError(document.getElementById(`${fid(KEEP_UPDATED)}-err`), text);
    return true;
  };
  said('');
  void switchSaved(api(`/api/hosts/${host.id}/keep-updated`, { on }, 'PUT'), {
    putBack: () => {
      const p = editorOpen(ed.p, host.id);
      if (p) syncKeepUpdated(p, host.id, true);
    },
    title: `Couldn’t change “Keep Postbox up to date” on ${S().hosts[host.id]?.name ?? host.name}`,
    said,
  });
};

/**
 * Sets the open editor’s toggle as the host’s status now has it, when the consent changed elsewhere: another page, or
 * the save it’s waiting on. Only a change of the stored consent moves it (switch-save.mjs, showStored), so another
 * change to the host, heard while the person’s click is on its way, doesn’t turn it back (#2808); a refusal puts it
 * back whatever it shows (force).
 * @param {Panel} p @param {string} id @param {boolean} [force]
 */
export const syncKeepUpdated = (p, id, force = false) => {
  if (p.editing !== id) return;
  const on = String(S().hostStatus?.[id]?.keepUpdated === true);
  showStored(document.getElementById(`ho-${id}-${KEEP_UPDATED}`), on, (box) => box.setAttribute('aria-checked', on), force);
};

/** Each project’s folder on the host. @param {Ed} ed */
const foldersSection = (ed) => {
  const id = ed.host.id;
  const projects = Object.values(S().projects);
  return h(
    'section',
    { 'aria-labelledby': `ho-${id}-g-folders`, style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
    h('h4.label', { id: `ho-${id}-g-folders`, style: { margin: 0 } }, 'Project folders on this host'),
    h(
      'p.help',
      { id: `ho-${id}-folders-help`, style: { margin: 0 } },
      'Where each project’s agents work on this host: an absolute path there, starting with /. Empty: each agent works in a folder of its own under ~/postbox-work there.',
    ),
    projects.length
      ? h(
          'div.form-grid',
          projects.map((pr) => folderField(ed, pr)),
        )
      : h('p.empty-note', 'No projects yet.'),
  );
};

/** One project’s folder on the host. @param {Ed} ed @param {any} pr */
const folderField = (ed, pr) => {
  const { p, d } = ed;
  const cid = `ho-${ed.host.id}-pf-${pr.id}`;
  const folderLabel = `The project’s folder on ${d.name || ed.host.name}`;
  return h(
    'div.field.span',
    h('label.label', { for: cid }, pr.name),
    h('input.input.mono', {
      id: cid,
      value: d.folders[pr.id] ?? '',
      placeholder: '/home/you/project',
      spellcheck: 'false',
      autocomplete: 'off',
      'aria-describedby': `ho-${ed.host.id}-folders-help ${cid}-err`,
      'aria-errormessage': `${cid}-err`,
      'aria-invalid': p.errors[`pf:${pr.id}`] ? 'true' : null,
      oninput: (e) => {
        d.folders[pr.id] = e.target.value;
      },
      onchange: () => {
        const v = d.folders[pr.id].trim();
        const r = v ? checkHostPath(v, folderLabel) : { ok: true };
        p.errors[`pf:${pr.id}`] = r.ok ? '' : /** @type {any} */ (r).error;
        showError(document.getElementById(`${cid}-err`), p.errors[`pf:${pr.id}`]);
      },
    }),
    h('span.err', { id: `${cid}-err`, hidden: !p.errors[`pf:${pr.id}`] }, p.errors[`pf:${pr.id}`] ?? ''),
  );
};
