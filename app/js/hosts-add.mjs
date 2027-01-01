// The Hosts tab’s New host form (app/js/hosts.mjs): the ssh destination of a host to add, checked as the server checks
// it, and focus on the new host’s Install… once its card shows it.

import { checkDestination } from '/shared/remote-settings.mjs';
import { api } from './client.mjs';
import { h } from './dom.mjs';
import { toast } from './ui.mjs';

/** @typedef {import('./hosts.mjs').Panel} Panel */

/** Back from New host to the list, with focus on its +. @param {Panel} p */
export const leaveAdd = (p) => {
  p.adding = false;
  p.addError = '';
  p.paint();
  document.getElementById('ho-new')?.focus();
};

/** @param {Panel} p */
export const addForm = (p) => {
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
export const add = (p) => {
  const r = checkDestination(p.addName);
  if (!r.ok) {
    p.addError = r.error;
    p.paint();
    document.getElementById('ho-add')?.focus();
    return;
  }
  // Its answer goes on from this form only while it’s still open: a host’s editor opened since stays (#2766).
  const form = document.getElementById('ho-add');
  api('/api/hosts', { name: r.value })
    .then((made) => {
      toast({ title: `Added ${made.name}`, text: 'Install Postbox there before an agent runs on it.' });
      if (p.addName.trim() === r.value) p.addName = '';
      if (!form?.isConnected) return;
      p.addError = '';
      p.added = made.id;
      p.adding = false;
      p.paint();
      // On the list’s + until the page hears of the host, which can be after this; then on its Install… (focusAdded).
      document.getElementById('ho-new')?.focus();
      focusAdded(p);
    })
    .catch((e) => {
      if (!form?.isConnected) return void toast({ title: `Couldn’t add ${r.value}`, text: e.message, level: 'blocking' });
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
export const focusAdded = (p) => {
  const el = p.added ? document.getElementById(`ho-${p.added}-install`) : null;
  if (!el) return;
  p.added = null;
  const at = document.activeElement;
  if (!at || at === document.body || at.closest('.ho-add') || at.id === 'ho-new') el.focus();
};
