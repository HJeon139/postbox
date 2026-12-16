// Child agents (#1614; designs/architecture/child-sessions.md): an agent hands one task to a temporary agent that Postbox
// runs as it runs any other, in a session and a worktree of its own. It is in the room under a temporary name, so anyone
// can @-mention it, and it goes as soon as its task is done: its result wakes its parent, once, however it ended.
//
// A child is a member of the conversation with a persona record of its own, marked `child`, which no list of personas
// shows. So mentions, turns, Stop, cards and deletion reach it as they reach any agent. Its task runs in the thread of
// the message its parent started it from, with its siblings’, so their work stays out of the conversation.

import { dirname, join } from 'node:path';
import { worktreesRootFor } from './adapters/agent-worktree.mjs';
import { workFolder } from './adapters/folder.mjs';
import { atCap, stopChain } from './chain-stop.mjs';
import { grantsOf } from './child-grants.mjs';
import { cantRunOn, harnessName, runsOn } from './child-harness.mjs';
import { childName } from './child-names.mjs';
import { dropPlace, inPlace, keepOut, openPlace } from './child-worktree.mjs';
import { clip, tooLongToSend } from './helpers.mjs';
import { storeText } from './live-text.mjs';
import { hostOf } from './remote/placement.mjs';
import { replySegment } from './reply-segment.mjs';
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
  return null;
}

/**
 * start_agent: a temporary agent for one task, which starts on it at once. It answers as soon as the child has its
 * worktree; its result comes later, as an entry in the caller’s inbox (child-close.mjs).
 * @param {any} rt @param {string} sessionId @param {any} turn @param {{ task?: string, model?: string, harness?: string, here?: boolean }} args  here: in its parent’s folder
 *   itself, where what git ignores is too, such as installed packages
 */
export async function startAgent(rt, sessionId, turn, { task, model, harness, here } = {}) {
  const se = rt.store.pending.session(sessionId);
  const parent = rt.personas.forSession(se, (/** @type {string} */ id) => rt.store.pending.persona(id));
  const no = whyNot(parent, turn);
  if (no) return refused(no);
  const text = String(task ?? '').trim();
  if (!text) return refused('Say what the agent should do, in `task`. It sees only that, not this conversation.');
  const long = tooLongToSend('A task', text);
  if (long) return long;
  const backend = String(harness || parent.backend);
  const cant = cantRunOn(rt, backend, parent);
  if (cant) return refused(`No agent started. ${cant}`);
  const conv = rt.store.pending.thread(rt.threads.conversationToWrite(se.threadId));
  // Each start is one agent setting another to work, so it counts as a wake does, and the same guard ends a loop of them.
  if (atCap(conv)) return stopChain(rt, conv);
  const name = childName((n) => Boolean(rt.personas.byHandle(n) || conv.closed?.[n] || starting.has(n)));
  starting.add(name);
  try {
    const project = rt.s.projects[conv.projectId] ?? null;
    const folder = await workFolder(rt.adapters.get(parent.backend), parent, project);
    const place =
      folder && here !== true
        ? await openPlace({ folder, dir: join(worktreesRootFor(rt.config.workRoot), 'children', `${conv.id}-${name}`), branch: `postbox/${name}` })
        : null;
    // The worktree took a moment: the turn may have been stopped, or the agent removed, meanwhile.
    if (turn.closed || rt.closing || !rt.store.pending.session(sessionId)) {
      if (place) await dropPlace(place);
      return refused('Your turn was stopped before the agent started, so it didn’t.');
    }
    return begin(rt, { se, parent, conv, turn, name, text, model, backend, folder, place, here: here === true });
  } catch (e) {
    return refused(`Postbox couldn’t make a worktree for the agent, so it didn’t start: ${/** @type {Error} */ (e).message}`);
  } finally {
    starting.delete(name);
  }
}

/** The names of children being started, whose worktrees are being made. @type {Set<string>} */
const starting = new Set();

/**
 * The thread a child works in: that of the message its parent is writing, made for it if it has none, or the thread its
 * parent speaks in already, since a thread starts no other. @param {any} rt @param {any} turn  its parent’s @param {any} se  its parent
 * @param {string} conv @param {string} task @returns {string}
 */
