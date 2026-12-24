// Child agents (#1614; designs/architecture/child-sessions.md): an agent hands one task to a temporary agent that Postbox
// runs as it runs any other, in a session and a worktree of its own. It is in the room under a temporary name, so anyone
// can @-mention it, and it goes as soon as its task is done: its result wakes its parent, once, however it ended.
//
// A child is a member of the conversation with a persona record of its own, marked `child`, which no list of personas
// shows. So mentions, turns, Stop, cards and deletion reach it as they reach any agent. Its task runs in the thread of
// the message its parent started it from, with its siblings’, so their work stays out of the conversation. Its parent
// may name where the work lives instead, with `thread` (#2575; homeOf).

import { modelName } from '../shared/agent-facts.mjs';
import { atCap, stopChain } from './chain-stop.mjs';
import { wrongArgs } from './child-args.mjs';
import { goesText, startBatch } from './child-batch.mjs';
import { copyOf } from './child-copy.mjs';
import { children, grantsOf, narrowed } from './child-grants.mjs';
import { fromPerson, handedOf, taskWith, toHand } from './child-handed.mjs';
import { cantRunOn, harnessName, runsOn } from './child-harness.mjs';
import { cantUse } from './child-model.mjs';
import { childName } from './child-names.mjs';
import { dropAt, folderAt, openAt } from './child-places.mjs';
import { atOnceFor, sendTask } from './child-queue.mjs';
import { quotaFirst } from './child-quota.mjs';
import { smallModel } from './child-small.mjs';
import { startFolder } from './child-start-folder.mjs';
import { inPlace, keepOut } from './child-worktree.mjs';
import { clip, tooLongToSend } from './helpers.mjs';
import { storeText } from './live-text.mjs';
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
  return null;
}

/**
 * start_agent: a temporary agent for one task, which starts on it at once. It answers as soon as the child has its
 * worktree; its result comes later, as an entry in the caller’s inbox (child-close.mjs).
 * @param {any} rt @param {string} sessionId @param {any} turn @param {{ task?: string, tasks?: string[], model?: string, harness?: string, here?: boolean, message?: string, agent?: string, thread?: string }} args  here: in its parent’s folder
 *   itself, where what git ignores is too, such as installed packages; message: one that waits for its parent, to answer in its place;
 *   agent: a room agent, or itself, whose instructions, harness and model it starts with (child-copy.mjs)
 * @param {{ byPostbox?: boolean, batch?: { id: string, index: number, tasks: number } | null }} [by]  byPostbox: Postbox starts it for an agent that
 *   went on working (busy-handover.mjs), and may answer the person’s message, which still reaches the agent; batch: one of
 *   several started together, whose parent hears once (child-batch.mjs)
 */
