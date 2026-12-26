// This module is the Remote hosts tab in Settings (#120; designs/architecture/remote-hosts.md, “Settings”): status,
// settings, project folders, and confirmations for install, takeover, and removal. It validates input with the server’s
// checks in shared/remote-settings.mjs so refusals match; the server still validates at the boundary.

import { checkDestination } from '/shared/remote-settings.mjs';
import { api, client, S } from './client.mjs';
import { fill, h } from './dom.mjs';
import { confirmRemove } from './hosts-confirm.mjs';
import { editor, editorActions, openEditor, syncKeepUpdated } from './hosts-editor.mjs';
import { paintStatus, statusLine, statusView } from './hosts-status.mjs';
import { barSign, formHead, listHead, pickList } from './manage-list.mjs';
import { keepFocus, toast } from './ui.mjs';

/**
 * The Hosts tab’s state, kept across repaints: the host being edited and the editor’s values (draft), each field’s
 * error, the form’s, whether it’s saving, the Add a host field, and the host just added, whose Install… gets focus.
 * @typedef {{ name: string, short: string, v: Record<string, any>, folders: Record<string, string> }} Draft
 * @typedef {{ root: HTMLElement, editing: string | null, draft: Draft | null, errors: Record<string, string>, formError: string,
 *   saving: boolean, addName: string, addError: string, added: string | null, adding: boolean, picked: Record<string, any>,
 *   setFoot: (...actions: any[]) => null, paint: () => void }} Panel
 *   adding: the New host form shows; picked: the list’s pick (app/js/manage-list.mjs); setFoot: pins a form’s or the editor’s actions under the sheet
 */

/**
 * The Hosts tab of Settings: one element that keeps itself current, so a host’s status changes while you look.
 * @param {(...actions: any[]) => null} setFoot  pins the tab’s actions under the sheet
 * @returns {HTMLElement}
 */
export function hostsPanel(setFoot) {
  const root = h('div.hosts', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } });
  /** @type {Panel} */
  const p = {
    root,
    editing: null,
    draft: null,
    errors: {},
    formError: '',
    saving: false,
    addName: '',
    addError: '',
    added: null,
    adding: false,
    picked: {},
    setFoot,
    paint: () => keepBarFocus(() => keepFocus(root, () => fill(root, ...view(p)))),
  };
  listen(p);
  p.paint();
  return root;
}

/**
 * Live while it’s on the page; it stops listening once it’s gone (another tab, or Settings closed). Settings puts the
 * panel on the page as it builds it (sheets.mjs), so any change or tick that finds it off the page finds it gone:
 * waiting to have seen it first kept a panel left before either for good, ticking (#945).
 * @param {Panel} p
 */
function listen(p) {
  const off = client.on((ch) => {
    if (!p.root.isConnected) return stop();
    if (ch.type === 'host.status' || ch.type === 'host.forget') {
      paintStatus(p, ch.data?.id);
      syncKeepUpdated(p, ch.data?.id);
    } else if (['host', 'project', 'persona', 'load'].includes(ch.type)) onChange(p);
    focusAdded(p);
  });
  // “Last heard from” moves on with the clock.
  const tick = setInterval(() => {
    if (!p.root.isConnected) return stop();
    for (const id of Object.keys(S().hosts ?? {})) paintStatus(p, id);
  }, 30_000);
  const stop = () => {
    off();
    clearInterval(tick);
  };
}

/**
 * Handles a host, project, persona or load change without tearing down an open editor or New host form while the
 * person is working in it (#2725). If the edited host was removed, the editor closes and the tab repaints.
 * @param {Panel} p
 */
function onChange(p) {
  if (p.adding) return;
  if (p.editing) {
    if (S().hosts?.[p.editing]) {
      paintStatus(p, p.editing);
      syncKeepUpdated(p, p.editing);
      return;
    }
    p.editing = null;
    p.draft = null;
  }
  p.paint();
}

/**
 * A repaint draws the sheet’s foot again (the editor’s Save and Cancel), outside what keepFocus looks after: a control
 * there that had focus has it again, by its id. The list’s bar is inside the panel, so keepFocus keeps its focus.
 * @param {() => void} paint
 */
function keepBarFocus(paint) {
  const at = /** @type {HTMLElement | null} */ (document.activeElement);
  const id = at?.closest('.d-foot') ? at.id : '';
  paint();
  if (id && document.activeElement?.id !== id) document.getElementById(id)?.focus();
}

const hosts = () => Object.values(S().hosts ?? {}).sort((a, b) => a.createdAt - b.createdAt);

/**
 * The tab as every list in the main menu is (#1735, app/js/manage-list.mjs): the hosts, one picked, with + − and Edit in
 * the row of their heading, and the pick’s status under the list, since a host’s state is what you came to see. + shows the
 * New host form in the list’s place.
 * @param {Panel} p
 */
