// The main menu’s Projects (#1735): the list of projects, each with its folder, where its pushes go and its actions,
// and a form for one at a time: a new project, or the repository a project pushes to.

import { afterPress } from './after-press.mjs';
import { api, client, S } from './client.mjs';
import { h } from './dom.mjs';
import { followStored, notSaved, openForm, otherPageLine, saveChanges, toSend } from './form-start.mjs';
import { heard } from './go-when-there.mjs';
import { barAction, barSign, formHead, listHead, pickList } from './manage-list.mjs';
import { confirmDeleteProject, deleteProjectButton, LAST } from './project-delete.mjs';
import { toast } from './ui.mjs';

/** What a project of a hosted Postbox shows where a local one shows its folder: it has none on the server. */
const ON_HOSTS = 'Folders on its hosts';
const ON_HOSTS_HELP =
  'Agents work on hosts. Set where this project’s agents work on each host in Settings › Hosts; until then, each works in a folder of its own there.';

/**
 * @param {() => void} paint  draws the tab again @param {(...actions: any[]) => null} setFoot  pins the tab’s actions
 * @param {Record<string, any>} at  what the tab is editing: a project’s id, 'new', or nothing
 */
export function projectsTab(paint, setFoot, at) {
  const back = () => {
    at.projects = null;
    paint();
  };
  const open = (/** @type {string} */ id, /** @type {string} */ focus) => {
    at.projects = id;
    paint();
    document.getElementById(focus)?.focus();
  };
  if (at.projects === 'new') return newProject(setFoot, back);
  const editing = at.projects ? S().projects[at.projects] : null;
  if (editing) return editProject(editing, setFoot, back);
  const only = Object.keys(S().projects).length < 2 ? LAST : '';
  const { list, bar } = pickList({
    label: 'Projects',
    at,
    name: 'pickedProject',
    empty: 'No projects yet.',
    rows: Object.values(S().projects).map((p) => ({
      key: p.id,
      name: p.name,
      className: 'project-row',
      facts: [p.folder ?? ON_HOSTS, p.pushUrl ? `Pushes you ask for go to ${p.pushUrl}` : 'Pushes you ask for ask you first'],
    })),
    open: (r) => open(r.key, `pj-push-${r.key}`),
    controls: (r) => [
      barSign('+', 'New project', () => open('new', 'pj-n'), { id: 'pj-new' }),
      r && barSign('−', `Delete project ${r.name}…`, () => confirmDeleteProject(S().projects[r.key], paint), { off: only }),
      r && barAction('Edit', r.name, () => open(r.key, `pj-push-${r.key}`), { id: `pj-edit-${r.key}` }),
    ],
  });
  followRemovals(list, paint);
  return [listHead('Projects', bar, { pinned: true }), list];
}

/**
 * Draws the list again once a project in it has gone, as the page hears it: Settings opened after a delete’s answer and
 * before the page heard it drew the project’s row, with a − for a project the page no longer has (#2843). With a
 * confirm open over Settings, it waits for focus to come back to Settings, on the confirm’s opener, so focus stays near
 * it. Never under a press: one that ends on a control the repaint put in place of the pressed one isn’t a click.
 * @param {HTMLElement} list @param {() => void} paint
 */
function followRemovals(list, paint) {
  const shown = Object.keys(S().projects);
  const repaint = () => afterPress(list, () => list.isConnected && paint());
  const off = client.on(() => {
    if (!list.isConnected) return off();
    if (shown.every((id) => S().projects[id])) return;
    off();
    const sheet = list.closest('.backdrop');
    const top = [...document.querySelectorAll('body > .backdrop')].at(-1);
    if (sheet && top !== sheet) sheet.addEventListener('focusin', repaint, { once: true });
    else repaint();
  });
}