export async function startAgent(rt, sessionId, turn, args = {}, { byPostbox = false, batch = null } = {}) {
  if (Array.isArray(args.tasks) && !batch)
    return startBatch(rt, sessionId, turn, args, (one, b) => startAgent(rt, sessionId, turn, one, { byPostbox, batch: b }));
  const { task, model, harness, here, message } = args;
  const se = rt.store.pending.session(sessionId);
  const parent = rt.personas.forSession(se, (/** @type {string} */ id) => rt.store.pending.persona(id));
  const no = whyNot(parent, turn) ?? wrongArgs(args) ?? toHand(rt, sessionId, message, byPostbox).no;
  if (no) return refused(no);
  if (!byPostbox) turn.childStarted = Date.now(); // it acted on the note (busy-handover.mjs), while the start takes its time
  const text = String(task ?? '').trim();
  if (!text) return refused('Say what the agent should do, in `task`. It sees only that, not this conversation.');
  const long = tooLongToSend('A task', text);
  if (long) return long;
  // A copy of a room agent starts on its harness, model and effort, and may do what both may (child-copy.mjs).
  const copy = copyOf(rt, se, parent, args.agent);
  if (typeof copy === 'string') return refused(copy);
  const like = copy ?? parent;
  const backend = String(harness || like.backend);
  const cant = cantRunOn(rt, backend, copy ? { ...parent, ...narrowed(parent, copy) } : parent) ?? (await cantUse(rt, backend, like, model));
  if (cant) return refused(`No agent started. ${cant}`);
  const small = model === 'small' ? await smallModel(rt, backend, parent) : null;
  const conv = rt.store.pending.thread(rt.threads.conversationToWrite(se.threadId));
  // Each start is one agent setting another to work, so it counts as a wake does, and the same guard ends a loop of them.
  if (atCap(conv)) return stopChain(rt, conv);
  const home = homeOf(rt, turn, conv.id, args.thread, parent);
  if (home.no) return refused(home.no);
  const low = quotaFirst(rt, backend, parent, { sessionId, turnId: turn.id, task: text });
  if (low) return refused(low);
  const name = childName((n) => Boolean(rt.personas.byHandle(n) || conv.closed?.[n] || starting.has(n)));
  starting.add(name);
  try {
    const project = rt.s.projects[conv.projectId] ?? null;
    const folder = await folderAt(rt, parent, project);
    const place = folder && here !== true ? await openAt(rt, parent, { folder, name: `${conv.id}-${name}`, branch: `postbox/${name}` }) : null;
    // The worktree took a moment: the turn may have been stopped, or the agent removed, meanwhile.
    const over = turn.closed || rt.closing || !rt.store.pending.session(sessionId);
    // Read again: the message may have been handed to another meanwhile, or taken back.
    const { entry, no: gone } = over ? { no: 'Your turn was stopped before the agent started, so it didn’t.' } : toHand(rt, sessionId, message, byPostbox);
    if (gone) {
      if (place) await dropAt(rt, parent, place);
      return refused(gone);
    }
    const o = { entry, se, parent, copy, conv, turn, home, name, text, model, small, backend, folder, place, here: here === true, byPostbox, batch };
    return begin(rt, o);
  } catch (e) {
    return refused(`Postbox couldn’t make a folder for the agent, so it didn’t start: ${/** @type {Error} */ (e).message}`);
  } finally {
    starting.delete(name);
  }
}

/** The names of children being started, whose worktrees are being made. @type {Set<string>} */
const starting = new Set();

/**
 * Where a start’s work lives (#2575): where its parent was woken, unless `thread` names the conversation (main) or one of
 * its topic threads. An agent woken in a topic thread about something else put its other job’s helpers there, and their
 * reports, so that topic thread filled with another job’s news. A temporary agent names none: its helpers work in its own
 * topic thread, where its last words are read as its result (child-close.mjs, lastWords), so a helper’s elsewhere would
 * take its answer, and its parent would hear the wrong words. @param {any} rt @param {any} turn @param {string} conv
 * @param {unknown} thread @param {any} parent  the agent starting it
 * @returns {{ id: string, named: boolean, no?: undefined } | { id?: undefined, named?: undefined, no: string }}
 */
function homeOf(rt, turn, conv, thread, parent) {
  if (thread == null || thread === '') return { id: turn.threadId, named: false };
  if (parent.child) return { no: 'No agent started. A temporary agent’s helpers work in its own topic thread, so leave out `thread`.' };
  if (thread === 'main') return { id: conv, named: true };
  const t = rt.store.pending.thread(String(thread));
  if (t?.kind === 'topic' && t.parentId === conv) return { id: t.id, named: true };
  return { no: `No agent started. \`thread\` is main, for the conversation, or the id (th_…) of one of its topic threads, not “${clip(String(thread), 40)}”.` };
}

/**
 * The thread a child works in: its home if that’s a topic thread; else that of the message its parent is writing, made
 * for it if it has none, since a thread starts no other. @param {any} rt @param {any} turn  its parent’s @param {any} se  its parent
 * @param {string} conv @param {string} task @param {string} home  where its work lives (homeOf)
 * @param {{ id: string } | null} batch  one of several started together (child-batch.mjs) @returns {string}
 */
function threadFor(rt, turn, se, conv, task, home, batch) {
  if (rt.store.pending.thread(home)?.kind === 'topic') return home;
  // Its parent speaks elsewhere (a topic thread, or a side thread from before #372), so it has no message in the
  // conversation: the task is one. A batch’s share the first’s; separate starts are separate jobs, each under its own.
  const posted = () =>
    rt.threads.addItem(conv, { kind: 'agent', sessionId: se.id, personaId: se.personaId, handle: se.handle, text: task, status: 'done', fromTurnId: turn.id })
      .id;
  const ownPost = () => {
    if (!batch) return posted();
    turn.postedFor ??= {};
    turn.postedFor[batch.id] ??= posted();
    return turn.postedFor[batch.id];
  };
  const root = turn.threadId === conv ? (turn.lastSegment ?? replySegment(rt, turn, se)) : ownPost();
  // Named after the message, whose latest words may still be held (live-text.mjs), or after the task while it has none.
  storeText(rt, turn);
  const { threadId, created } = startTopic(rt, conv, root);
  if (created && !String(rt.store.pending.item(conv, root)?.text ?? '').trim()) rt.threads.patch(threadId, { title: clip(task.split('\n')[0], 60) });
  return threadId;
}

