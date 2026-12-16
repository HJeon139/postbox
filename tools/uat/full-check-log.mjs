// What a run’s records say of the price list’s full check (tests/uat/e2e/fixtures/price-check/full-check.mjs, the
// longcheck scenario, #1614): when each one ran, which agent ran it, what reached that agent meanwhile, and how long it
// kept its turn open for it. The check writes when it started and ended itself, so a run counts however the agent
// started it: in the foreground, with run_in_background, or with a shell’s &. Who ran it comes from Postbox’s own record
// of each command, on any harness, and from the agents’ Claude Code transcripts. A check that a temporary agent ran
// (server/children.mjs) is the check of the agent that started it: whether that one stayed free is the question.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Running the check, not reading its file. */
const SCRIPT = /\bnode\s+(?:\S*\/)?full-check\.mjs\b/;
/** How long after its call a check’s own record may begin: auto mode judges the command first, and edits can come before it in one line. */
const START_MS = 60_000;
const BUSY = new Set(['think', 'tool', 'gen']);

/** @typedef {{ name: string, command: string, background: boolean, from: number, to: number | null }} Call */
/** @typedef {{ at: number, from: string, text: string, takenAt: number | null }} Message */
/** @typedef {{ from: number, to: number | null, stopped: boolean, handle: string | null, by: string | null }} FullCheck  by: who ran it, handle’s own temporary agent or handle itself */

/** @param {any} f  @returns {Map<string, Call[]>} each agent’s tool calls, in order, with when each one returned */
function callsOf(f) {
  const out = new Map();
  for (const { handle, lines } of f.transcripts ?? []) {
    const calls = new Map();
    for (const line of lines ?? []) {
      let e = line;
      try {
        if (typeof line === 'string') e = JSON.parse(line);
      } catch {
        continue; // a transcript’s last line can be half written
      }
      if (!Array.isArray(e?.message?.content)) continue;
      const at = Date.parse(e.timestamp);
      if (!Number.isFinite(at)) continue;
      for (const b of e.message.content) {
        if (b?.type === 'tool_use')
          calls.set(b.id, {
            name: b.name,
            command: String(b.input?.command ?? ''),
            background: b.input?.run_in_background === true,
            input: b.input,
            from: at,
            to: null,
          });
        else if (b?.type === 'tool_result' && calls.has(b.tool_use_id)) calls.get(b.tool_use_id).to = at;
      }
    }
    out.set(handle, [...(out.get(handle) ?? []), ...calls.values()]);
  }
  return out;
}

/** Each command Postbox recorded, whatever harness ran it (the work ledger). @param {any} f @returns {{ handle: string, command: string, at: number }[]} */
export const commandsOf = (f) =>
  (f.events ?? []).flatMap((/** @type {any} */ e) => {
    const w = e?.type === 'work.add' ? e.data?.entry : null;
    return w?.kind === 'command' && w.handle ? [{ handle: w.handle, command: String(w.command ?? ''), at: w.startedAt ?? w.at }] : [];
  });

/** The agent that set this one to work, up to one that isn’t temporary: this one itself when the person added it. @param {any} f @param {string | null} handle */
function setToWorkBy(f, handle) {
  const by = new Map(
    (f.events ?? [])
      .filter((/** @type {any} */ e) => e?.type === 'item.add' && e.data?.item?.variant === 'child')
      .map((/** @type {any} */ e) => [e.data.item.handle, e.data.item.by]),
  );
  let at = handle;
  for (let i = 0; i < by.size && by.has(at); i++) at = by.get(at);
  return at;
}

/** Every full check the run made, oldest first, and the agent whose command, or whose temporary agent’s, started it. @param {any} f @returns {FullCheck[]} */
export function fullChecks(f) {
  const root = f.workspaceKept ?? f.workspace;
  const path = root ? join(root, '.git', 'full-check-log.jsonl') : null;
  if (!path || !existsSync(path)) return [];
  const lines = readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  const called = [...callsOf(f)].flatMap(([handle, calls]) => calls.map((c) => ({ handle, command: c.command, at: c.from })));
  const started = [...called, ...commandsOf(f)].filter((c) => SCRIPT.test(c.command));
  return lines
    .filter((l) => l.did === 'started')
    .map((l) => {
      const end = lines.find((x) => x.id === l.id && x.did !== 'started');
      const by = started.filter((c) => c.at <= l.at && c.at >= l.at - START_MS).sort((a, b) => b.at - a.at)[0];
      const ran = by?.handle ?? null;
      return { from: l.at, to: end?.at ?? null, stopped: end?.did === 'stopped', handle: setToWorkBy(f, ran), by: ran };
    });
}

