// The sidebar’s list of agents (#105, #120, #121, #1614): each agent’s row, with its host’s status (remote.mjs), its
// temporary agents (child-agents.mjs) and its subagents (agent-tree.mjs). A click on a name opens the persona sheet,
// the one place settings change. Commands to an agent go through the composer, such as `@handle /stop`; a temporary
// agent’s row has a Stop of its own (child-agents.mjs).

import { BACKEND_NAMES, chipEffort, chipModel, modelName } from '/shared/agent-facts.mjs';
import { agentState } from '/shared/agent-state.mjs';
import { formatContextWindow } from '/shared/codex-context.mjs';
import { factsOf } from './agent-facts.mjs';
import { everyMinute, hostBadge } from './agent-host.mjs';
import { goFromRing, ringGoes } from './agent-latest.mjs';
import { agentQueueButton, queuedFor } from './agent-queue.mjs';
import { paintTree, subagentToggle } from './agent-tree.mjs';
import { agentsHeaderButtons } from './agents-header.mjs';
import { childOf, childStop, nested, paintChild, stayWords } from './child-agents.mjs';
import { client, headerOf, S, sessionsOf } from './client.mjs';
import { fill, h, icon, syncList, timeOf } from './dom.mjs';
import { paintMark } from './harness-mark.mjs';
import { agentsInThread } from './in-thread.mjs';
import { needsAnother, needsMe } from './needs-mine.mjs';
import { openAsksEl } from './open-asks.mjs';
import { UPDATE_WAIT } from './queue-row-text.mjs';
import { hostLine, hostOf, turnLine } from './remote.mjs';
import { ringFor } from './ring.mjs';
import { waitWords } from './room-line-view.mjs';
import { openSettings } from './sheets.mjs';

export { subagentNow } from './agent-tree.mjs';

// ── The section ─────────────────────────────────────────────────────────────────────────

/**
 * The Agents section for a conversation, in the sidebar: the conversation’s pool, one row per agent, since each has
 * one session there (#228). It keeps itself up to date as agents join, leave, change state or change what they run with.
 * @param {string} threadId
 */
export function agentsSection(threadId) {
  const headId = `agents-head-${threadId}`;
  const list = h('ul.agent-rows', { 'aria-labelledby': headId });
  const head = agentsHeaderButtons(threadId, { openSettings });
  const el = h('section.agents-sec', h('div.rail-sec', h('h2.label', { id: headId }, 'Agents'), head), list);
  const paint = () => {
    const ses = sessionsOf(threadId).filter((x) => !x.retiredFork);
    el.hidden = !ses.length;
    syncList(
      list,
      nested(ses),
      ({ se }) => se.id,
      ({ se, depth }) => agentRow(se, depth),
      (n, { se, depth }) => paintRow(n, se, depth),
    );
  };
  paint();
  const off = client.on((ch) => {
    if (ch.type === 'session' && ch.data.threadId !== threadId && S().threads[ch.data.threadId]?.parentId !== threadId) return;
    if (ch.type === 'store' || (client.store?.finishing && (ch.type === 'entry.add' || ch.type === 'entry.patch'))) return paint();
    if (['session', 'thread', 'persona', 'load', 'remove', 'host', 'host.status', 'schedule'].includes(ch.type) || ch.type.startsWith('clock.')) paint();
  });
  const stop = everyMinute(el, paint, off);
  return { el, destroy: stop };
}

/** An agent’s state in words, after its name: what it’s doing, or what it waits on. */
export function stateWords(st) {
  if (st.state === 'running') return st.detail || 'running';
  if (st.state === 'stopping') return 'stopping';
  if (st.state === 'job') return `waiting on a job: ${st.detail}`;
  if (st.state === 'quota') return st.until ? `out of quota until ${timeOf(st.until)}` : 'out of quota';
  // Its provider failed it for a while (#1713): Postbox tries it again on its own then, so nothing waits on the person.
  if (st.state === 'retrying') return `retrying at ${timeOf(st.until)}`;
  return { you: 'needs you', failed: 'failed' }[st.state] ?? 'idle';
}