/**
 * The other children an agent has at work, for the answer to a start, or ''. Nothing reminded one of them: in a room on 16
 * December 2026, an agent started ten in seven minutes for the same two commands, one for each new commit, and ended none of
 * those whose commit it had replaced. @param {any} rt @param {string} by  its session @param {string} started  the new one’s
 */
function alsoAtWork(rt, by, started) {
  const others = children(rt).flatMap(({ se, persona }) =>
    persona.child.by === by && se.id !== started && !rt.delivery.leaving.has(se.id) ? [se.handle] : [],
  );
  return others.length ? ` Also at work for you: ${others.join(', ')}. End one whose work is out of date with stop_agent.` : '';
}

/**
 * The line that says who started the child: Postbox, when it answers for an agent that went on working, whose name it
 * mustn’t put to what it didn’t say, and whose copy it is, if it is one.
 * @param {{ se: any, name: string, text: string, entry: any, byPostbox?: boolean, copy?: any }} o
 */
function lineOf({ se, name, text, entry, byPostbox, copy }) {
  const line = { kind: 'system', variant: 'child', handle: name, state: 'working', copyOf: copy?.handle ?? null };
  if (!byPostbox) return { ...line, by: se.handle, text };
  const who = entry && fromPerson(entry) ? 'the person' : (entry?.from ?? 'a teammate');
  return { ...line, by: 'Postbox', text: `Answering ${who} for ${se.handle}, while it works` };
}

/**
 * The child’s task: its parent’s message in the thread, or, when Postbox started it, given to the child alone, since its
 * parent never wrote it and the message it answers is already there. Returns the entry to send (child-queue.mjs).
 * @param {any} rt @param {any} o
 */
function taskOf(rt, { se, parent, turn, threadId, task, byPostbox }) {
  if (byPostbox) return { threadId, text: task, from: 'Postbox' };
  const ask = rt.threads.addItem(threadId, {
    kind: 'agent',
    sessionId: se.id,
    personaId: parent.id,
    handle: se.handle,
    text: task,
    status: 'done',
    fromTurnId: turn.id,
  });
  return { threadId, itemId: ask.id, from: se.handle };
}

/**
 * That a child waits for a place, and behind how many (child-queue.mjs), or ''. @param {number | null} ahead
 * @param {number} atOnce  the most at once on its computer
 */
const waitsText = (ahead, atOnce) =>
  ahead === null
    ? ''
    : ` It starts once a place frees: ${atOnce} temporary agents are at work on that computer, the most at once${ahead ? `, and ${ahead} more wait before it` : ''}.`;

/**
 * A child’s persona record: what it may do, what it runs with, where it works, and whose it is. @param {any} o
 * @returns {any}
 */
function recordOf({ entry, se, parent, copy, home, name, text, model, small, backend, folder, place, startIn, batch }) {
  return {
    ...(copy ? narrowed(parent, copy) : grantsOf(parent)),
    handle: name,
    description: `${copy ? `A copy of @${copy.handle}, w` : 'W'}orking for @${se.handle}: ${clip(text, 120)}`,
    instructions: copy?.instructions ?? '',
    backend,
    ...runsOn(backend, copy ?? parent, model, small, copy && copy.id !== parent.id ? null : se.lastModel), // what this session ran, unless it copies another agent (#2493)
    folder: place?.folder ?? startIn ?? folder ?? '',
    remote: parent.remote ?? null,
    createdBy: se.handle,
    child: {
      parent: parent.id,
      by: se.id,
      level: (parent.child?.level ?? 0) + 1,
      replyTo: home, // where its result wakes its parent, so the parent’s answer posts there too
      place,
      startIn,
      copyOf: copy?.id ?? null,
      ...(entry ? { handed: handedOf(entry) } : {}),
      batch, // one of several started together, or null (child-batch.mjs)
    },
  };
}

