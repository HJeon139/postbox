// An agent asks for a tool the person turned off for it (#104). The backend removes a turned-off tool from the agent’s
// list, so without this the agent can’t tell it apart from a computer that lacks it: a critic without shell told the
// person it had “no shell, gh or GitHub access”. The guide names what’s off (offText in server/adapters/guide.mjs) and
// points at ask_for_tool, which shows a card the person answers. Turning the tool on changes the persona, in every
// conversation, from its next turn (Personas.forSession reads Tools from the persona, not the session’s snapshot).

import { cutText } from '../shared/text-parts.mjs';
import { REAL_BACKEND_TOOLS } from './adapters/setup.mjs';
import { askAgain } from './ask-again.mjs';
import { releaseNeed } from './card-needs.mjs';
import { isChild, noCard } from './child-asks.mjs';
import { answeredAlready, httpError } from './helpers.mjs';
import { KNOWN_TOOLS } from './seed.mjs';

/** Every tool id the persona editor offers, with its label there. */
const LABELS = new Map([...KNOWN_TOOLS, ...REAL_BACKEND_TOOLS].map(([id, label]) => [id, label]));

/**
 * ask_for_tool { tool, why }: a card in the conversation that can turn the tool on.
 * @param {any} rt  the Runtime @param {string} sessionId @param {{ tool?: unknown, why?: unknown }} args
 * @param {() => void} endSegment  ends the reply so far, so the card shows below it
 * @param {string} [threadId]  where the turn speaks: the session’s thread, or a side thread it answers in (#110)
 */
export function askForTool(rt, sessionId, { tool, why } = {}, endSegment = () => {}, threadId = rt.session(sessionId).threadId) {
  const se = rt.session(sessionId);
  const persona = rt.persona(se.personaId);
  const id = cutText(String(tool ?? '').trim(), 40);
  if (!LABELS.has(id)) return { ok: false, message: `There’s no tool “${id}” to turn on. The ids are ${[...LABELS.keys()].join(', ')}.` };
  if ((persona?.tools ?? []).includes(id))
    return { ok: false, message: `${id} is already on for you. Its tools are in your list from your next turn after it was turned on.` };
  if (isChild(rt, sessionId)) return noCard(`${id} is off for the agent that started you, so it’s off for you.`);
  const open = rt.store.pending.items(threadId).find((x) => x.kind === 'toolask' && x.sessionId === sessionId && x.tool === id && x.status === 'open');
  if (open) {
    askAgain(rt, se, open, threadId);
    return { ok: true, message: `You already asked for ${id}, and the card is waiting for the person. End your turn.` };
  }
  endSegment();
  const it = rt.threads.addItem(threadId, {
    kind: 'toolask',
    sessionId,
    handle: se.handle,
    personaId: se.personaId,
    turnId: rt.turns.get(sessionId)?.id ?? null,
    tool: id,
    label: LABELS.get(id),
    why: cutText(String(why ?? ''), 600),
    status: 'open',
  });
  // It is the agent’s need from now, while the turn runs on, as an asking block just shown is (#1868, card-needs.mjs offerShown).
  rt.bus.emit('block.asking', { se, item: it, threadId });
  return {
    ok: true,
    message: `The person sees a card that can turn on ${id} for you. End your turn: their answer arrives as a message, and if they turn it on, its tools are yours from your next turn.`,
  };
}

/**
 * The person’s answer: on (tick the tool for the persona) or off (leave it). Either way the agent hears it and goes on.
 * On goes through the persona, as the agent panel’s switch does, so settleToolAsks answers this card with any other.
 * @param {any} rt @param {string} threadId @param {string} itemId @param {string} action
 */
export function resolveToolAsk(rt, threadId, itemId, action) {
  const it = rt.store.item(threadId, itemId);
  if (it?.kind !== 'toolask') throw httpError(409, 'That was already answered.');
  // Answered already, as the person saw it: a repeat (a double click, a second tab), which the page shows no error for (#2003).
  if (it.status !== 'open') throw answeredAlready('That was already answered.');
  // A second answer sent before the first’s write is published (a double click, a second tab) finds it held (#2003).
  if (rt.store.pending.item(threadId, itemId)?.status !== 'open') throw answeredAlready('That was already answered.');
  if (action !== 'on' && action !== 'off') throw httpError(400, 'A request for a tool takes “on” or “off”.');
  const persona = rt.persona(it.personaId);
  if (action === 'off') return answered(rt, threadId, it, 'off');
  if (!persona) throw httpError(404, 'That agent doesn’t exist any more.');
  rt.updatePersona(persona.id, { tools: [...new Set([...(persona.tools ?? []), it.tool])] });
  return { ok: true };
}

/**
 * The persona’s Tools changed (Runtime.updatePersona: the agent panel, the persona sheet or a card’s button): every
 * open card that asked for a tool it now has is answered on, in every conversation, so none waits for a setting
 * that’s already on (#237).
 * @param {any} rt @param {{ id: string, tools?: string[] }} persona
 */
export function settleToolAsks(rt, persona) {
  const has = new Set(persona.tools ?? []);
  for (const threadId of Object.keys(rt.s.items))
    for (const it of rt.store.pending.items(threadId))
      if (it.kind === 'toolask' && it.personaId === persona.id && it.status === 'open' && has.has(it.tool)) answered(rt, threadId, it, 'on');
}

/** A card answered on or off: it says so, the agent no longer needs you for it, and it hears the answer. */
function answered(rt, threadId, it, action) {
  rt.threads.patchItem(threadId, it.id, { status: action, answeredAt: Date.now() });
  rt.threads.addItem(threadId, {
    kind: 'voice',
    text: action === 'on' ? `Turned on “${it.label}” for @${it.handle}` : `Kept “${it.label}” off for @${it.handle}`,
  });
  const se = rt.s.sessions[it.sessionId];
  if (!se) return { ok: true };
  releaseNeed(rt, se, it.id);
  // The person’s answer is an entry pointing at the card (designs/rooms-at-scale.md, “What an entry is”), with the words
  // its turn is given until Turns builds input from entries.
  const text =
    action === 'on'
      ? `The person turned on ${it.tool} (${it.label}) for you. Its tools are in your list from this turn: carry on with what needed it.`
      : `The person kept ${it.tool} off for you. Carry on without it, and say plainly what you can’t do.`;
  if (!se.retiredFork)
    rt.delivery.send({ sessionId: se.id, threadId: se.threadId, source: 'answer', itemId: it.id, from: 'you', message: { kind: 'notice', text } });
  return { ok: true };
}
