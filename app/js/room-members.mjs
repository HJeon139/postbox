// A room’s Members list in the main menu’s form for the room (#1735, app/js/rooms-tab.mjs): its agents and the people,
// as both are seats in it, with what each agent runs with, its state and its queue, kept current while the form is open.

import { factsText } from '/shared/agent-facts.mjs';
import { factsOf, mockMarker } from './agent-facts.mjs';
import { queuedFor } from './agent-queue.mjs';
import { childOf, keptPersonas } from './child-agents.mjs';
import { api, S, sessionsOf } from './client.mjs';
import { h } from './dom.mjs';
import { heard } from './go-when-there.mjs';
import { onChangeWhileAlive } from './held-weakly.mjs';
import { barAction, barSign, pickList } from './manage-list.mjs';
import { memberQueueButton } from './member-queue.mjs';
import { called, me, people } from './profile-tab.mjs';
import { stateWordOf } from './ring.mjs';
import { openMenu, toast } from './ui.mjs';

/** A room’s agents, without a fork that was retired. @param {string} id */
export const agentsIn = (id) => sessionsOf(id).filter((/** @type {any} */ se) => !se.retiredFork);

/**
 * What a Members list’s + offers, as a macOS list’s + opens what can be added: the agents that aren’t in the room, each
 * added in one pick, and making one. @param {HTMLElement} anchor @param {any} t @param {any[]} others
 * @param {() => void} paint @param {Record<string, Function>} sheets
 */
function offerAgents(anchor, t, others, paint, sheets) {
  const add = (/** @type {any} */ p) =>
    api(`/api/threads/${encodeURIComponent(t.id)}/agents`, { personaId: p.id })
      .then(async () => {
        toast({ title: `Added @${p.handle} to ${t.title}` });
        // Once the page has heard of it, so the list shows it.
        await heard(() => sessionsOf(t.id).some((/** @type {any} */ se) => se.personaId === p.id));
        paint();
      })
      .catch((e) => toast({ title: `Couldn’t add @${p.handle}`, text: e.message, level: 'blocking' }));
  const make = () => {
    sheets.close();
    sheets.openNewAgent({ threadId: t.id });
  };
  openMenu(
    anchor,
    [
      ...(others.length ? [{ heading: `Add to ${t.title}` }] : []),
      ...others.map((/** @type {any} */ p) => ({ label: `@${p.handle}`, icon: 'agent', desc: p.description || undefined, run: () => add(p) })),
      { label: 'New agent…', icon: 'plus', desc: 'Make one and add it here', run: make },
    ],
    { label: 'Add an agent' },
  );
}

/** A room’s members, agents and people in one list: + adds an agent that isn’t here, − removes the one picked. */
export function membersList(/** @type {any} */ t, /** @type {() => void} */ paint, /** @type {Record<string, any>} */ at, /** @type {any} */ sheets) {
  const here = agentsIn(t.id);
  const ids = new Set(sessionsOf(t.id).map((/** @type {any} */ se) => se.personaId));
  const others = keptPersonas()
    .filter((/** @type {any} */ p) => !ids.has(p.id))
    .sort((/** @type {any} */ a, /** @type {any} */ b) => a.handle.localeCompare(b.handle));
  const offer = (/** @type {Event} */ e) => offerAgents(/** @type {HTMLElement} */ (e.currentTarget), t, others, paint, sheets);
  const everyone = people();
  const whyNot = (/** @type {any} */ r) => {
    if (!r) return 'Pick a member first.';
    if (r.key.startsWith('pn_')) return 'A person of this Postbox is in every room. Only an agent is added to a room or removed from it.';
    if (childOf(S().sessions[r.key])) return '';
    return here.filter((/** @type {any} */ se) => !childOf(se)).length < 2 ? 'A room keeps at least one agent. Add another first, or delete the room.' : '';
  };
  return pickList({
    label: `Members of ${t.title}`,
    at,
    name: 'pickedMember',
    empty: 'No one is here.',
    rows: [
      ...here.map((/** @type {any} */ se) => ({
        key: se.id,
        name: `@${se.handle}`,
        marks: [mockMarker(se), h('span.small.dim', childOf(se) ? 'temporary agent' : 'agent')],
        facts: [S().personas[se.personaId]?.description, liveFacts(se.id)],
      })),
      ...everyone.map((/** @type {any} */ p) => ({
        key: p.id,
        name: called(p),
        marks: [h('span.small.dim', 'person')],
        facts: [p.id === me()?.id ? 'you' : null],
      })),
    ],
    controls: (r) => [
      h(
        'button.btn.sm.sign',
        { type: 'button', id: 'rm-add', 'aria-label': `Add an agent to ${t.title}`, title: 'Add an agent', 'aria-haspopup': 'menu', onclick: offer },
        '+',
      ),
      barSign(
        '−',
        r ? `Remove ${r.name} from ${t.title}…` : 'Remove a member',
        () => sheets.confirmDelete(S().sessions[r?.key ?? ''], { keepConversation: true, removed: () => heard(() => !S().sessions[r?.key ?? '']).then(paint) }),
        { off: whyNot(r) },
      ),
      ...agentActions(r && S().sessions[r.key], sheets),
    ],
  });
}

/**
 * What else acts on the member picked, when it is an agent: Edit, which shows its persona’s form, and its queued
 * messages, off while it has none. @param {any} se  the pick’s session, or none for a person @param {Record<string, Function>} sheets
 */
function agentActions(se, sheets) {
  if (!se) return [];
  return [
    barAction('Edit', se.handle, () => {
      sheets.editPersona(se.personaId);
      // On the form’s first field, as the Personas list’s own Edit leaves it: a repaint alone leaves focus on a Tools chip.
      document.getElementById('pe-d')?.focus();
    }),
    memberQueueButton(se),
  ];
}

/** What an agent runs with, its state now, and how many messages wait for it, in words. @param {string} sessionId */
function factsLine(sessionId) {
  const se = S().sessions[sessionId];
  if (!se) return '';
  const queued = queuedFor(sessionId);
  return `${factsText(factsOf(se))} · ${stateWordOf(se).toLowerCase()}${queued ? ` · ${queued} queued` : ''}`;
}

/** What changes an agent’s facts line: what the sidebar’s Agents section repaints on, and an inbox entry coming or going. */
const FACTS_CHANGE = ['session', 'thread', 'persona', 'load', 'remove', 'host', 'host.status', 'entry.add', 'entry.patch'];

/** A facts line’s listener, made here so it closes over nothing that holds the line (#866). @param {string} sessionId */
const followFacts = (sessionId) => (/** @type {HTMLElement} */ el, /** @type {any} */ change) => {
  if (!FACTS_CHANGE.includes(change.type)) return;
  const now = factsLine(sessionId);
  if (el.textContent !== now) el.textContent = now;
};

/**
 * An agent’s facts in its Members row, kept current while the form is open: the form stays up while a person adds
 * members or waits, and with the sidebar behind it, or hidden in a narrow window, the row is the one statement of an
 * agent’s state in view. It says each agent’s queue too, so none takes a pick to find.
 * @param {string} sessionId
 */
function liveFacts(sessionId) {
  const el = h('span', factsLine(sessionId));
  onChangeWhileAlive(el, followFacts(sessionId));
  return el;
}
