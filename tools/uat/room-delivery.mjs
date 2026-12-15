// What the delivery checks and triggers read (#508, designs/508/testing-strategy.md, “Triggers, checks and seeds to
// add”): what was addressed to each agent, what reached it, and its turns. Every one reads only what `main` already
// records, so it can catch a defect there before the step that fixes it:
//   addressed   items that @-mention an agent, allowed wake cards, and the wakes held on a card (#439)
//   inputs      each agent’s prompts and tool results, from its Claude Code transcript (facts.transcripts)
//   turns       each agent turn’s raw stream (facts.streams), and whether it produced any output
// An item “reached” an agent when an input of its holds the item’s id, or the start of its text, letters and digits
// only: a catch-up line or a held note reformats the text around it, never the words.

import { placeOf } from './room-events.mjs';
import { addressees } from './room-items.mjs';

/** Letters and digits only, lowercase: the form texts are matched in. */
export const plain = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
/** How much of a text’s start identifies it, and the least that’s worth matching. */
const HEAD = 60;
const MIN_HEAD = 16;
/** The start of a text that identifies it, or null for one too short to tell from others. */
export const headOf = (text) => {
  const p = plain(text);
  return p.length >= MIN_HEAD ? p.slice(0, HEAD) : null;
};

/**
 * What says a delivery is a repeat (decision 8.2), and what gives a topic thread’s starting message on purpose
 * (server/runtime.mjs’s topicRootLine, envelope item 2). A pointer to a message the last summary gave (#484) is gone
 * since #1440, so its words aren’t a label: a rechecked run from before then doesn’t count one as a resend.
 */
export const RESEND_LABEL = /\b(resent|resend|sent (?:it |this )?again|a repeat of|check what ran|this thread started from)\b/i;

/** Whether a prompt labels the message it repeats: the label comes in the 400 characters before the message. */
export function labeled(prompt, text) {
  const at = prompt.indexOf(String(text).trim().slice(0, 30));
  return at >= 0 && RESEND_LABEL.test(prompt.slice(Math.max(0, at - 400), at));
}

const itemsOf = (f) => (f.threads ?? []).flatMap((t) => (f.state?.items?.[t] ?? []).map((it) => ({ ...it, threadId: t })));
const handlesIn = (f, threadId) =>
  (f.state?.threads?.[threadId]?.members ?? []).map((id) => f.state.sessions?.[id]?.handle).filter((h) => typeof h === 'string');

/**
 * When the event after `ref` added an item: the closest record of when a patch, which carries no time, happened. After,
 * by its place across the recording’s epochs (placeOf).
 */
export function timeAfter(events, ref) {
  const from = placeOf(ref);
  for (const e of events ?? []) if (placeOf(e) > from && e.type === 'item.add' && Number.isFinite(e.data?.item?.at)) return e.data.item.at;
  return null;
}

/** A wake held on a card, as cardHistory keys it: from whom, to whom, and the start of its text. */
export const heldKey = (w) => `${w.fromSessionId ?? w.from}:${w.to}:${headOf(w.text) ?? w.text}`;

/** How close to a card’s retiring the wakes it sent on are raised again, or held on another card. */
const MOVE_MS = 1000;
/** A card’s own wake, in the shape of a held one, for heldKey. */
const ownOf = (card) => ({ fromSessionId: card.fromSessionId, from: card.from, to: card.to, text: card.text ?? card.reason, itemId: card.itemId, at: card.at });

/**
 * Each card’s history from the events: the card as added, the statuses it went through, when it was settled (null
 * while open), and every wake held on it, with whether a later patch took it off while the card was still open, and
 * that patch’s place across the run’s epochs (removedAt, placeOf), for what happened around it.
 * In runs from before #1623, retiring a card sent its own wake and those held on it on, and one that still needed a
 * card raised the next card, or was held on it: movedTo names the card that took a wake over, and movedFrom the card it
 * came from, its own wake’s (own) as a held one’s. Postbox now closes a card only when its asker is stopped or removed, and moves no wake, so a run of today moves none.
 * @param {any[]} events
 */