/** @param {(...actions: any[]) => null} setFoot @param {() => void} back */
function newProject(setFoot, back) {
  const name = h('input.input', { id: 'pj-n', placeholder: 'Project name' });
  // On a hosted Postbox a project has no folder on the server, so the form asks for none (hosted.md, “What assumed
  // one computer”).
  const hosted = client.config?.hosted === true;
  const folder = h('input.input', { id: 'pj-f', placeholder: '/Users/you/Documents/project', 'aria-describedby': 'pj-f-help' });
  const create = () =>
    api('/api/projects', hosted ? { name: name.value } : { name: name.value, folder: folder.value })
      .then(async (made) => {
        toast({ title: `Created ${name.value || 'the project'}` });
        // Once the page has heard of it, so the list shows it, and the only project’s Delete turns on (#119).
        await heard(() => S().projects[made.id]);
        back();
      })
      .catch((e) => toast({ title: 'Couldn’t create the project', text: e.message, level: 'blocking' }));
  setFoot(h('span.grow'), h('button.btn.send', { type: 'button', onclick: create }, 'Create project'));
  return [
    ...formHead('All projects', back, 'New project'),
    h('div.field', h('label.label', { for: 'pj-n' }, 'Name'), name),
    hosted
      ? h('div.field', h('span.label', 'Folder'), h('span.help', { id: 'pj-f-help' }, ON_HOSTS_HELP))
      : h(
          'div.field',
          h('label.label', { for: 'pj-f' }, 'Root folder'),
          folder,
          h('span.help', { id: 'pj-f-help' }, 'The folder bounds the file picker and is where Claude Code sessions start.'),
        ),
  ];
}

/**
 * A project’s form: its folder, as it was made, and the repository a push you ask an agent for goes to (#296). Postbox
 * makes that push itself, to this repository only, so an agent can’t send it elsewhere by changing its git settings.
 * @param {any} p @param {(...actions: any[]) => null} setFoot @param {() => void} back
 */
function editProject(p, setFoot, back) {
  const id = `pj-push-${p.id}`;
  const form = openForm(p.id, { url: p.pushUrl ?? '' });
  const input = /** @type {HTMLInputElement} */ (
    h('input.input.mono', {
      id,
      value: form.start.url,
      placeholder: 'https://github.com/owner/name.git',
      'aria-describedby': `${id}-help ${id}-other`,
    })
  );
  const line = otherPageLine('url');
  line.id = `${id}-other`;
  form.values = () => ({ url: input.value });
  form.set = (_k, v) => {
    input.value = v;
  };
  form.alive = () => input.isConnected;
  form.stored = () => (S().projects[p.id] ? { url: S().projects[p.id].pushUrl ?? '' } : null);
  followStored([line], form, { control: () => input });
  const save = () => saveProject(form, back);
  setFoot(deleteProjectButton(p, back), h('span.grow'), h('button.btn.send', { type: 'button', onclick: save }, 'Save'));
  return [
    ...formHead('All projects', back, p.name),
    h(
      'div.field',
      h('span.label', 'Root folder'),
      p.folder ? h('span.mono', { style: { overflowWrap: 'anywhere' } }, p.folder) : h('span', ON_HOSTS),
      h('span.help', p.folder ? 'Set when the project was made.' : ON_HOSTS_HELP),
    ),
    h(
      'div.field',
      h('label.label', { for: id }, 'Repository to push to'),
      input,
      h(
        'span.help',
        { id: `${id}-help` },
        'When you ask an agent to push, Postbox pushes its branch here itself. Empty, every push asks you first. A folder on this computer runs that repository’s own hooks when it receives a push.',
      ),
      line,
    ),
  ];
}

/**
 * Saves the repository if it changed. Its answer goes back to the list only while the form is on the page with nothing
 * typed since. @param {import('./form-start.mjs').Form} form @param {() => void} back
 */
function saveProject(form, back) {
  const patch = toSend(form);
  if (!Object.keys(patch).length) return void back();
  return saveChanges(
    form,
    patch,
    () => api(`/api/projects/${form.key}/push-url`, patch, 'PUT'),
    (kept) => ({ url: kept.pushUrl ?? '' }),
  )
    .then(({ moved }) => {
      const url = patch.url.trim();
      toast({ title: url ? `Pushes you ask for go to ${url}` : 'Pushes you ask for ask you first' });
      if (!moved && form.alive()) back();
    })
    .catch((e) => {
      const put = (e.reopened?.put ?? []).map((/** @type {[string, any]} */ [, v]) => v || 'No repository');
      toast({ title: 'Couldn’t save the repository', text: notSaved(e.message, put), level: 'blocking' });
    });
}
