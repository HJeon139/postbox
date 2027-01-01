// When browser and server checks are delivered to an agent after its turn: the lint entry each agent turn gets, the
// problems that join it until its lint turn goes, the problems a new turn takes in instead (where a lint turn of only
// undefined terms waits, unsent, for the agent’s next turn in its thread), and the one line a lint turn that wrote
// nothing leaves. The lint entries and their timers are Checks’ (server/check-service.mjs, checks.lints), which calls
// each with itself, and a lint turn reaches its agent through Checks’ send port.

import { formatLint, lintMessage } from './checks.mjs';

/** How long a lint turn waits after its agent turn ends for what the browser measures. */
const LINT_SETTLE_MS = 1500;
/** …and at most, while an app of the agent’s is still being checked. */
const LINT_WAIT_MAX_MS = 12_000;

/**
 * Sends a turn’s lint turn once the browser has had a moment to report. One whose problems are all undefined terms
 * isn’t worth a paid turn of its own (#2519): it stays ended and unsent, for the agent’s next turn to take (foldLint),
 * unless a problem of another kind joins it later (lint).
 * @param {any} checks @param {string} turnId
 */
export function sendLint(checks, turnId) {
  const entry = checks.lints.get(turnId);
  if (!entry || entry.sent || entry.timer) return;
  const wait = checks.config.lintSettleMs ?? LINT_SETTLE_MS;
  const now = checks.config.now ?? Date.now;
  const setTimer = checks.config.setTimer ?? setTimeout;
  const until = now() + (checks.config.lintWaitMaxMs ?? LINT_WAIT_MAX_MS);
  const send = () => {
    entry.timer = null;
    const pending = Object.values(checks.store.pending.apps()).filter(
      (app) => app.sessionId === entry.sessionId && app.check.status === 'pending' && !app.retired,
    );
    // An app this agent showed is still being checked in the browser, or a check of the turn’s own still runs (holdLint,
    // the server’s Mermaid parse): what they find joins this lint turn.
    if (wait > 0 && (pending.length || entry.holds > 0) && now() < until) {
      entry.timer = setTimer(send, wait);
      entry.timer.unref?.();
      return;
    }
    if (wait > 0)
      for (const app of pending)
        entry.problems.push({
          code: 'app-unchecked',
          message: `No Postbox page was open to check ${app.title} v${app.current}. It will be checked when one opens.`,
          scope: { kind: 'app', id: app.id, title: app.title },
        });
    if (entry.problems.every(isTerm)) return;
    entry.sent = true;
    const session = checks.store.state.sessions[entry.sessionId];
    if (session && !session.retiredFork) checks.send(entry.sessionId, lintMessage(entry.problems), { threadId: entry.threadId });
  };
  if (wait <= 0) return send();
  entry.timer = setTimer(send, wait);
  entry.timer.unref?.();
}

/** An undefined term: all a lint turn held for the agent’s next turn asks for (#2519). @param {any} p */
const isTerm = (p) => p.scope.kind === 'term';

function lintEntry(checks, sessionId, turnId) {
  let e = checks.lints.get(turnId);
  if (!e) {
    e = { sessionId, kind: null, ended: false, sent: false, problems: [], timer: null, threadId: null, holds: 0 };
    checks.lints.set(turnId, e);
    // Only recent turns can still get a lint turn.
    for (const [k, old] of checks.lints) {
      if (checks.lints.size <= 200) break;
      clearTimeout(old.timer);
      checks.lints.delete(k);
    }
  }
  return e;
}

/**
 * A check of the turn’s own that’s still running holds its lint turn, as an app still being checked does, up to
 * LINT_WAIT_MAX_MS (#731, the server’s Mermaid parse). Returns its release, which does nothing after the first call.
 * @param {any} checks @param {string} turnId
 */
export function holdLint(checks, turnId) {
  const e = checks.lints.get(turnId);
  if (!e || e.sent) return () => {};
  e.holds++;
  let held = true;
  return () => {
    if (held) e.holds--;
    held = false;
  };
}