export function cardHistory(events) {
  /** @typedef {{ w: any, removedOpen: boolean, removedAt: number|null, movedTo: string|null, movedFrom: string|null }} Wake */
  /** @type {Map<string, { card: any, statuses: string[], settled: number|null, own: Wake, held: Map<string, Wake> }>} */
  const cards = new Map();
  /** The wakes of retired cards not yet taken over, by heldKey: each with its card and when it was retired. */
  /** @type {Map<string, { h: Wake, cardId: string, at: number }>} */
  const pending = new Map();
  /** A wake raised again, or held, at `at`: the retired card’s that it is, if one was sent on just then. */
  const takeOver = (k, at, cardId, h) => {
    const p = pending.get(k);
    if (!p || p.cardId === cardId || !Number.isFinite(at) || Math.abs(at - p.at) > MOVE_MS) return;
    pending.delete(k);
    p.h.movedTo = cardId;
    h.movedFrom = p.cardId;
  };
  for (const e of events ?? []) {
    if (e.type === 'item.add' && e.data?.item?.kind === 'hop') {
      const card = e.data.item;
      const own = { w: ownOf(card), removedOpen: false, removedAt: null, movedTo: null, movedFrom: null };
      cards.set(card.id, { card, statuses: [card.status], settled: null, own, held: new Map() });
      takeOver(heldKey(own.w), card.at, card.id, own);
    }
    const c = e.type === 'item.patch' ? cards.get(e.data?.id) : null;
    if (!c) continue;
    const p = e.data.patch ?? {};
    if (typeof p.status === 'string') c.statuses.push(p.status);
    // A patch carries no time: a retired card’s says when; otherwise the next item added is the closest record.
    if (typeof p.status === 'string' && p.status !== 'open' && c.settled === null)
      c.settled = Number.isFinite(p.retiredAt) ? p.retiredAt : timeAfter(events, e);
    if (p.status === 'retired' && Number.isFinite(p.retiredAt))
      for (const h of [c.own, ...c.held.values()]) pending.set(heldKey(h.w), { h, cardId: c.card.id, at: p.retiredAt });
    if (!Array.isArray(p.held)) continue;
    const now = new Set(p.held.map(heldKey));
    for (const w of p.held)
      if (!c.held.has(heldKey(w))) {
        const h = { w, removedOpen: false, removedAt: null, movedTo: null, movedFrom: null };
        c.held.set(heldKey(w), h);
        takeOver(heldKey(w), w.at, c.card.id, h);
      }
    const open = c.statuses.at(-1) === 'open';
    for (const [k, h] of c.held)
      if (!now.has(k) && open && !h.removedOpen) {
        h.removedOpen = true;
        h.removedAt = placeOf(e);
      }
  }
  return cards;
}

/**
 * Every delivery the room owes an agent: a message that @-mentions it (not its own), and each wake a card settled
 * by Allow or by retiring, its own and those held on it. `from` is when it could first reach the agent, and `due`
 * when it had to: its agent’s turns count from then. A message held on a card is due once the card settles, and not
 * while it’s open (heldUntil).
 * @param {any} f
 * @returns {{ to: string, itemId: string|null, text: string, from: number, due: number, how: 'mention'|'wake'|'held', cardId: string|null }[]}
 */
export function addressed(f) {
  const out = [];
  const items = itemsOf(f);
  for (const it of items) {
    if ((it.kind !== 'user' && it.kind !== 'agent') || typeof it.text !== 'string' || !Number.isFinite(it.at)) continue;
    for (const to of addressees(it, handlesIn(f, it.threadId)))
      if (to !== it.handle) out.push({ to, itemId: it.id, text: it.text, from: it.at, how: 'mention', cardId: null });
  }
  for (const card of items.filter((it) => it.kind === 'hop' && (it.status === 'allowed' || it.status === 'retired'))) {
    const settled = card.retiredAt ?? settledAt(f, card.id) ?? card.at;
    const own = { to: card.to, itemId: card.itemId ?? null, text: card.text ?? card.reason ?? '', from: settled, how: 'wake', cardId: card.id };
    const held = (card.held ?? []).map((w) => ({ to: w.to, itemId: w.itemId ?? null, text: w.text ?? '', from: settled, how: 'held', cardId: card.id }));
    if (card.status === 'allowed' || !card.join) out.push(own, ...held);
  }
  // A wake for a mention is the mention’s delivery: one record each. It may reach the agent from the earlier of the
  // two (a catch-up can give it while its card waits), and its turns count from the later (when its card let it go).
  /** @type {Map<string, (typeof out)[number] & { due: number }>} */
  const one = new Map();
  for (const a of out) {
    // Keyed by the item it delivers: two messages to one agent that begin alike stay two. Only a card with no item of
    // its own is matched by its text.
    const k = a.itemId ? `${a.to}:item:${a.itemId}` : `${a.to}:text:${headOf(a.text) ?? a.cardId}`;
    const had = one.get(k);
    if (!had) one.set(k, { ...a, due: a.from });
    else one.set(k, { ...had, itemId: had.itemId ?? a.itemId, from: Math.min(had.from, a.from), due: Math.max(had.due, a.from) });
  }
  // A message whose wake waits on a card isn’t due until the card settles, and isn’t due at all while it’s still open:
  // its agent’s turns meanwhile came while Postbox held it.
  const held = heldUntil(f, items);
  const due = [];
  for (const a of one.values()) {
    const until = a.itemId ? held.get(`${a.to}:${a.itemId}`) : undefined;
    if (until === null) continue;
    due.push(until === undefined ? a : { ...a, due: Math.max(a.due, until) });
  }
  return due;
}

