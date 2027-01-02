// The UI tools an agent calls during a turn, the same set MCP exposes (server/mcp.mjs): each tool’s handler, bound to
// the session it acts for and the turn it acts in, recorded as a step of that turn (recordedTools). Most handlers
// delegate to the module that owns their block, app, wake or read. Runtime’s toolsFor delegates here.

import { termKey } from '../shared/term-key.mjs';
import { cutText } from '../shared/text-parts.mjs';
import { amendMessage } from './amend-message.mjs';
import { readApp } from './app-publish.mjs';
import { bringToConversation } from './bring.mjs';
import { askAdvisor } from './child-advisor.mjs';
import { isChild, noCard } from './child-asks.mjs';
import { stopAgent } from './child-close.mjs';
import { startAgent } from './children.mjs';
import { notedTools } from './empty-reply.mjs';
import { subagentsReaction } from './ending-reaction.mjs';
import { withReadPictures } from './message-pictures.mjs';
import { reactTool } from './reactions.mjs';
import { owesNoteReport } from './review-note.mjs';
import { picturesReceived } from './review-picture-verdict.mjs';
import { readJobs, stopOwnJob } from './room-jobs.mjs';
import { cancelWake, scheduleWakeTool } from './schedule-tools.mjs';
import { recordedTools } from './scheduled-wakes.mjs';
import { searchConversation } from './search-conversation.mjs';
import { askForTool } from './tool-ask.mjs';
import { orderedTools } from './tool-order.mjs';
import { openTopic } from './topic-open.mjs';
import { wokeOf } from './turn-marks.mjs';
import { readWorktrees } from './work-registry.mjs';

/**
 * The react tool, with what decides whether its ending reaction is held: what the turn took, a private note’s report
 * still owed, and an answer to ask about once (asked-report.mjs). The turn keeps which rule held it last, `asked` or
 * `other`, so no turn is held by two rules in a row; a subagent’s reaction (subagentsReaction) isn’t its parent’s. One
 * known as a subagent’s, by its call (mcp-call-by.mjs), is held for nothing of its parent’s.
 * @param {any} rt @param {any} se @param {any} turn @param {any} args @param {import('./mcp-call-by.mjs').CallBy} [by]
 */
function react(rt, se, turn, args, by = null) {
  if (by === 'subagent') return reactTool(rt.threads, se, args);
  const took = turn ? rt.delivery.takenBy(se.id, turn.id) : [];
  let asked = false;
  const reportAsked = (/** @type {any} */ e) => {
    asked = true;
    rt.delivery.patch(e, { reportAsked: true });
  };
  const r = reactTool(rt.threads, se, args, turn, { took, noteOwed: owesNoteReport(rt, se, turn), reportAsked, by });
  if (r.held && turn && !subagentsReaction(turn, by)) turn.reactionHeld = asked ? 'asked' : 'other';
  return r;
}

/** @typedef {import('./agent-files.mjs').AppFile} AppFile */

/**
 * @param {string} sessionId @param {any} [turn]  the turn the tools act for; null outside a turn
 * @param {{ hostImages?: boolean, period?: any }} [o]  hostImages: a host’s call whose daemon and shim carry a tool’s images
 *   (#2581); period: the background period a call between turns writes in (background-period.mjs)
 */
export function toolsFor(rt, sessionId, turn = null, o = {}) {
  const hostImages = o.hostImages === true;
  const se = () => rt.session(sessionId);
  const endSegment = () => {
    if (turn) turn.segment = null;
  };
  // Where the turn speaks: its session’s thread, or the side thread it answers in (#110). Between turns, where its live
  // process’s background period is (background-period.mjs).
  const period = o.period ?? null;
  const threadId = () => turn?.threadId ?? period?.threadId ?? se().threadId;
  // Each call is noted on the turn as it returns, a call in Postbox’s own process (the mock) included (#1591).
  const tools = {
    /** @param {{ block: any }} args @param {{ files?: AppFile[] }} [given]  data files Postbox read for show_app (#54) */
    show_block(args, given = {}) {
      return rt.apps.showBlock(sessionId, { turn, period, se, threadId, endSegment, tools: this }, args, given);
    },
    update_block(args, given = {}) {
      return rt.apps.updateBlock(sessionId, args, { turn, period, se, threadId, endSegment }, given);
    },
    // With a verdict it keeps whether the reviewer had the review’s pictures (#2581): it never refuses one for it.
    review_block: (args) => rt.apps.reviewBlock(sessionId, args, (se, it) => picturesReceived(rt, se, it)),
    show_app(args, given = {}) {
      return rt.apps.showApp(sessionId, this, args, given);
    },
    update_app(args, given) {
      return rt.apps.updateApp(sessionId, turn, threadId, endSegment, args, given, period);
    },
    retire_app(args) {
      return rt.apps.retire(sessionId, args);
    },
    read_app: (args) => readApp(rt, sessionId, args),
    define_term: (args) => defineTerm(rt, { turn, se, threadId }, args),
    // A reaction answers: a turn that ends an exchange with one owes no reply (#1523), from any backend (notedTools).
    // What the turn took tells whether it owes the person an answer first (ending-reaction.mjs, owesAnswer).
    react: (args, _given, by) => react(rt, se(), turn, args, by),
    amend_message: (args) => amendMessage(rt, sessionId, args),
    propose_agent: (args) => proposeAgent(rt, sessionId, { turn, se, threadId, endSegment }, args),
    schedule_wake: (args) => scheduleWakeTool(rt, sessionId, args),
    cancel_wake: (args) => cancelWake(rt, sessionId, args),
    open_topic: (args) => openTopic(rt, sessionId, args),
    start_agent: (args) => startAgent(rt, sessionId, turn, args),
    stop_agent: (args) => stopAgent(rt, sessionId, args),
    ask_advisor: (args) => askAdvisor(rt, sessionId, turn, args),
    bring_to_conversation: (args = {}) => bringToConversation(rt, sessionId, turn, args),
    read_worktrees: (args) => readWorktrees(rt.work, threadId(), args),
    read_jobs: () => readJobs(rt, sessionId, threadId()),
    stop_job: (args) => stopOwnJob(rt, sessionId, threadId(), args),
    read_conversation: (args = {}) => readConversation(rt, se(), args),
    read_message(args = {}) {
      // A review’s pictures come back too (#2581), and a message’s (#2896), not only their names.
      return withReadPictures(rt, se(), turn, args, rt.memory.readMessage(se(), args), { hostImages });
    },
    search_conversation: (args = {}) => searchConversation(rt, se(), args),
    ask_for_tool(args = {}) {
      return askForTool(rt, sessionId, args, endSegment, threadId());
    },
  };
  // Noted inside, recorded outside: a tool that calls another through `this` reaches the bare one, so both count it once.
  return orderedTools(rt.apps, sessionId, recordedTools(rt, turn, notedTools(turn, tools)), turn, period);
}