/** The child’s record, session, line and first entry, all in one step. @param {any} rt @param {any} o */
function begin(
  rt,
  { entry, se, parent, copy, conv, turn, home: { id: home, named }, name, text, model, small, backend, folder, place, here, byPostbox, batch },
) {
  const task = entry ? taskWith(rt, text, entry) : text;
  const startIn = !place && folder && !parent.remote && backend === 'antigravity-cli' ? startFolder(rt.config.workRoot, conv.id, name) : null;
  const record = recordOf({ entry, se, parent, copy, home, name, text, model, small, backend, folder, place, startIn, batch });
  const persona = rt.personas.create(record, record.child);
  const threadId = entry && fromPerson(entry) ? entry.threadId : threadFor(rt, turn, se, conv.id, text, home, batch); // the person’s, where they wrote
  const line = rt.threads.addItem(threadId, { ...lineOf({ se, name, text, entry, byPostbox, copy }), batch });
  const inTheirs = folder
    ? ` You work in ${se.handle}’s own folder, ${folder}, beside it: change nothing there the task doesn’t name. Wait for what you run, and report what it said.${startIn ? ' Your commands start in another folder, so change to that one first.' : ''}`
    : '';
  const child = rt.sessions.ensure(conv.id, persona.id, {
    brief: `${se.handle} started you for one task, in the thread of the message it started you from. You can update its review blocks, unless you review them: settle their threads, and post revisions, though not who must approve them.${place ? ` Your folder, ${place.folder}, is your own copy of theirs, ${folder}, as it was when you started. Work only in yours: what you change there reaches them on your branch, ${place.branch}. Leave it uncommitted: it’s committed for you as you leave.` : inTheirs} Your task is done, and you leave, when your turn ends with no answer still to come, so a question to ${se.handle} goes in your result: do what you can without it first. What you say last is your result, and reaches ${se.handle} by itself. Don’t address ${se.handle} or begin with its name: an @ before it wakes ${se.handle} at once, and again for your result.`,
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
  const ahead = sendTask(rt, child, persona, taskOf(rt, { se, parent, turn, threadId, task: place ? inPlace(task, place) : task, byPostbox }), byPostbox);
  if (entry && !fromPerson(entry)) rt.delivery.deliveredNow([entry]); // the child’s now, so it starts no turn of its parent’s
  const goes = named ? { threadId, main: home === conv.id } : null;
  return startedAnswer(rt, {
    name,
    backend,
    model: persona.model,
    place,
    here,
    entry,
    se,
    child,
    batch,
    threadId,
    home,
    goes,
    ahead,
    atOnce: atOnceFor(rt, persona),
  });
}

/**
 * What start_agent answers: the child’s name, where it runs and works, and where its result goes. One of a batch gives its
 * parts, which the batch’s answer puts together for all of them (child-batch.mjs). @param {any} rt @param {any} o
 */
function startedAnswer(rt, { name, backend, model, place, here, entry, se, child, batch, threadId, home, goes, ahead, atOnce }) {
  const on = `, on ${harnessName(backend)} with ${modelName(backend, model)}`;
  if (batch) return { ok: true, message: '', name, on, place, here, waits: ahead !== null, atOnce, topicId: threadId, replyTo: home, goes };
  const where = place
    ? `It works in its own copy of your folder, as it is now, on the branch ${place.branch}.${place.without ? ` The copy leaves out what is a repository of its own: ${place.without.join(', ')}.` : ''}`
    : `${here ? 'It works in your folder' : 'Your folder isn’t in a git repository, so it works in it too'}, beside you: don’t change the same files.`;
  return {
    ok: true,
    message: `Started ${name} on it${on}.${goesText(goes, 'It works', 'its')} ${where} ${entry ? `Its answer goes to ${fromPerson(entry) ? 'the person' : entry.from}, not to you, unless it changes files or fails. Don’t wait or check` : 'Its result comes to you as a message and wakes you, so don’t wait or check'}: go on with your own part, or end your turn. It leaves the room once it’s done. An @ before its name interrupts it, so name it without one.${waitsText(ahead, atOnce)}${alsoAtWork(rt, se.id, child.id)}`,
  };
}