function threadFor(rt, turn, se, conv, task) {
  if (rt.store.pending.thread(turn.threadId)?.kind === 'topic') return turn.threadId;
  // A turn in a side thread from before #372 has no message in the conversation, so the task is one.
  const posted = () =>
    rt.threads.addItem(conv, { kind: 'agent', sessionId: se.id, personaId: se.personaId, handle: se.handle, text: task, status: 'done', fromTurnId: turn.id })
      .id;
  const root = turn.threadId === conv ? (turn.lastSegment ?? replySegment(rt, turn, se)) : posted();
  // Named after the message, whose latest words may still be held (live-text.mjs), or after the task while it has none.
  storeText(rt, turn);
  const { threadId, created } = startTopic(rt, conv, root);
  if (created && !String(rt.store.pending.item(conv, root)?.text ?? '').trim()) rt.threads.patch(threadId, { title: clip(task.split('\n')[0], 60) });
  return threadId;
}

/** The child’s record, session, line and first entry, all in one step. @param {any} rt @param {any} o */
function begin(rt, { se, parent, conv, turn, name, text, model, backend, folder, place, here }) {
  // Antigravity runs one turn at a time in the folder it starts in, so one in its parent’s would keep its parent waiting.
  const startIn = !place && folder && backend === 'antigravity-cli' ? join(dirname(rt.config.workRoot), 'child-folders', `${conv.id}-${name}`) : null;
  const persona = rt.personas.create({
    ...grantsOf(parent),
    handle: name,
    description: `Working for @${se.handle}: ${clip(text, 120)}`,
    backend,
    ...runsOn(backend, parent, model),
    folder: place?.folder ?? startIn ?? folder ?? '',
    createdBy: se.handle,
    child: { parent: parent.id, by: se.id, level: (parent.child?.level ?? 0) + 1, replyTo: turn.threadId, place, startIn },
  });
  const threadId = threadFor(rt, turn, se, conv.id, text);
  const line = rt.threads.addItem(threadId, { kind: 'system', variant: 'child', by: se.handle, handle: name, text, state: 'working' });
  const inTheirs = folder
    ? ` You work in ${se.handle}’s own folder, ${folder}, beside it: change nothing there the task doesn’t name. Wait for what you run, and report what it said.${startIn ? ' Your commands start in another folder, so change to that one first.' : ''}`
    : '';
  const child = rt.sessions.ensure(conv.id, persona.id, {
    brief: `${se.handle} started you for one task, in the thread of the message it started you from.${place ? ` Your folder, ${place.folder}, is your own copy of theirs, ${folder}, as it was when you started. Work only in yours: what you change there reaches them on your branch, ${place.branch}. Leave it uncommitted: it’s committed for you as you leave.` : inTheirs} Your task is done, and you leave, when your turn ends with no answer still to come, so a question to ${se.handle} goes in your result: do what you can without it first. What you say last is your result, and reaches ${se.handle} by itself. An @ before its name wakes it at once, so write the name without one.`,
  });
  rt.threads.patch(conv.id, (/** @type {any} */ t) => ({ hops: (t.hops ?? 0) + 1 }));
  // It sees its task, not what the room or the thread said before it came.
  const seen = { seenItem: rt.store.pending.items(conv.id).at(-1)?.id ?? null, seenIn: { [threadId]: line.id } };
  rt.sessions.update(child.id, {
    ...seen,
    ...(startIn ? { addDirs: [folder] } : {}),
    ...(place ? { rules: { allow: [], ask: [], deny: keepOut(place) } } : {}),
  });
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
    : `${here ? 'It works in your folder' : 'Your folder isn’t in a git repository, so it works in it too'}, beside you: don’t change the same files.`;
  return {
    ok: true,
    message: `Started ${name} on it${backend === parent.backend ? '' : `, on ${harnessName(backend)}`}. ${where} Its result comes to you as a message and wakes you, so don’t wait or check: go on with your own part, or end your turn. It leaves the room once it’s done. An @ before its name interrupts it, so name it without one.`,
  };
}
