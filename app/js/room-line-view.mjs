// The room line beside a conversation’s title in the top bar (#1746; designs/508/1746-waiting-states.md, “One line for
// the room”): “Working: 2 agents”, “Waiting: dev’s background work”, “Stalled for 12 min: …” or “Quiet”. A still line,
// never an alarm: no live region, no count, no focus, and nothing for needs-you, which the top bar already says. It
// paints itself from the store and the thread’s header, and once a minute, since “Stalled” comes with time alone.

import { roomLine, wakeOf } from '/shared/room-line.mjs';
import { client, headerOf, S, sessionsOf } from './client.mjs';
import { h, timeOf } from './dom.mjs';
import { WeakElements } from './held-weakly.mjs';

/** @type {Map<string, any[]> | null} */
let childrenByParent = null;

function childrenOf(threadId) {
  if (!childrenByParent) {
    childrenByParent = new Map();
    for (const t of Object.values(S().threads)) {
      if (!t.parentId) continue;
      let list = childrenByParent.get(t.parentId);
      if (!list) childrenByParent.set(t.parentId, (list = []));
      list.push(t);
    }
  }
  return childrenByParent.get(threadId) ?? [];
}

/**
 * The room’s line, from the page’s state, for the top bar and the rail row alike.
 * @param {string} threadId @param {number} [now] @returns {import('/shared/room-line.mjs').RoomLine}
 */
export function roomLineOf(threadId, now = Date.now()) {
  // Its side and topic threads’ open blocks and replies count as the room’s, as the server’s stall wake reads them.
  const children = childrenOf(threadId);
  const headers = [threadId, ...children.map((x) => x.id)].map(headerOf);
  return roomLine(
    {
      sessions: sessionsOf(threadId).filter((se) => !se.retiredFork),
      schedules: S().schedules,
      clocks: S().clocks,
      progress: headers.flatMap((hd) => hd.progress ?? []),
      lastAt: Math.max(0, ...headers.map((hd) => hd.lastAt ?? 0)) || null,
      now,
    },
    timeOf,
  );
}

const lines = new WeakElements();

/** The line for a conversation, empty while something needs the person. @param {string} threadId */
export function roomLineEl(threadId) {
  const el = h('span.room-line', { dataset: { roomLine: threadId } });
  paint(el);
  lines.add(el);
  return el;
}

/** @param {HTMLElement} el */
function paint(el) {
  const line = roomLineOf(el.dataset.roomLine ?? '');
  const text = line.kind === 'needs' ? '' : line.text;
  el.dataset.kind = line.kind;
  el.title = text;
  if (el.textContent !== text) el.textContent = text;
}

const repaint = () => {
  for (const el of lines) if (el.isConnected) paint(el);
};
// What can change a line: an agent’s session, a wake, a run clock, the thread’s header, a load.
client.on((ch) => {
  if (ch.type === 'load' || ch.type === 'remove' || ch.type === 'thread') childrenByParent = null;
  if (['session', 'schedule', 'header', 'load', 'remove', 'thread'].includes(ch.type) || ch.type.startsWith('clock')) repaint();
});
setInterval(repaint, 60_000);

/**
 * What an idle agent waits on that its ring can’t say, for its sidebar row: “wakes itself at 3:10 PM”, “run clock
 * paused” (designs/508/1746-waiting-states.md, “The waits”). Empty when it waits on neither. @param {any} se
 */
export function waitWords(se) {
  const wake = wakeOf(S().schedules, se.id);
  const paused = S().clocks?.[se.id]?.state === 'paused';
  return [wake ? `wakes itself at ${timeOf(wake.at)}` : '', paused ? 'run clock paused' : ''].filter(Boolean).join(' · ');
}

/**
 * A rail row’s state word: its lead agent’s, except that an idle room whose work waits or stalls says so, so a waiting
 * room doesn’t read “idle” like a finished one (designs/508/1746-waiting-states.md, “One line for the room”).
 * @param {any} t the conversation @param {string} word its lead agent’s state word
 */
export function railWord(t, word) {
  if (word.toLowerCase() !== 'idle') return word.toLowerCase();
  const line = roomLineOf(t.id);
  return line.kind === 'waiting' || line.kind === 'stalled' ? line.kind : 'idle';
}
