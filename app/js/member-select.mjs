// Acting on several of a room’s members at once, in its Members list (room-members.mjs; #2687): Select turns on a
// box on each agent’s row, and the list’s bar becomes the count, Stop, Remove, More and Done. More has Nest under… and
// Make room agent (agent-moves.mjs). The sidebar’s Agents section shows the agents; selecting them is here alone.

import { moreItems, removeEach } from './agent-moves.mjs';
import { childOf } from './child-agents.mjs';
import { hrefOf, S, stopSession } from './client.mjs';
import { h, plural } from './dom.mjs';
import { heard } from './go-when-there.mjs';
import { barAction } from './manage-list.mjs';
import { navigate, openMenu, say, toast } from './ui.mjs';

/**
 * The bar’s Select, which starts selecting, and Done, which ends it and unchecks every row. Both are one control in
 * one place, so focus stays on it through the repaint. @param {Record<string, any>} at @param {() => void} paint
 */
export function selectToggle(at, paint) {
  const run = () => {
    at.selecting = at.selecting ? null : { keys: new Set(), last: null };
    paint();
  };
  return at.selecting ? barAction('Done', 'selecting members', run, { id: 'rm-select' }) : barAction('Select', 'members', run, { id: 'rm-select' });
}

/** Stops each agent’s turn. One that asks what to do with its background jobs asks in its room, so the menu goes there. */
async function stopEach(/** @type {any[]} */ agents, /** @type {Record<string, Function>} */ sheets) {
  const asked = await Promise.all(
    agents.map((se) =>
      stopSession(se).then(
        (/** @type {any} */ r) => Boolean(r?.ask),
        (/** @type {any} */ e) => void toast({ title: `Couldn’t stop ${se.handle}`, text: e.message, level: 'blocking' }),
      ),
    ),
  );
  if (asked.some((a) => a !== undefined)) say(`Stopping ${agents.length === 1 ? agents[0].handle : plural(agents.length, 'agent')}.`);
  if (!asked.includes(true)) return;
  sheets.close();
  navigate(hrefOf(agents[0].threadId));
}

/** Why Remove is off: nothing checked, or the room would be left with no agent of its own. @param {any[]} agents @param {any[]} here */
function cantRemove(agents, here) {
  if (!agents.length) return 'Select an agent first.';
  const kept = here.filter((se) => !childOf(se) && !agents.some((a) => a.id === se.id));
  return kept.length || agents.every((se) => childOf(se)) ? '' : 'A room keeps at least one agent. Leave one unselected, or delete the room.';
}

/**
 * The Members list’s bar while it selects: how many are checked, then what acts on them, each off and saying why
 * while none is. @param {any} t  the room @param {any[]} here  its agents @param {{ key: string }[]} checked
 * @param {{ at: Record<string, any>, paint: () => void, sheets: Record<string, Function> }} form
 */
export function selectedBar(t, here, checked, { at, paint, sheets }) {
  const agents = checked.map((r) => S().sessions[r.key]).filter(Boolean);
  const them = `the ${plural(agents.length, 'agent')} selected`;
  const none = agents.length ? '' : 'Select an agent first.';
  const more = barAction('More', `for ${them}`, () => openMenu(more, moreItems(t.id, agents, paint), { label: `More for ${them}` }), {
    off: none,
    id: 'rm-sel-more',
  });
  more.setAttribute('aria-haspopup', 'menu');
  // One that’s gone leaves the list once the page has heard, and its check with it.
  const gone = (/** @type {any} */ se) => heard(() => !S().sessions[se.id]).then(paint);
  return [
    h('span.small.dim.pick-count', `${agents.length} selected`),
    barAction('Stop', them, () => void stopEach(agents, sheets), { off: none, id: 'rm-sel-stop' }),
    barAction('Remove', `${them} from ${t.title}…`, () => removeEach(agents, gone), { off: cantRemove(agents, here), id: 'rm-sel-remove' }),
    more,
    selectToggle(at, paint),
  ];
}