/**
 * When each message whose wake waited on a card stopped waiting, by its agent and item: when the last card it waited
 * on settled, or null while one is still open. Read from the history, where a card’s held list shows every wake that
 * waited on it, and from the state, for a run whose history is cut. A wake taken off a card while it still waited
 * stopped waiting on it then, at a time the history doesn’t give: that card doesn’t count.
 * @param {any} f  @param {any[]} items
 * @returns {Map<string, number|null>}
 */
function heldUntil(f, items) {
  /** @type {Map<string, number|null>} */
  const until = new Map();
  /** @param {any} w  @param {number|null} settled */
  const note = (w, settled) => {
    if (typeof w?.itemId !== 'string' || typeof w.to !== 'string') return;
    const k = `${w.to}:${w.itemId}`;
    const had = until.get(k);
    until.set(k, had === null || settled === null ? null : Math.max(had ?? settled, settled));
  };
  for (const c of cardHistory(f.events).values()) {
    const open = c.statuses.at(-1) === 'open';
    // Settled with nothing added since, so the history can’t say when: the state’s card says, as below.
    if (!open && c.settled === null) continue;
    for (const h of [c.own, ...c.held.values()]) if (!h.removedOpen) note(h.w, open ? null : c.settled);
  }
  for (const card of items.filter((it) => it.kind === 'hop')) {
    // Retired or closed (#693), a card says when; answered, the history’s next item does.
    const settled = card.status === 'open' ? null : (card.retiredAt ?? card.closedAt ?? settledAt(f, card.id) ?? card.at);
    for (const w of [card, ...(card.held ?? [])]) note(w, settled);
  }
  return until;
}

/** When the person settled a card, from the history: the item added after its status patch. */
export function settledAt(f, cardId) {
  const p = (f.events ?? []).find(
    (e) => e.type === 'item.patch' && e.data?.id === cardId && typeof e.data?.patch?.status === 'string' && e.data.patch.status !== 'open',
  );
  return p ? timeAfter(f.events, p) : null;
}

const textOf = (content) =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
          .map((c) => (typeof c?.text === 'string' ? c.text : typeof c?.content === 'string' ? c.content : Array.isArray(c?.content) ? textOf(c.content) : ''))
          .join('\n')
      : '';

/** What the person has said, which each turn repeats on purpose (server/standing-ask.mjs, askedText): not a delivery of it. */
const ASKED = /## What the person has said here\n[\s\S]*?Whoever leads checks each part is done before the last report\./g;

/**
 * What reached an agent, in order: each prompt its turns began with, and each tool result, read from its Claude Code
 * transcripts. Null when this run has no transcript of it, so a check can’t tell what it got.
 * @param {any} f  @param {string} handle
 * @returns {{ at: number, kind: 'prompt'|'result', text: string, key: string }[] | null}
 */
export function inputsOf(f, handle) {
  const mine = (f.transcripts ?? []).filter((t) => t.handle === handle);
  if (!mine.length) return null;
  const out = [];
  for (const t of mine)
    for (const line of t.lines ?? []) {
      let e;
      try {
        e = typeof line === 'string' ? JSON.parse(line) : line;
      } catch {
        continue; // a transcript’s last line can be half written
      }
      // A compaction’s summary and a meta line (a caveat, a reminder) are user lines Claude Code writes itself: neither
      // is a prompt, so neither repeats a message nor delivers one.
      if (e?.type !== 'user' || e.isSidechain || e.isCompactSummary || e.isMeta || !e.message) continue;
      const at = Date.parse(e.timestamp);
      const c = e.message.content;
      const results = Array.isArray(c) ? c.filter((b) => b?.type === 'tool_result') : [];
      if (results.length) for (const r of results) out.push({ at, kind: 'result', text: textOf(r.content) });
      else out.push({ at, kind: 'prompt', text: textOf(c).replace(ASKED, '') });
    }
  return out.filter((x) => Number.isFinite(x.at) && x.text).map((x) => ({ ...x, key: plain(x.text) }));
}

