// A host’s short name, in its settings editor (app/js/hosts-editor.mjs): the badge the agents list shows for it in
// place of its SSH destination (shared/host-badge.mjs). Empty, the badge is made from the destination, or for a host
// reached by an IP address, from the name it gave itself or, until it has, from its id; the field’s placeholder shows
// what that badge is.

import { badgeOf, checkShortName, SHORT_MAX } from '/shared/host-badge.mjs';
import { h } from './dom.mjs';
import { errEl } from './hosts-fields.mjs';
import { showError } from './hosts-parts.mjs';

/** @typedef {import('./hosts-fields.mjs').Ed} Ed */

/**
 * The badge the host has with no short name: the name it gave itself goes with its destination, so not with one being
 * typed (#2716). @param {Ed} ed
 */
export function placeholderOf({ d, host }) {
  const name = d.name || host.name;
  return badgeOf({ id: host.id, name, machine: name === host.name ? host.machine : undefined });
}

/** The field, under the SSH destination. @param {Ed} ed */
export function shortField(ed) {
  const { p, d, fid } = ed;
  const id = fid('short');
  return h(
    'div.field',
    h('label.label', { for: id }, 'Short name'),
    h('input.input.mono', {
      id,
      value: d.short,
      placeholder: placeholderOf(ed),
      spellcheck: 'false',
      autocomplete: 'off',
      'aria-describedby': `${id}-help ${id}-err`,
      'aria-errormessage': `${id}-err`,
      'aria-invalid': p.errors.short ? 'true' : null,
      oninput: (e) => {
        d.short = e.target.value;
      },
      onchange: () => {
        const r = checkShortName(d.short);
        p.errors.short = r.ok ? '' : r.error;
        showError(document.getElementById(`${id}-err`), p.errors.short);
      },
    }),
    errEl(ed, 'short'),
    h('span.help', { id: `${id}-help` }, `Up to ${SHORT_MAX} characters, shown for this host in the agents list. Leave it empty to use its machine’s name.`),
  );
}

/**
 * The short name a save sends: nothing when the form doesn’t send it (form-start.mjs), else checked: { short }, or the
 * error it’s refused with, which goes under the field. @param {{ short: string }} d @param {Record<string, any>} patch
 * the editor’s fields the save sends: those changed since the form started, and those a save not yet answered sent
 * @returns {{ patch: { short?: string }, error: string }}
 */
export function shortPatch(d, patch) {
  // Unchanged, it isn’t checked or sent: one stored before #1052’s check refused hidden characters is kept (#1052).
  if (!Object.hasOwn(patch, 'short')) return { patch: {}, error: '' };
  const r = checkShortName(d.short);
  if (!r.ok) return { patch: {}, error: r.error };
  return { patch: { short: r.value }, error: '' };
}