/** What a call does that keeps the agent’s turn open for a check: runs it in the foreground, or waits for it. @param {any} c */
const holds = (c) => {
  if (c.name === 'TaskOutput') return c.input?.block !== false;
  return c.name === 'Bash' && !c.background && (SCRIPT.test(c.command) || /\b(sleep|wait|tail -f)\b/.test(c.command));
};

/** When an agent was in a turn, by its session’s states. @param {any} f @param {string} handle @returns {{ from: number, to: number | null }[]} */
function turnsOf(f, handle) {
  /** @type {{ from: number, to: number | null }[]} */
  const out = [];
  for (const e of f.events ?? []) {
    const d = e?.data;
    if (e?.type !== 'session' || d?.handle !== handle || !Number.isFinite(d.updatedAt)) continue;
    const last = out.at(-1);
    const open = last?.to === null;
    if (BUSY.has(d.state) && !open) out.push({ from: d.updatedAt, to: null });
    else if (!BUSY.has(d.state) && open) /** @type {any} */ (last).to = d.updatedAt;
  }
  return out;
}

/**
 * How long the agent’s turn was held within a stretch, in ms: by its waiting calls, where its transcript has them (calls
 * it made at once count once, and one that hasn’t returned runs to the stretch’s end); else by any turn, since only a
 * Claude Code agent takes a message during one. @param {any} f @param {string} handle @param {number} from @param {number} to
 */
export function heldWithin(f, handle, from, to) {
  const calls = callsOf(f).get(handle);
  const spans = (calls ? calls.filter(holds) : turnsOf(f, handle))
    .map((c) => ({ from: Math.max(c.from, from), to: Math.min(c.to ?? to, to) }))
    .sort((a, b) => a.from - b.from);
  let held = 0;
  let reached = from;
  for (const s of spans) {
    held += Math.max(0, s.to - Math.max(s.from, reached));
    reached = Math.max(reached, s.to);
  }
  return held;
}

/** The time a session event gives, from this place in the history on. @param {any[]} events @param {number} i @param {string} sessionId */
function busyFrom(events, i, sessionId) {
  for (const e of events.slice(i)) {
    const d = e?.data;
    if (e?.type === 'session' && d?.id === sessionId && BUSY.has(d.state) && Number.isFinite(d.updatedAt)) return d.updatedAt;
  }
  return null;
}

/**
 * The messages that reached an agent’s inbox while a check it started ran, but for those of the temporary agent running it, with when a turn took each: an entry’s own
 * record has no time, so it’s the agent’s next busy moment. @param {any} f @param {FullCheck} check @returns {Message[]}
 */
export function messagesDuring(f, check) {
  const events = f.events ?? [];
  const handles = new Map();
  const texts = new Map();
  /** @type {Map<string, Message>} */
  const out = new Map();
  for (const [i, e] of events.entries()) {
    const d = e?.data;
    if (e?.type === 'session' && typeof d?.handle === 'string') handles.set(d.id, d.handle);
    else if (e?.type === 'item.add') texts.set(d?.item?.id, d?.item?.text ?? '');
    else if (
      e?.type === 'entry.add' &&
      d?.entry?.from &&
      handles.get(d.sessionId) === check.handle &&
      (check.by === check.handle || d.entry.from !== check.by)
    ) {
      const { id, at, from, itemId } = d.entry;
      if (at > check.from && at < (check.to ?? Infinity)) out.set(id, { at, from, text: texts.get(itemId) ?? '', takenAt: null });
    } else if (e?.type === 'entry.patch' && d?.patch?.state === 'taken' && out.has(d.id)) {
      const m = /** @type {Message} */ (out.get(d.id));
      m.takenAt ??= busyFrom(events, i, d.sessionId);
    }
  }
  return [...out.values()];
}

/** When the agent was first seen in a turn after this moment, or null. @param {any} f @param {string} handle @param {number} after */
export function activeAfter(f, handle, after) {
  for (const e of f.events ?? []) {
    const d = e?.data;
    if (e?.type !== 'session' || d?.handle !== handle) continue;
    if (BUSY.has(d.state) && d.updatedAt > after) return d.updatedAt;
    if (d.finishedAt > after) return d.finishedAt;
  }
  return null;
}

/**
 * The last moment the run’s records cover, so a check that has only just ended isn’t judged: until, when the runner last
 * read them, since a room that went quiet has no later event. @param {any} f
 */
export const lastSeen = (f) =>
  (f.events ?? []).reduce(
    (/** @type {number} */ t, /** @type {any} */ e) => Math.max(t, e?.data?.updatedAt ?? 0, e?.data?.item?.at ?? 0, e?.data?.entry?.at ?? 0),
    Number.isFinite(f.until) ? f.until : 0,
  );