/**
 * How much of a text’s start an input must hold to hold it: enough to tell apart two messages that begin alike. A
 * catch-up line or a pointer that cuts a message shorter than this gives its item’s id (server/runtime.mjs’s
 * clipItem, server/catch-up.mjs), which holds matches instead.
 */
const HOLD = 200;
/**
 * Whether an agent’s transcript holds a line of this turn: Claude Code writes the prompt a turn begins with as it
 * starts, so a turn with none was stopped before it did, or its transcript wasn’t recorded. A turn still running isn’t
 * judged: it may not have written its prompt yet, so it counts as recorded.
 * @param {{ at: number }[]} inputs  from inputsOf  @param {{ started: number, ended: number, running?: boolean }} turn
 */
export const recorded = (inputs, turn) => !!turn.running || inputs.some((x) => x.at >= turn.started - 1000 && x.at <= turn.ended);

/**
 * The least a text with no head (under MIN_HEAD) must have, letters and digits, to be matched whole: a shorter one
 * (“@ai ok” is four) could be in any prompt by chance, so an input holding it says nothing.
 */
export const MIN_WHOLE = 6;
/** A text too short for a head, whole, when it’s long enough to tell from other text; null otherwise. */
export const wholeOf = (text) => {
  const p = plain(text);
  return p.length < MIN_HEAD && p.length >= MIN_WHOLE ? p : null;
};
/**
 * Whether a delivery’s text can be told from other text: by its head, or, with no head, whole (wholeOf). One that
 * can’t, and that no input names by its item’s id (holds tries that first), can’t be called lost or arrived: a check
 * says it couldn’t check it (notCheckableText).
 */
export const tellable = (a) => !!headOf(a.text) || !!wholeOf(a.text);
/**
 * Whether an input holds this delivery: its item’s id, or the start of its text; with no head, its whole text. A direct
 * message reaches its agent as its text alone (server/runtime.mjs’s formatBody; a catch-up adds the id only when it
 * clips), so a short message can be matched only whole: the check that calls holds keeps the inputs to the delivery’s
 * due window, which is what makes a whole short text, rather than its id, enough.
 */
export const holds = (input, a) => {
  if (a.itemId && input.text.includes(a.itemId)) return true;
  if (headOf(a.text)) return input.key.includes(plain(a.text).slice(0, HOLD));
  const whole = wholeOf(a.text);
  return !!whole && input.key.includes(whole);
};

/** A turn produced output once its model wrote something: an assistant message, or a streamed piece of one. */
export const hasOutput = (events) =>
  (events ?? []).some((e) => e?.type === 'assistant' || (e?.type === 'stream_event' && e.event?.type === 'content_block_delta'));

/** A session is in a turn while it works, or waits on the person mid-turn (finishedAt null: the turn hasn’t ended). */
const BUSY = new Set(['think', 'tool', 'gen']);
const inTurn = (se) => (se.finishedAt === undefined ? BUSY.has(se.state) : se.finishedAt === null && se.state !== 'idle');

/**
 * An agent’s turns, oldest first, from their raw streams. A turn is running when its stream has no end, or when it
 * is the agent’s newest, its stream has no result line yet and the agent’s session is in a turn: a live check reads
 * the stream’s file mid-turn, whose last write isn’t its end. A running turn’s `ended` is Infinity, so what a check
 * judges at a turn’s end (its output, what it carried) waits until it ends.
 * @param {any} f  @param {string} handle
 * @returns {{ started: number, ended: number, output: boolean, running: boolean }[]}
 */
export const turnsOf = (f, handle) => {
  const streams = (f.streams ?? []).filter((s) => s.handle === handle && Number.isFinite(s.started)).sort((a, b) => a.started - b.started);
  const busy = Object.values(f.state?.sessions ?? {}).some((se) => se?.handle === handle && inTurn(se));
  return streams.map((s, i) => {
    const running = !Number.isFinite(s.ended) || (busy && i === streams.length - 1 && !(s.events ?? []).some((e) => e?.type === 'result'));
    return { started: s.started, ended: running ? Infinity : s.ended, output: hasOutput(s.events), running };
  });
};