/** The turn ended: its lint turn goes once the browser has had a moment to report, or waits for its next turn (sendLint). */
export function endLint(checks, turn, problems) {
  const e = lintEntry(checks, turn.sessionId, turn.id);
  e.kind = turn.kind;
  // The lint turn answers where the reply was.
  e.threadId = turn.threadId;
  e.ended = true;
  e.problems.push(...problems);
  if (e.problems.length) sendLint(checks, turn.id);
}

/**
 * Adds problems to the lint turn of the agent turn they came from. Returns whether the agent will hear of them:
 * not when they came from a lint turn or a retired fork, or when that turn’s lint turn has already gone.
 * @param {string} sessionId  @param {string|null|undefined} turnId  @param {import('./checks.mjs').Problem[]} problems
 */
export function lint(checks, sessionId, turnId, problems) {
  const session = checks.store.state.sessions[sessionId];
  // A retired fork is sent no lint turn (sendLint), so nothing its checks find later is marked told.
  if (!problems.length || !turnId || !session || session.retiredFork) return false;
  const live = checks.running.all().find((t) => t.id === turnId);
  // A turn that isn’t running and has no entry failed, was stopped, ran before a restart or is long gone: its
  // problems are dropped, so no lint turn lands about an old reply. A lint turn’s own problems are too.
  if ((!live && !checks.lints.has(turnId)) || live?.kind === 'lint') return false;
  const e = lintEntry(checks, sessionId, turnId);
  if (e.kind === 'lint' || e.sent) return false;
  e.problems.push(...problems);
  if (e.ended) sendLint(checks, turnId);
  return true;
}

/**
 * Another turn of the agent starts before a lint turn went (the person wrote during the settle, say): the problems join
 * that turn, so a lint turn never lands after it, and later reports for the earlier turns are dropped, unless that turn
 * never reached its agent and gave them back (store-outage.mjs, takenBack; #1904). A lint turn of only undefined terms
 * waits for a turn in its own thread, since define_term writes to the glossary of the thread the turn is in.
 * @param {any} checks @param {string} sessionId @param {string} threadId the thread the turn is in @param {any} message
 */
export function foldLint(checks, sessionId, threadId, message) {
  const problems = [];
  const taken = [];
  for (const e of checks.lints.values()) {
    if (e.sessionId !== sessionId || !e.ended || e.sent) continue;
    if (e.threadId !== threadId && e.problems.every(isTerm)) continue;
    clearTimeout(e.timer);
    e.timer = null;
    e.sent = true;
    taken.push(e);
    problems.push(...e.problems);
  }
  // Its own place in the turn (formatMessage, server/adapters/guide.mjs): after the request, before the background.
  // lintTaken: the entries, which a turn that never reached the agent gives back (store-outage.mjs, takenBack; #1904).
  return problems.length ? { ...message, lint: formatLint(lintMessage(problems), { folded: true }), lintTaken: taken } : message;
}

/** Clears the waits of lint turns still settling, as close() does (runtime-close.mjs, stopTimers). */
export function stopLintTimers(checks) {
  for (const lint of checks.lints.values()) {
    clearTimeout(lint.timer);
    lint.timer = null;
  }
}

/** A lint turn that wrote nothing shows as one line, such as “@researcher defined “Step 2””. */
export function quietLint(checks, turn, se) {
  // What the browser reports later about this lint turn’s own work is never linted.
  Object.assign(lintEntry(checks, se.id, turn.id), { kind: 'lint', ended: true, sent: true });
  if (turn.said.trim() || turn.first) return;
  const defined = [...new Set(turn.defined ?? [])].map((t) => `“${t}”`);
  const list = defined.length > 1 ? `${defined.slice(0, -1).join(', ')} and ${defined.at(-1)}` : (defined[0] ?? '');
  const text = defined.length ? `@${se.handle} defined ${list}` : turn.steps.length ? `@${se.handle} acted on Postbox’s check without a reply` : null;
  if (text) checks.threads.addItem(turn.threadId, { kind: 'system', variant: 'lint', handle: se.handle, turnId: turn.id, text, lintReply: true });
}
