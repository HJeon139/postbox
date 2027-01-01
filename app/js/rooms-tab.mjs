// The main menu’s Rooms (#1735): every conversation and room, each with who is in it and its actions, and a form for
// one at a time: its title and its members, agents and people in one list, as both are seats in it.

import { api, S } from './client.mjs';
import { h } from './dom.mjs';
import { followStored, notSaved, openForm, otherPageLine, saveChanges, toSend } from './form-start.mjs';
import { heard } from './go-when-there.mjs';
import { onChangeWhileAlive } from './held-weakly.mjs';
import { checkField } from './hosts-parts.mjs';
import { barAction, barSign, formHead, listHead, pickList, sectionHead } from './manage-list.mjs';
import { agentsIn, membersList } from './room-members.mjs';
import { switchSaved } from './switch-save.mjs';
import { deleteFromHere } from './thread-delete.mjs';
import { navigate, route, toast } from './ui.mjs';

const rooms = () =>
  Object.values(S().threads)
    .filter((/** @type {any} */ t) => t.kind !== 'side' && t.kind !== 'topic')
    .sort((/** @type {any} */ a, /** @type {any} */ b) => a.title.localeCompare(b.title));
/** The project a new room is made in: the one that’s open, else the first. */
const openProject = () => {
  const r = /** @type {any} */ (route());
  return S().threads[r?.threadId]?.projectId ?? r?.projectId ?? Object.keys(S().projects)[0];
};

/**
 * @param {() => void} paint @param {(...actions: any[]) => null} setFoot @param {Record<string, any>} at  the room being edited, and the picks
 * @param {Record<string, Function>} sheets  the sheets the tab opens, and close, which closes the menu
 *
 * − asks over the menu, as every list’s confirm does, so Cancel returns to the list; the menu closes once the room is gone.
 */
export function roomsTab(paint, setFoot, at, sheets) {
  const back = () => {
    at.rooms = null;
    at.direct = false;
    paint();
  };
  const editing = at.rooms ? S().threads[at.rooms] : null;
  if (editing) return roomForm(editing, paint, setFoot, back, at, sheets);
  const leave = (/** @type {() => void} */ then) => () => {
    sheets.close();
    then();
  };
  const edit = (/** @type {string} */ id) => {
    at.rooms = id;
    paint();
    document.getElementById('rm-title')?.focus();
  };
  const { list, bar } = pickList({
    label: 'Rooms and conversations',
    at,
    name: 'pickedRoom',
    empty: 'No rooms or conversations yet.',
    rows: rooms().map((/** @type {any} */ t) => ({
      key: t.id,
      name: t.title,
      facts: [
        `${
          agentsIn(t.id)
            .map((/** @type {any} */ se) => `@${se.handle}`)
            .join(', ') || 'No agents'
        } · in ${S().projects[t.projectId]?.name ?? 'no project'}`,
      ],
    })),
    open: (r) => edit(r.key),
    controls: (r) => [
      barSign(
        '+',
        'New room',
        leave(() => sheets.openNewThread(openProject(), { room: true })),
        { id: 'rm-new' },
      ),
      r && barSign('−', `Delete ${r.name}…`, () => sheets.confirmDeleteThread(r.key, sheets.close)),
      r && barAction('Edit', r.name, () => edit(r.key)),
      r &&
        barAction(
          'Open',
          r.name,
          leave(() => navigate(`#/t/${r.key}`)),
        ),
    ],
  });
  return [listHead('Rooms', bar, { pinned: true }), list];
}

/** A room’s form: its title, who is in it, and the agents that could be. */
function roomForm(
  /** @type {any} */ t,
  /** @type {() => void} */ paint,
  /** @type {(...actions: any[]) => null} */ setFoot,
  /** @type {() => void} */ back,
  /** @type {Record<string, any>} */ at,
  /** @type {any} */ sheets,
) {
  const form = openForm(t.id, { title: t.title });
  const title = /** @type {HTMLInputElement} */ (
    h('input.input', {
      id: 'rm-title',
      value: form.start.title,
      'aria-describedby': 'rm-title-other',
      onkeydown: (/** @type {KeyboardEvent} */ e) => e.key === 'Enter' && void save(),
    })
  );
  const line = otherPageLine('title');
  line.id = 'rm-title-other';
  form.values = () => ({ title: title.value });
  form.set = (_k, v) => {
    title.value = v;
  };
  form.alive = () => title.isConnected;
  form.stored = () => (S().threads[t.id] ? { title: S().threads[t.id].title } : null);
  followStored([line], form, { control: () => title });
  // Opened on this room from the room itself (its Manage button, /rename), Save goes back there; from the list, to the list.
  const save = () => saveRoom(form, at.direct ? sheets.close : back, !at.direct);
  setFoot(
    h(
      'button.btn.danger',
      {
        type: 'button',
        'aria-label': `Delete ${t.title}…`,
        onclick: () => sheets.confirmDeleteThread(t.id, sheets.close),
      },
      'Delete…',
    ),
    h('span.grow'),
    h('button.btn.send', { type: 'button', onclick: save }, 'Save'),
  );
  const members = membersList(t, paint, at, sheets);
  return [
    ...formHead('All rooms', back, t.title),
    goneLine(t.id, t.title),
    h('div.field', h('label.label', { for: 'rm-title' }, 'Title'), title, line),
    listHead('Members', members.bar),
    members.list,
    members.zone, // under the rows, so nothing moves under a drag
    members.hint,
    // Why − can be off, in words on the page: a title shows only under a pointer.
    h(
      'span.help',
      'The people of this Postbox are in every room, and a room keeps at least one agent. + adds an agent you have, and − removes the one picked.',
    ),
    sectionHead('More'),
    standInField(t),
    h('div.row-flex.wrap', h('button.btn.sm', { type: 'button', onclick: () => sheets.openPermissions({ threadId: t.id }) }, 'Permissions…')),
  ];
}

