// Deleting a project from Settings › Projects (#119): one confirm says what goes and what stays, then it goes at once,
// with every conversation in it, as deleting each would (server/project-delete.mjs). Its folder and files stay.

import { api, headerOf, S, threadsOf } from './client.mjs';
import { h, plural } from './dom.mjs';
import { heard } from './go-when-there.mjs';
import { navigate, openDialog, route, say, toast } from './ui.mjs';

export const LAST = 'This is the only project, and Postbox opens on one. Add another project, then delete this one.';

/**
 * The project row’s Delete project… button. With one project it’s off: dimmed (workbench.css, .btn[aria-disabled]),
 * still in the tab order, and it says why. @param {any} p  the project @param {() => void} paint  draws the tab again
 */
export function deleteProjectButton(p, paint) {
  const last = Object.keys(S().projects).length < 2;
  return h(
    'button.btn.sm.danger',
    {
      type: 'button',
      'aria-disabled': String(last),
      title: last ? LAST : undefined,
      'aria-description': last ? LAST : undefined,
      onclick: () => {
        if (!last) confirmDeleteProject(p, paint);
      },
    },
    'Delete project…',
  );
}

/** @param {any} p  the project @param {() => void} paint  draws the tab again, after the delete or a failure */
export function confirmDeleteProject(p, paint) {
  const go = deleteGo(p, paint, () => dlg.close());
  const dlg = openDialog({
    title: `Delete the project “${p.name}”?`,
    sub: p.folder ?? '',
    role: 'alertdialog',
    body: whatGoes(p),
    foot: [h('button.btn', { type: 'button', onclick: () => dlg.close() }, 'Cancel'), go],
  });
}

/**
 * The confirm’s Delete project, which deletes once. While the delete is on its way it waits with aria-disabled, as
 * press-once.mjs holds a pressed control, never `disabled`, so focus stays on it (#2808). Its answer closes the
 * confirm only while it’s still open: closed with Escape meanwhile, focus stays where the person put it.
 * @param {any} p @param {() => void} paint @param {() => void} close
 */
function deleteGo(p, paint, close) {
  const closeOpen = () => go.isConnected && close();
  const go = h(
    'button.btn.danger',
    {
      type: 'button',
      onclick: () => {
        // One delete: a second press would ask for a project already gone, and report that as a failure.
        if (go.getAttribute('aria-disabled') === 'true') return;
        go.setAttribute('aria-disabled', 'true');
        return api(`/api/projects/${p.id}`, null, 'DELETE')
          .then(async () => {
            closeOpen();
            // Once the page has heard it’s gone, so the page under Settings doesn’t open a conversation of it.
            await heard(() => !S().projects[p.id]);
            // A conversation of it left when it went (main.mjs); the project’s own page leaves here.
            if (route().projectId === p.id) navigate('#/');
            paint();
            say(`Deleted the project “${p.name}”`);
          })
          .catch((e) => {
            closeOpen();
            // Some of its conversations may be gone already: the tab shows what’s left.
            paint();
            toast({ title: 'Couldn’t delete the project', text: e.message, level: 'blocking' });
          });
      },
    },
    'Delete project',
  );
  return go;
}

/** What deleting a project erases and what it keeps, as deleting a conversation lists them. @param {any} p */
function whatGoes(p) {
  const conversations = threadsOf(p.id);
  // Every thread in it goes, a conversation’s topic and side threads with it (server/threads.mjs gives them its project).
  const threads = Object.values(S().threads).filter((t) => t.projectId === p.id);
  const messages = threads.reduce((n, t) => n + (headerOf(t.id).count ?? 0), 0);
  const topics = threads.length - conversations.length;
  const apps = Object.values(S().apps).filter((a) => S().threads[a.threadId]?.projectId === p.id).length;
  const li = (ok, text) =>
    h('li', h(`span.i.i-${ok ? 'check' : 'x'}.i-sm`, { style: { color: ok ? 'var(--good)' : 'var(--alert-ink)' }, 'aria-hidden': 'true' }), h('span', text));
  return [
    h(
      'div.field',
      h('span.label', 'This erases'),
      h(
        'ul.what-goes',
        li(
          false,
          conversations.length
            ? `${plural(conversations.length, 'conversation')}, as deleting each would: ${plural(messages, 'message')}, ${plural(apps, 'app')} and ${plural(topics, 'topic or side thread', 'topic or side threads')}`
            : 'The project itself: it has no conversations',
        ),
        li(false, 'The agents’ sessions in them, and their context'),
      ),
    ),
    h(
      'div.field',
      h('span.label', 'This stays'),
      h(
        'ul.what-goes',
        li(true, 'The personas and their other sessions'),
        li(true, p.folder ? `Files in ${p.folder}` : 'Files on the hosts its agents worked on'),
      ),
    ),
    h('p.small.dim', 'It goes at once. This can’t be undone.'),
  ];
}