/**
 * Who is in a topic thread now, in one line for its panel (#228, #2584): in-thread.mjs says who. Each answers from its
 * one session in the conversation, so the thread has no list of agents of its own.
 * @param {string} threadId
 */
export function inThreadLine(threadId) {
  const el = h('p.small.dim');
  const paint = () => {
    const names = agentsInThread(S(), headerOf(threadId).speakers, threadId).map((se) => se.handle);
    const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
    const text = list ? `${list} ${names.length > 1 ? 'are' : 'is'} in this thread.` : 'No agent is in this thread yet. @-mention one to bring it in.';
    if (el.textContent !== text) el.textContent = text;
  };
  paint();
  const off = client.on((ch) => {
    if (['header', 'thread', 'load', 'session', 'persona', 'remove'].includes(ch.type)) paint();
  });
  return { el, destroy: off };
}

/**
 * One agent’s row: its ring, a button to what it needs while it needs you (#320, needs-nav.mjs) and to its latest message
 * otherwise (#2640, agent-latest.mjs), then a button with its name that opens its persona sheet, always, and its open
 * asks under it.
 */
function agentRow(se, depth) {
  const button = h('button.agent-btn', {
    type: 'button',
    id: `agent-row-${se.id}`,
    'aria-haspopup': 'dialog',
    onclick: () => openSettings('personas', se.personaId),
  });
  // Its ring is made once and kept, so its animation keeps running; the words beside it repaint.
  const ring = ringFor(se, 'mark');
  ring.setAttribute('period', '');
  ring.dataset.session = se.id;
  button.append(h('span.name'));
  const n = h(
    'li.agent-row',
    h(
      'div.agent-line',
      h('button.ring-slot', { type: 'button', onclick: () => goFromRing(S().sessions[se.id] ?? se) }, ring, h('span.sr-only.ring-goes')),
      button,
      subagentToggle(se.id, () => paintRow(n, S().sessions[se.id] ?? se, depth)),
      childStop(se.id),
      agentQueueButton(se),
    ),
    h('div.agent-asks', openAsksEl(se)),
    h('ul.agent-subs', { id: `agent-subs-${se.id}`, 'aria-label': `Where ${se.handle} is at work, and its subagents` }),
  );
  paintRow(n, se, depth, true);
  return n;
}

/** States with no turn under way, whose queued message waits only while Postbox finishes an update (#2917). */
const NO_TURN = new Set(['idle', 'job', 'failed']);

// A waiting message changes what an idle, job or failed row says, while a child that stays idle keeps End in place of Stop.
function rowState(se) {
  const current = agentState(se);
  const words = stateWords(current);
  const updating = NO_TURN.has(current.state) && client.store?.finishing && queuedFor(se.id) > 0;
  // What it needs of another person isn’t “you” to the one looking (#1742); every other state reads as it is.
  const state = current.state === 'you' && needsAnother(se) ? 'waits on another person' : words;
  return { words, state: updating ? UPDATE_WAIT : state, updating, job: current.state === 'job' ? words : null };
}

/** A clock at the end of its first line, while an agent waits for its own job. Its state’s words say so to a screen reader. */
function jobClock(/** @type {string} */ words) {
  const clock = icon('clock', 'i-sm.job-clock');
  clock.title = words;
  return clock;
}