/**
 * Saves the title if it changed. Its answer closes the form only while it’s on the page with nothing typed since: for
 * the list, once the page has heard of the new title, so the list shows it.
 * @param {import('./form-start.mjs').Form} form @param {() => void} done  closes the form @param {boolean} toList
 */
function saveRoom(form, done, toList) {
  const patch = toSend(form);
  if (!Object.keys(patch).length) return void done();
  const untouched = () => form.alive() && !Object.keys(toSend(form)).length;
  return saveChanges(
    form,
    patch,
    () => api(`/api/threads/${form.key}`, patch, 'PATCH'),
    (kept) => ({ title: kept.title }),
  )
    .then(async () => {
      toast({ title: `Saved ${patch.title}` });
      if (toList && untouched()) await heard(() => S().threads[form.key]?.title === patch.title.trim());
      if (untouched()) done();
    })
    .catch((e) => {
      const put = (e.reopened?.put ?? []).map((/** @type {[string, any]} */ [, v]) => v);
      toast({ title: 'Couldn’t save the room', text: notSaved(e.message, put), level: 'blocking' });
    });
}

/**
 * The room’s stand-in (designs/architecture/stand-in.md, “On or off, per room”), saved as it’s turned: off unless the
 * person turns it on. It shows what’s stored when another page turns it (followStandIn), so a click sends what the
 * person sees. @param {any} t
 */
function standInField(t) {
  const id = `rm-stand-in-${t.id}`;
  const field = checkField({
    id,
    label: 'Stand in for me after an hour away',
    help: 'When a card, a review or a question has waited on you for an hour and you haven’t said to hold it, a model answers in your place from your own past decisions. Its answers are marked as the stand-in’s, with its reasons. It never confirms, grants, merges or spends.',
    on: t.standIn === true,
    onToggle: (on) =>
      void switchSaved(api(`/api/threads/${t.id}`, { standIn: on }, 'PATCH'), {
        putBack: () => document.getElementById(id)?.setAttribute('aria-checked', String(S().threads[t.id]?.standIn === true)),
        title: `Couldn’t change the stand-in for ${S().threads[t.id]?.title ?? t.title}`,
      }),
  });
  onChangeWhileAlive(/** @type {HTMLElement} */ (field.firstElementChild), followStandIn(t.id, t.standIn === true));
  return field;
}

/**
 * What the form says once the page hears its room was deleted elsewhere, by another page or an agent, while it’s open
 * (#2808): nothing in it can be saved. An alert, so a screen reader says it as it appears. Deleted from this page, the
 * room may be heard gone before the delete’s answer: the line waits for it, and says so only if it was refused.
 * @param {string} threadId @param {string} title
 */
function goneLine(threadId, title) {
  const line = h('p.err', { role: 'alert', hidden: true });
  onChangeWhileAlive(line, sayGone(threadId, title));
  return line;
}

/** Shows the line once the room is gone. Made apart from the line, so it holds it only weakly. @param {string} threadId @param {string} title */
function sayGone(threadId, title) {
  return (/** @type {HTMLElement} */ live, /** @type {any} */ _change, /** @type {() => void} */ off) => {
    if (!live.isConnected) return off();
    if (S().threads[threadId]) return;
    off();
    const say = () => {
      if (!live.isConnected) return;
      live.textContent = `“${title}” was deleted elsewhere, so nothing here can be saved. Go back to All rooms.`;
      live.hidden = false;
    };
    const own = deleteFromHere(threadId);
    if (own) own.catch(say);
    else say();
  };
}

/**
 * Sets the switch to what’s stored as the page hears it change: another page turned it, or this page’s own save
 * landed (#2805). Only a change of the stored value moves it, so another change to the room, heard while the person’s
 * click is on its way, doesn’t turn the switch back. Made apart from the switch, so it holds it only weakly.
 * @param {string} threadId @param {boolean} shown  what’s stored as the switch is drawn
 */
function followStandIn(threadId, shown) {
  let last = shown;
  return (/** @type {HTMLElement} */ live, /** @type {any} */ _change, /** @type {() => void} */ off) => {
    if (!live.isConnected) return off();
    const now = S().threads[threadId]?.standIn === true;
    if (now === last) return;
    last = now;
    live.setAttribute('aria-checked', String(now));
  };
}
