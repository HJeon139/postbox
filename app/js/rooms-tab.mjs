// The main menu’s Rooms (#1735): every conversation and room, each with who is in it and its actions, and a form for
// one at a time: its title and its members, agents and people in one list, as both are seats in it.

import { api, S } from './client.mjs';
import { h } from './dom.mjs';
import { heard } from './go-when-there.mjs';
import { checkField } from './hosts-parts.mjs';
import { barAction, barSign, formHead, listHead, pickList, sectionHead } from './manage-list.mjs';
import { agentsIn, membersList } from './room-members.mjs';
import { sending, sentValues } from './sent-values.mjs';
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
  const title = h('input.input', {
    id: 'rm-title',
    value: sentValues(t.id) ?? t.title,
    onkeydown: (/** @type {KeyboardEvent} */ e) => e.key === 'Enter' && void save(),
  });
  const save = () =>
    sending(t.id, title.value, api(`/api/threads/${t.id}`, { title: title.value }, 'PATCH'))
      .then(async () => {
        toast({ title: `Saved ${title.value}` });
        // Opened on this room from the room itself (its Manage button, /rename), Save goes back there; from the list, to the list.
        if (at.direct) return sheets.close();
        // Once the page has heard of the new title, so the list shows it.
        await heard(() => S().threads[t.id]?.title === title.value.trim());
        back();
      })
      .catch((e) => toast({ title: 'Couldn’t save the room', text: e.message, level: 'blocking' }));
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
    h('div.field', h('label.label', { for: 'rm-title' }, 'Title'), title),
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
 * The room’s stand-in (designs/architecture/stand-in.md, “On or off, per room”), saved as it’s turned: off unless the
 * person turns it on. @param {any} t
 */
function standInField(t) {
  return checkField({
    id: 'rm-stand-in',
    label: 'Stand in for me after an hour away',
    help: 'When a card, a review or a question has waited on you for an hour and you haven’t said to hold it, a model answers in your place from your own past decisions. Its answers are marked as the stand-in’s, with its reasons. It never confirms, grants, merges or spends.',
    on: t.standIn === true,
    onToggle: (on) =>
      void api(`/api/threads/${t.id}`, { standIn: on }, 'PATCH').catch((e) =>
        toast({ title: 'Couldn’t change the stand-in', text: e.message, level: 'blocking' }),
      ),
  });
}
