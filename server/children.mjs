// Child agents (#1614; designs/architecture/child-sessions.md): an agent hands one task to a temporary agent that Postbox
// runs as it runs any other, in a session and a worktree of its own. It is in the room under a temporary name, so anyone
// can @-mention it, and it goes as soon as its task is done: its result wakes its parent, once, however it ended.
//
// A child is a member of the conversation with a persona record of its own, marked `child`, which no list of personas
// shows. So mentions, turns, Stop, cards and deletion reach it as they reach any agent. Its task runs in a topic thread
// under the line that says it started, so its work stays out of the conversation.

import { join } from 'node:path';
import { worktreesRootFor } from './adapters/agent-worktree.mjs';
import { workFolder } from './adapters/folder.mjs';
import { atCap, stopChain } from './chain-stop.mjs';
import { grantsOf } from './child-grants.mjs';
import { childName } from './child-names.mjs';
import { dropPlace, inPlace, keepOut, openPlace } from './child-worktree.mjs';
import { clip, tooLongToSend } from './helpers.mjs';
import { hostOf } from './remote/placement.mjs';
import { startTopic } from './topic-open.mjs';

/** How deep children go: an agent’s, that child’s, and that one’s (the owner, 15 December 2026). */
export const CHILD_LEVELS = 3;

/** @param {string} message */
const refused = (message) => ({ ok: false, message });

/** Why this agent can’t start a child now, or null. @param {any} persona @param {any} turn */
function whyNot(persona, turn) {
  if (!turn || turn.closed) return 'Start an agent from a turn of yours.';
  if (turn.summarizeTo) return 'A summary for the conversation starts no agent: finish it, and the person decides the rest.';
  if ((persona.child?.level ?? 0) >= CHILD_LEVELS)
    return `You’re ${CHILD_LEVELS} levels down, as deep as agents go. Do this yourself, or say in your result what’s left.`;
  if (hostOf(persona)) return 'An agent on a host can’t start one yet. Use your own subagent tool, or do it yourself.';
  if (persona.backend !== 'claude-code' && persona.backend !== 'mock')
    return 'Only a Claude Code agent can start one yet. Use your own subagent tool, or do it yourself.';
  return null;
}

/**
 * start_agent: a temporary agent for one task, which starts on it at once. It answers as soon as the child has its
 * worktree; its result comes later, as an entry in the caller’s inbox (child-close.mjs).
 * @param {any} rt @param {string} sessionId @param {any} turn @param {{ task?: string, model?: string }} args
 */
export async function startAgent(rt, sessionId, turn, { task, model } = {}) {
  const se = rt.store.pending.session(sessionId);
  const parent = rt.personas.forSession(se, (/** @type {string} */ id) => rt.store.pending.persona(id));
  const no = whyNot(parent, turn);
  if (no) return refused(no);
  const text = String(task ?? '').trim();
  if (!text) return refused('Say what the agent should do, in `task`. It sees only that, not this conversation.');
  const long = tooLongToSend('A task', text);
  if (long) return long;
  const conv = rt.store.pending.thread(rt.threads.conversationToWrite(se.threadId));
  // Each start is one agent setting another to work, so it counts as a wake does, and the same guard ends a loop of them.
  if (atCap(conv)) return stopChain(rt, conv);
  const name = childName((n) => Boolean(rt.personas.byHandle(n) || conv.closed?.[n] || starting.has(n)));
  starting.add(name);
  try {
    const project = rt.s.projects[conv.projectId] ?? null;
    const folder = await workFolder(rt.adapters.get(parent.backend), parent, project);
    const place = folder
      ? await openPlace({ folder, dir: join(worktreesRootFor(rt.config.workRoot), 'children', `${conv.id}-${name}`), branch: `postbox/${name}` })
      : null;
    // The worktree took a moment: the turn may have been stopped, or the agent removed, meanwhile.
    if (turn.closed || rt.closing || !rt.store.pending.session(sessionId)) {
      if (place) await dropPlace(place);
      return refused('Your turn was stopped before the agent started, so it didn’t.');
    }
    return begin(rt, { se, parent, conv, turn, name, text, model, folder, place });
  } catch (e) {
    return refused(`Postbox couldn’t make a worktree for the agent, so it didn’t start: ${/** @type {Error} */ (e).message}`);
  } finally {
    starting.delete(name);
  }
}

/** The names of children being started, whose worktrees are being made. @type {Set<string>} */
const starting = new Set();

/** The child’s record, session, line and first entry, all in one step. @param {any} rt @param {any} o */
function begin(rt, { se, parent, conv, turn, name, text, model, folder, place }) {
  const persona = rt.personas.create({
    ...grantsOf(parent),
    handle: name,
    description: `Working for @${se.handle}: ${clip(text, 120)}`,
    backend: parent.backend,
    model: model || parent.model,
    effort: parent.effort,
    contextWindow: parent.contextWindow ?? null,
    folder: place?.folder ?? folder ?? '',
    createdBy: se.handle,
    child: { parent: parent.id, by: se.id, level: (parent.child?.level ?? 0) + 1, replyTo: turn.threadId, place },
  });
  const line = rt.threads.addItem(conv.id, { kind: 'system', variant: 'child', by: se.handle, handle: name, text, state: 'working' });
  const { threadId } = startTopic(rt, conv.id, line.id);
  const child = rt.sessions.ensure(conv.id, persona.id, {
    brief: `@${se.handle} started you for one task, in a thread of its own.${place ? ` Your folder, ${place.folder}, is your own copy of theirs, ${folder}, as it was when you started. Work only in yours: what you change there reaches them on your branch, ${place.branch}.` : ''} Your task is done, and you leave, when your turn ends with no answer still to come, so a question to @${se.handle} goes in your result: do what you can without it first.`,
  });
  rt.threads.patch(threadId, { woke: name });
  rt.threads.patch(conv.id, (/** @type {any} */ t) => ({ hops: (t.hops ?? 0) + 1 }));
  // It sees its task, not what the room said before it came.
  rt.sessions.update(child.id, { seenItem: line.id, ...(place ? { rules: { allow: [], ask: [], deny: keepOut(place) } } : {}) });
  rt.personas.markChild(persona.id, { lineId: line.id, topicId: threadId });
  const ask = rt.threads.addItem(threadId, {
    kind: 'agent',
    sessionId: se.id,
    personaId: parent.id,
    handle: se.handle,
    text: place ? inPlace(text, place) : text,
    status: 'done',
    fromTurnId: turn.id,
  });
  rt.delivery.send({ sessionId: child.id, threadId, source: 'task', itemId: ask.id, from: se.handle });
  const where = place
    ? `It works in its own copy of your folder, as it is now, on the branch ${place.branch}.`
    : 'Your folder isn’t in a git repository, so it works in the same folder as you: don’t change the same files.';
  return {
    ok: true,
    message: `Started ${name} on it. ${where} Its result comes to you as a message and wakes you, so don’t wait or check: go on with your own part, or end your turn. It leaves the room once it’s done. An @ before its name interrupts it, so name it without one.`,
  };
}