const view = (p) => {
  const all = hosts();
  if (p.adding) {
    p.setFoot(h('span.grow'), h('button.btn.send', { type: 'button', id: 'ho-add-btn', onclick: () => add(p) }, 'Add host'));
    return [...formHead('All hosts', () => leaveAdd(p), 'New host'), addForm(p)];
  }
  if (p.added && all.some((x) => x.id === p.added)) p.picked.host = p.added;
  const { list, bar } = pickList({
    label: 'Hosts',
    at: p.picked,
    name: 'host',
    empty: 'No hosts yet.',
    rows: all.map((host) => ({ key: host.id, name: host.name, facts: [h('span', { dataset: { rowStatus: host.id } }, statusLine(host))] })),
    // Another host picked: its status shows, and an editor left open on the last one closes without saving.
    onPick: () => {
      p.editing = null;
      p.draft = null;
      p.paint();
      // The repaint drew the list again: focus goes to the pick in it, so the arrow keys go on from there.
      /** @type {HTMLElement | null} */ (p.root.querySelector('.pick-list [aria-selected="true"]'))?.focus();
    },
    open: (r) => openEditor(p, S().hosts[r.key]),
    controls: (r) => hostBar(p, r && S().hosts?.[r.key]),
  });
  const picked = all.find((x) => x.id === p.picked.host) ?? all[0];
  // While a host is edited, the foot holds its Save and Cancel, and the list’s bar is away until the edit ends.
  const editing = Boolean(picked && p.editing === picked.id);
  if (editing) p.setFoot(...editorActions(p, picked));
  else p.setFoot();
  return [
    h('p.small.dim', 'Agents can run on another computer you reach with ssh, while Postbox stays here. Pick a host for an agent in its settings.'),
    listHead('Hosts', editing ? null : bar, { pinned: true }),
    list,
    picked ? hostCard(p, picked) : null,
  ];
};

/** The list’s bar: + for a new host, then − and Edit for the one picked. @param {Panel} p @param {any} host  the pick, or none */
const hostBar = (p, host) => {
  return [
    barSign(
      '+',
      'Add a host',
      () => {
        p.adding = true;
        p.paint();
        document.getElementById('ho-add')?.focus();
      },
      { id: 'ho-new' },
    ),
    host &&
      h(
        'button.btn.sm.sign',
        {
          type: 'button',
          id: `ho-${host.id}-remove`,
          'aria-label': `Remove ${host.name}`,
          title: `Remove ${host.name}…`,
          onclick: () => confirmRemove(host),
        },
        '−',
      ),
    host &&
      h(
        'button.btn.sm',
        { type: 'button', id: `ho-${host.id}-edit`, 'aria-label': `Edit settings for ${host.name}`, onclick: () => openEditor(p, host) },
        'Edit',
      ),
  ];
};

/** Back from New host to the list, with focus on its +. @param {Panel} p */
const leaveAdd = (p) => {
  p.adding = false;
  p.addError = '';
  p.paint();
  document.getElementById('ho-new')?.focus();
};

/** The picked host’s status, and its editor while it’s being edited. @param {Panel} p @param {any} host */
const hostCard = (p, host) => {
  const id = host.id;
  const titleId = `ho-${id}-t`;
  return h(
    'section.block.ho-card',
    { 'aria-labelledby': titleId, dataset: { host: id } },
    h(
      'div',
      { style: { padding: '12px', display: 'flex', flexDirection: 'column', gap: '10px' } },
      h('h3.mono', { id: titleId, style: { margin: 0, fontSize: '14px', overflowWrap: 'anywhere' } }, host.name),
      h('div', { dataset: { status: id }, style: { display: 'flex', flexDirection: 'column', gap: '10px' } }, statusView(p, host)),
      p.editing === id ? editor(p, host) : null,
    ),
  );
};

// ── Adding ──

/** @param {Panel} p */
const addForm = (p) => {
  const input = h('input.input.mono', {
    id: 'ho-add',
    value: p.addName,
    placeholder: 'user@host.example.com',
    spellcheck: 'false',
    autocomplete: 'off',
    'aria-describedby': 'ho-add-help',
    'aria-errormessage': 'ho-add-err',
    'aria-invalid': p.addError ? 'true' : null,
    oninput: (e) => {
      p.addName = e.target.value;
    },
    onkeydown: (e) => {
      if (e.key === 'Enter') add(p);
    },
  });
  return h(
    'section.ho-add',
    { 'aria-labelledby': 'ho-add-h', style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
    h('h3.label', { id: 'ho-add-h', style: { margin: 0 } }, 'Add a host'),
    h(
      'div.field',
      h('label.label', { for: 'ho-add' }, 'SSH destination'),
      input,
      h('span.err', { id: 'ho-add-err', role: 'alert', hidden: !p.addError }, p.addError),
      h(
        'span.help',
        { id: 'ho-add-help' },
        'An alias from your ~/.ssh/config, a host name, or user@host. Postbox runs your own ssh, so your config’s ProxyJump, certificates and known hosts apply.',
      ),
    ),
  );
};

/** @param {Panel} p */
const add = (p) => {
  const r = checkDestination(p.addName);
  if (!r.ok) {
    p.addError = r.error;
    p.paint();
    document.getElementById('ho-add')?.focus();
    return;
  }
  api('/api/hosts', { name: r.value })
    .then((made) => {
      p.addName = '';
      p.addError = '';
      toast({ title: `Added ${made.name}`, text: 'Install Postbox there before an agent runs on it.' });
      p.added = made.id;
      p.adding = false;
      p.paint();
      // On the list’s + until the page hears of the host, which can be after this; then on its Install… (focusAdded).
      document.getElementById('ho-new')?.focus();
      focusAdded(p);
    })
    .catch((e) => {
      p.addError = e.message;
      p.paint();
      document.getElementById('ho-add')?.focus();
    });
};

/**
 * A host just added: its Install… gets focus once its card shows it, since its status can reach the page just after
 * the host does. Not if you’ve moved on meanwhile, from the New host form or the list’s +, where adding leaves you.
 * @param {Panel} p
 */
const focusAdded = (p) => {
  const el = p.added ? document.getElementById(`ho-${p.added}-install`) : null;
  if (!el) return;
  p.added = null;
  const at = document.activeElement;
  if (!at || at === document.body || at.closest('.ho-add') || at.id === 'ho-new') el.focus();
};