/** read_conversation: what it can’t read comes back as the tool’s refusal. @param {any} rt @param {any} se @param {any} args */
function readConversation(rt, se, args) {
  try {
    return { ok: true, message: rt.memory.readConversation(se, args) };
  } catch (/** @type {any} */ e) {
    return { ok: false, message: e.message };
  }
}

/**
 * define_term: a term and its definition join the glossary of the thread the turn speaks in, over any its conversation
 * gave it. A lint turn that only defines terms ends as one line (lint-delivery.mjs, quietLint), so the turn keeps them.
 * @param {any} rt @param {{ turn: any, se: () => any, threadId: () => string }} at
 * @param {{ term?: unknown, definition?: unknown, key?: unknown, source?: unknown }} args
 */
function defineTerm(rt, { turn, se, threadId }, { term, definition, key, source }) {
  if (!term || !definition) return { ok: false, message: 'define_term needs a term and a definition.' };
  const k = termKey(key ?? term);
  if (turn) (turn.defined ??= []).push(cutText(String(term), 80));
  rt.store.emit('glossary', {
    threadId: threadId(),
    entry: {
      key: k,
      term: cutText(String(term), 80),
      definition: cutText(String(definition), 2000),
      source: source ? cutText(String(source), 200) : '',
      by: se().handle,
      at: Date.now(),
    },
  });
  // As written (#1819): the conversation, or its definition, may be held behind a commit.
  const inherited = rt.threads
    .lineage(threadId(), (/** @type {string} */ id) => rt.store.pending.thread(id))
    .slice(1)
    .some((/** @type {string} */ id) => rt.store.pending.glossary(id)[k]);
  return { ok: true, message: inherited ? `Defined “${term}” here, over the conversation’s definition.` : `Defined “${term}”.` };
}

/**
 * propose_agent: a new agent the person may create, shown as a proposal card in the turn, with the tools it asks for
 * beyond the proposing agent’s own.
 * @param {any} rt @param {string} sessionId
 * @param {{ turn: any, se: () => any, threadId: () => string, endSegment: () => void }} at @param {any} args
 */
function proposeAgent(rt, sessionId, { turn, se, threadId, endSegment }, { handle, description, instructions, tools = [], model = 'mock', backend = 'mock' }) {
  if (isChild(rt, sessionId)) return noCard('A temporary agent proposes no teammate.');
  const mine = new Set(rt.persona(se().personaId)?.tools ?? []);
  // Agents send JSON: anything that isn’t a string here is coerced, so it can only ever show as text.
  const str = (v, max) => cutText(String(v ?? ''), max);
  handle = str(handle, 40);
  description = str(description, 500);
  instructions = str(instructions, 20000);
  tools = (Array.isArray(tools) ? tools : []).filter((t) => typeof t === 'string').slice(0, 40);
  model = str(model, 80);
  backend = str(backend, 40);
  endSegment();
  rt.threads.addItem(threadId(), {
    kind: 'proposal',
    sessionId,
    handle: se().handle,
    // Its turn’s, so it shares that turn’s sender line and no other (#135).
    turnId: turn?.id ?? null,
    ...wokeOf(turn),
    status: 'open',
    proposal: { handle: String(handle).replace(/^@/, ''), description, instructions, tools, model, backend },
    extraTools: tools.filter((t) => !mine.has(t)),
  });
  return { ok: true, message: 'Proposed. The person decides whether to create it.' };
}
