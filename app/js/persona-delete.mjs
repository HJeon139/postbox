// Deleting a persona from its sheet (#208): one confirm says what goes and what stays, then it goes at once, as
// deleting a session or a conversation does (server/persona-delete.mjs).

import { api, S } from './client.mjs';
import { h, plural } from './dom.mjs';
import { heard } from './go-when-there.mjs';
import { confirmRemove } from './remove-from-room.mjs';
import { openDialog, say, toast } from './ui.mjs';

/**
 * The sheet’s last two buttons: Retire (or Bring back), and Delete, which asks first. A temporary agent (#1614) is in one
 * room for one task, so it has Remove alone, as that room’s Members list has.
 * @param {any} p  the persona @param {() => void} back  what the sheet does after Save
 */
export function lifeButtons(p, back) {
  if (p.child) {
    const remove = () => {
      const se = Object.values(S().sessions).find((x) => x.personaId === p.id);
      if (se) confirmRemove(se, { removed: back });
      else back(); // it has left
    };
    return [h('button.btn.danger', { type: 'button', onclick: remove }, 'Remove…')];
  }
  return [
    h(
      'button.btn',
      { type: 'button', onclick: () => api(`/api/personas/${p.id}`, { retired: !p.retired }, 'PATCH').then(back) },
      p.retired ? 'Bring back' : 'Retire',
    ),
    h('button.btn.danger', { type: 'button', onclick: () => confirmDeletePersona(p, back) }, 'Delete…'),
  ];
}

/** @param {any} p  the persona @param {() => void} back  what the sheet does after, as Save and Retire do */
export function confirmDeletePersona(p, back) {
  const dlg = openDialog({
    title: `Delete ${p.handle}?`,
    sub: p.description || undefined,
    role: 'alertdialog',
    body: whatGoes(p),
    foot: [
      h('button.btn', { type: 'button', onclick: () => dlg.close() }, 'Cancel'),
      h(
        'button.btn.danger',
        {
          type: 'button',
          onclick: () =>
            api(`/api/personas/${p.id}`, null, 'DELETE')
              .then(async () => {
                dlg.close();
                // The sheet’s list doesn’t follow the stream, so it waits to hear of the delete, then leaves it out.
                await heard(() => !S().personas[p.id]);
                back();
                say(`Deleted ${p.handle}`);
              })
              .catch((e) => toast({ title: 'Couldn’t delete it', text: e.message, level: 'blocking' })),
        },
        `Delete ${p.handle}`,
      ),
    ],
  });
}

/** What deleting a persona erases and what it keeps, as deleting a session lists them. @param {any} p */
function whatGoes(p) {
  const sessions = Object.values(S().sessions).filter((se) => se.personaId === p.id);
  const li = (ok, text) =>
    h('li', h(`span.i.i-${ok ? 'check' : 'x'}.i-sm`, { style: { color: ok ? 'var(--good)' : 'var(--alert-ink)' }, 'aria-hidden': 'true' }), h('span', text));
  return [
    h(
      'div.field',
      h('span.label', 'This erases'),
      h(
        'ul.what-goes',
        li(false, `${p.handle}, its instructions and its settings`),
        li(false, `Its ${plural(sessions.length, 'session')}: it leaves every room it’s in, and a conversation it’s alone in goes with it`),
        li(false, 'What it remembered: its own memory, in every project'),
        // A host removes it when Postbox next connects there with this version on the host (#491); its card says so meanwhile.
        p.remote?.hostId ? li(false, 'Its memory on hosts, each the next time Postbox connects there, once the host runs this version') : null,
      ),
    ),
    h('div.field', h('span.label', 'This stays'), h('ul.what-goes', li(true, 'Other agents, and their memory'), li(true, 'Files in the project folders'))),
    h('p.small.dim', 'It goes at once. This can’t be undone. A new agent with the same name starts with no memory.'),
  ];
}
