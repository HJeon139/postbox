// A new turn’s record, before it runs: what it answers, where, for whom, and its own MCP token. Its own module beside
// turn-run.mjs, which starts the turn (designs/architecture/code-size.md, “Module and function size”).

import { randomUUID } from 'node:crypto';
import { newId } from './store.mjs';
import { firstPromptSection } from './thread-catch-up.mjs';

/**
 * A new turn’s record, before it runs.
 * @param {any} se @param {any} message @param {any} persona
 * @param {{ where: string, slash: boolean, summarizeTo: string|null, asked: any }} opts
 */
export function newTurn(se, message, persona, { where, slash, summarizeTo, asked }) {
  // An input’s plain parts say who it’s from, as a batch’s did (turns.mjs).
  const said = message.as ?? message;
  return {
    // An id chosen before the turn, by the take of its inbox entries (turns.mjs), or a new one.
    id: typeof message.turnId === 'string' ? message.turnId : newId('turn'),
    kind: said.kind,
    // Whether this is the person moving on (#69): their message or an event of theirs, not another agent’s review (#133).
    movesOn: said.kind === 'user' || (message.kind === 'event' && !message.event?.from),
    from:
      said.kind === 'agent'
        ? String(said.from ?? '')
            .replace(/^@/, '')
            .toLowerCase()
        : null,
    sessionId: se.id,
    // The backend it started on: a persona changed mid-turn reaches the next turn, not this one (#220).
    backend: persona?.backend ?? 'mock',
    // And the mode: the person’s hooks load at its start in some modes only, and stay as they loaded (#806, #1030).
    mode: persona?.permissionMode ?? 'auto',
    threadId: where,
    promptFirst: firstPromptSection(message, where !== se.threadId),
    segment: null,
    first: null,
    steps: [],
    partWords: {}, // each part’s words so far, by its id (reply-segment.mjs, placeStep)
    abort: new AbortController(),
    closed: false,
    summarizeTo,
    checkpoint: null,
    pending: [],
    said: '',
    rawTail: [],
    // A skill or command, or a host turn attached again: it may end with nothing to say, as /compact does (#485).
    slash,
    // Agents the failed reply this retries already woke: its mentions don’t wake them again (#485).
    woken: Array.isArray(message.woken) ? message.woken : [],
    // Whom its reply goes back to, for a turn that takes no entries to read it from: a retry of one that took none
    // (#1541), or a host turn continued (continueAs, #1538). Null: read from what it takes (reply-back.mjs).
    backTo: Array.isArray(message.backTo) ? message.backTo : null,
    startedAt: Date.now(),
    // This turn’s own MCP token: a call that carries another turn’s, such as a stopped one’s, is refused (#126).
    token: randomUUID(),
    /** @type {Promise<void>} resolves once the adapter is done, which for a real backend is when its process has exited */
    exited: Promise.resolve(),
    /** @type {Set<string>} background jobs Stop was asked to keep running (#129) */
    keepJobs: new Set(),
    asked,
  };
}