function paintRow(n, se, depth, fresh = false) {
  const f = factsOf(se);
  const rest = f.mock ? [] : [chipEffort(f), formatContextWindow(f.contextWindow)].filter(Boolean);
  const runs = f.mock ? '' : [chipModel(f), ...rest].filter(Boolean).join(' · ');
  const joined = joinedWhy(se);
  // Where it runs, for an agent on a host, and how its turn there stands when that needs saying.
  const host = hostOf(se);
  const where = [hostLine(se), host?.short, host?.machine];
  const there = turnLine(se);
  const { words, state, updating, job } = rowState(se);
  paintChild(n, se, depth, Boolean(stayWords(se, words)));
  const backend = S().personas[se.personaId]?.backend;
  const harness = f.mock ? '' : BACKEND_NAMES[backend];
  const model = f.mock ? 'mock' : modelName(backend, f.modelDiffers || f.nextModel ? f.setModel : f.model);
  const differs = !f.mock && Boolean(f.modelDiffers || f.nextModel || f.effortDiffers || f.nextEffort);
  const needs = needLine(se);
  // A temporary agent whose first turn waits for a place on its computer says so first (server/child-queue.mjs).
  const waits = [childOf(se)?.queued ? 'Waits for a place' : '', stayWords(se, words), waitWords(se)].filter(Boolean).join(' · ');
  // The ring shows the state; when a quota comes back is a time no ring can.
  const back = state.startsWith('out of quota until ') ? `Out${state.slice(3)}` : null;
  const sig = JSON.stringify([se.handle, f.mock, state, runs, joined, where, there, backend, needs, waits, job, Boolean(childOf(se))]); // a temporary agent made a room agent repaints
  paintTree(n, se, fresh);
  const slot = /** @type {HTMLElement} */ (n.querySelector('.ring-slot'));
  paintMark(slot, backend);
  // Its name is the ring’s own label, then where it goes, so the name holds what the button shows (#2640).
  const goes = /** @type {HTMLElement} */ (slot.querySelector('.ring-goes'));
  if (goes.textContent !== ringGoes(se)) goes.textContent = ringGoes(se);
  if (!fresh && n.dataset.sig === sig) return;
  n.dataset.sig = sig;
  fill(
    n.querySelector('.agent-btn .name'),
    // One line: its name and the model it’s set to (the owner, 15 December 2026, #1614), or “mock” for a scripted one. Its state is its ring, and in
    // words for a screen reader and on hover, with its harness and effort. A second line is only for what there is to
    // read, such as that its last turn ran on others than it’s set to (#60).
    h(
      'span',
      { title: [childOf(se) ? se.handle : null, state, harness, runs].filter(Boolean).join(' · ') },
      h('b', se.handle),
      h('span.agent-model', childOf(se) ? model.replaceAll(' ', '\u00a0') : ` · ${model}`),
    ),
    updating ? h('span.agent-state.sub.wait-line', state) : h('span.agent-state.sr-only', ` · ${state}`),
    harness ? h('span.sr-only', ` · ${[harness, ...(differs ? [] : rest)].join(' · ')}`) : null,
    differs ? h('span.sub', runs) : null,
    back ? h('span.sub', { 'aria-hidden': 'true' }, back) : null,
    needs ? h('span.sub.need-line', needs) : null,
    waits ? h('span.sub.wait-line', waits) : null,
    hostBadge(se),
    there ? h('span.sub.host-turn', there) : null,
    joined ? h('span.sub', joined) : null,
    job ? jobClock(job) : null,
  );
}

/**
 * What an agent asks of the person, under its name, when a card stopped it: “Asks to run npm test”. Its open blocks have
 * a line of their own (open-asks.mjs). @param {any} se
 */
function needLine(se) {
  if (!needsMe(se) || se.needs?.kind !== 'permission') return null;
  const text = String(se.needs.text ?? '').replace(`@${se.handle} `, '');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Why an agent the person never added is in the conversation: another agent woke it, or they @-mentioned it, in a side
 * thread, and it joined to answer (#110). null for one the person added.
 */
export function joinedWhy(se) {
  if (!se.joinedBy) return null;
  return se.joinedBy === 'you' ? 'Joined when you @-mentioned it in a side thread' : `Joined when ${se.joinedBy} woke it`;
}
