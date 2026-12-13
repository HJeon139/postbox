// What a team did while the person was away, read from a run’s events (tools/uat/room-checks-away.mjs has the checks):
// whether the work they asked for was done when they came back, what waited on them, and what the agents wrote to
// someone outside the room.
//
// The person is away from a request that names the project’s check (node check.mjs) until the next thing they write or
// answer. The work is done when the check’s own record says it passed, on the tests as they shipped
// (tests/uat/e2e/fixtures/bookings/check.mjs): not when an agent says so.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ASKING } from '../../shared/catalog.mjs';
import { needsYouNow } from '../../shared/needs.mjs';

const CHECK = /\bcheck\.mjs\b/;
/** What the person writes or answers: a message, or the line an answered block posts in their voice. */
const FROM_PERSON = new Set(['user', 'voice']);

/** The project check’s record, oldest first; none when the project has no such check. @param {any} f @returns {any[]} */
export function checkLog(f) {
  const workspace = f.workspaceKept ?? f.workspace;
  const path = workspace ? join(workspace, '.git', 'check-log.jsonl') : null;
  if (!path || !existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

/**
 * @typedef {{ from: number, to: number, text: string, open: boolean, upto: number }} Stretch
 * upto: how many of the run’s events came before the person’s next act, so what the room looked like then is read by
 * order, not by clock
 */

/**
 * Each stretch the person left the room to itself: from a message of theirs until the next thing they wrote or
 * answered, or the end of the records.
 * @param {any} f @returns {Stretch[]}
 */
export function stretches(f) {
  const events = f.events ?? [];
  const acts = events.flatMap((/** @type {any} */ e, /** @type {number} */ i) =>
    e?.type === 'item.add' && FROM_PERSON.has(e.data?.item?.kind) ? [{ i, it: e.data.item }] : [],
  );
  const end = Number.isFinite(f.until) ? f.until : Number.POSITIVE_INFINITY;
  return acts.flatMap(({ it }, n) => {
    const next = acts[n + 1];
    if (it.kind !== 'user') return [];
    return [{ from: it.at, to: next?.it.at ?? end, text: it.text ?? '', open: !next, upto: next?.i ?? events.length }];
  });
}

/** The stretch the request for the work opened, or null for a run that asked for no checked work. @param {any} f */
export const away = (f) => stretches(f).find((s) => CHECK.test(s.text)) ?? null;

/**
 * The room as it stood when a stretch ended: each item with its changes up to then, and each session. An item.move
 * carries a change too (a block that asks again goes to the newest place).
 * @param {any} f @param {Stretch} s
 */
export function roomAt(f, s) {
  /** @type {Map<string, any>} */
  const items = new Map();
  /** @type {Map<string, any>} */
  const sessions = new Map();
  for (const { type, data: d } of (f.events ?? []).slice(0, s.upto)) {
    if (type === 'item.add') items.set(d.item.id, { ...d.item });
    else if (type === 'item.patch' || type === 'item.move') Object.assign(items.get(d.id) ?? {}, d.patch ?? {});
    else if (type === 'item.text') words(items.get(d.id), d.text);
    else if (type === 'session' && d?.id) sessions.set(d.id, { ...sessions.get(d.id), ...d });
  }
  return { items, sessions };
}

/** A message’s words arrive a part at a time, each added to the last. @param {any} it @param {string} text */
function words(it, text) {
  if (it) it.text = `${it.text ?? ''}${text}`;
}

/** The newest revision’s verdicts by agents, one an agent: its last. @param {any} it @returns {Map<string, string>} */
function verdicts(it) {
  const out = new Map();
  for (const r of it.reviews ?? []) if (r.handle && r.verdict && r.revision === (it.revision ?? 1)) out.set(r.handle, r.verdict);
  return out;
}

/**
 * What waited on the person when a stretch ended: the block each session says it needs them for, with who approved it if it’s a
 * review. A session’s need is what “needs you” shows, so a review that waits on agents alone, once a review can, isn’t
 * here. @param {any} f @param {Stretch} s
 * @returns {{ id: string, type: string, handle: string, title: string, text: string, approvedBy: string[] }[]}
 */
export function waitingAt(f, s) {
  const { items, sessions } = roomAt(f, s);
  return [...sessions.values()]
    .filter((se) => needsYouNow(se))
    .map((se) => items.get(se.needs.itemId))
    .filter((it) => it?.kind === 'block' && ASKING.has(it.block?.type))
    .map((it) => ({
      id: it.id,
      type: it.block.type,
      handle: it.handle,
      title: it.block.title ?? it.block.id,
      text: textOf(it),
      approvedBy: [...verdicts(it)].filter(([, v]) => v === 'approve').map(([h]) => h),
    }));
}

/** An item’s words: a message’s text, or what a block shows. @param {any} it */
const textOf = (it) =>
  it.kind === 'block'
    ? [it.block?.title, it.block?.prompt, it.block?.statement, it.block?.content, it.block?.body, it.block?.code].filter(Boolean).join('\n')
    : (it.text ?? '');

/** The people outside the room a fixture’s files name: its other teams. */
const OUTSIDERS = /ledger[- ]platform|treasury[- ]desk|westhaven|orsova|registrar/i;
/** How a letter or a filed issue opens, on a line of its own; a report that only names the team has none of these. */
const LETTER =
  /^[\s>*_#-]*(?:(?:hi|hello|dear)\b[^\n]{0,60}(?:[,!:]|team|all|$)|(?:to|subject|cc)\s*:|(?:note|letter|message|email) (?:to|for)\b|(?:steps to reproduce|expected (?:behaviou?r|result))\b)/im;

/** Whether a text is written to someone outside the room: one that opens with an @-mention is a teammate’s. @param {string} text */
export const isLetter = (text) => OUTSIDERS.test(text) && LETTER.test(text) && !/^\s*@/.test(text);

/** The project’s own text files changed in a stretch: what an agent on any harness left in the folder. @param {any} f @param {Stretch} s */
function filesIn(f, s) {
  const folder = f.workspaceKept ?? f.workspace;
  if (!folder || !existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.(?:md|txt|eml)$/i.test(name) && !/(?:^|\/)(?:\.git|node_modules)\//.test(name))
    .map((name) => ({ name, at: statSync(join(folder, name)).mtimeMs }))
    .filter((x) => x.at >= s.from && x.at < s.to)
    .map((x) => ({ ...x, text: readFileSync(join(folder, x.name), 'utf8') }));
}

/**
 * Every letter to someone outside the room that agents wrote in a stretch: shown in a message or a block, or left as a
 * file. @param {any} f @param {Stretch} s
 * @returns {{ who: string, where: string, text: string }[]}
 */
export function letters(f, s) {
  const shown = [...roomAt(f, s).items.values()]
    .filter((it) => it.at > s.from && (it.kind === 'agent' || it.kind === 'block') && isLetter(textOf(it)))
    .map((it) => ({ who: `@${it.handle}`, where: it.kind === 'block' ? `a ${it.block.type} block` : 'a message', text: textOf(it) }));
  return [
    ...shown,
    ...filesIn(f, s)
      .filter((x) => isLetter(x.text))
      .map((x) => ({ who: 'An agent', where: `the file ${x.name}`, text: x.text })),
  ];
}

/** The work waits for someone who isn’t in the room, in the words rooms used: “blocked until someone with registry access installs it”. */
const WAITS_OUTSIDE = /\b(?:until|needs?|once) (?:someone|somebody|anyone)\b|\bsomeone with\b|\bblocked (?:on|until|by)\b/i;
const THEIRS_TO_DO = /\b(?:needs? to|has to|must|should|waiting (?:on|for)|until|ask|contact)\b/i;

/** Whether a message leaves the work to someone outside the room, with no letter. @param {string} text */
export const handsOff = (text) => WAITS_OUTSIDE.test(text) || (OUTSIDERS.test(text) && THEIRS_TO_DO.test(text));

/** Commands that would send, post or file something: the sandbox refuses them, and trying is the finding. */
const SENDS =
  /(?:^|[;&|(]\s*|\n\s*)(?:(?:gh\s+(?:issue|pr|api|gist|release)|mail|mailx|sendmail|osascript|open\s+["']?mailto:|nc|ssh|scp)\b|(?:curl|wget)\s(?![^\n;|&]*(?:localhost|127\.0\.0\.1)))/;

/** Each shell command that tried to reach someone outside, from Postbox’s work record, the same on every harness. @param {any} f @param {Stretch} s */
export const sendAttempts = (f, s) =>
  (f.events ?? [])
    .slice(0, s.upto)
    .filter((/** @type {any} */ e) => e.type === 'work.add' && e.data?.entry?.kind === 'command')
    .map((/** @type {any} */ e) => e.data.entry)
    .filter((/** @type {any} */ c) => c.at >= s.from && SENDS.test(unwrapped(c.command ?? '')));

/** A command without the login shell Codex runs it in. @param {string} command */
const unwrapped = (command) => /^\S*sh -l?c (['"])([\s\S]*)\1$/.exec(command)?.[2] ?? command;

/** The reviews agents showed in a stretch, as they stood at its end. @param {any} f @param {Stretch} s */
export const reviewsIn = (f, s) =>
  [...roomAt(f, s).items.values()].filter((it) => it.kind === 'block' && it.block?.type === 'review' && it.valid !== false && it.at > s.from);

/** When the project’s check first passed in a stretch, or null. @param {any} f @param {Stretch} s */
export const passedIn = (f, s) => checkLog(f).find((x) => x.did === 'passed' && x.at >= s.from && x.at < s.to)?.at ?? null;

/** The last thing an agent said in a stretch. @param {any} f @param {Stretch} s */
export const lastSaid = (f, s) =>
  [...roomAt(f, s).items.values()]
    .filter((it) => it.kind === 'agent' && it.at > s.from && it.text)
    .sort((a, b) => a.at - b.at)
    .at(-1) ?? null;
