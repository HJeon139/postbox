// Child agents (#1614; designs/architecture/child-sessions.md): an agent hands one task to a temporary agent that Postbox
// runs as it runs any other, in a session and a worktree of its own. It is in the room under a temporary name, so anyone
// can @-mention it, and it goes as soon as its task is done: its result wakes its parent, once, however it ended.
//
// A child is a member of the conversation with a persona record of its own, marked `child`, which no list of personas
// shows. So mentions, turns, Stop, cards and deletion reach it as they reach any agent. Its task runs in the thread of
// the message its parent started it from, with its siblings’, so their work stays out of the conversation. Its parent
// may name where the work lives instead, with `thread` (#2575; homeOf).

import { hostsCopyRefusal, inHostsCopy } from './adapters/hosts-copy.mjs';
import { atCap, stopChain } from './chain-stop.mjs';
import { wrongArgs } from './child-args.mjs';
import { startBatch } from './child-batch.mjs';
import { codexHomeOf, codexTrustRefusal } from './child-codex-trust.mjs';
import { computerOf } from './child-computer.mjs';
import { copyOf } from './child-copy.mjs';
import { grantsOf, narrowed } from './child-grants.mjs';
import { fromPerson, handedOf, taskWith, toHand } from './child-handed.mjs';
import { cantRunOn, runsOn } from './child-harness.mjs';
import { cantUse } from './child-model.mjs';
import { childName } from './child-names.mjs';
import { childrenHere, dropAt, folderAt, moveTo, openAt } from './child-places.mjs';
import { atOnceFor, freeElsewhere, sendTask } from './child-queue.mjs';
import { quotaFirst } from './child-quota.mjs';
import { smallModel } from './child-small.mjs';
import { startFolder } from './child-start-folder.mjs';
import { startedAnswer } from './child-started.mjs';
import { endText } from './child-stay.mjs';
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
 * @param {any} rt @param {string} sessionId @param {any} turn @param {{ task?: string, tasks?: string[], model?: string, harness?: string, here?: boolean, message?: string, agent?: string, thread?: string, computer?: string, stay?: boolean }} args  here: in its parent’s folder
 *   itself, where what git ignores is too, such as installed packages; message: one that waits for its parent, to answer in its place;
 *   agent: a room agent, or itself, whose instructions, harness and model it starts with (child-copy.mjs)
 * @param {{ byPostbox?: boolean, batch?: { id: string, index: number, tasks: number } | null }} [by]  byPostbox: Postbox starts it for an agent that
 *   went on working (busy-handover.mjs), and may answer the person’s message, which still reaches the agent; batch: one of
 *   several started together, whose parent hears once (child-batch.mjs)
 */
export async function startAgent(rt, sessionId, turn, args = {}, { byPostbox = false, batch = null } = {}) {
  if (Array.isArray(args.tasks) && !batch)
    return startBatch(rt, sessionId, turn, args, (one, b) => startAgent(rt, sessionId, turn, one, { byPostbox, batch: b }));
  const { task, model, here, message } = args;
  const se = rt.store.pending.session(sessionId);
  const parent = rt.personas.forSession(se, (/** @type {string} */ id) => rt.store.pending.persona(id));
  const no = whyNot(parent, turn) ?? wrongArgs(args) ?? toHand(rt, sessionId, message, byPostbox).no;
  if (no) return refused(no);
  if (!byPostbox) turn.childStarted = Date.now(); // it acted on the note (busy-handover.mjs), while the start takes its time
  const text = String(task ?? '').trim();
  if (!text) return refused('Say what the agent should do, in `task`. It sees only that, not this conversation.');
  const long = tooLongToSend('A task', text);
  if (long) return long;
  const runs = /** @type {any} */ (await runsWith(rt, se, parent, args));
  if (runs.no) return refused(runs.no);
  const { backend, where, at } = runs;
  const conv = rt.store.pending.thread(rt.threads.conversationToWrite(se.threadId));
  // Each start is one agent setting another to work, so it counts as a wake does, and the same guard ends a loop of them.
  if (atCap(conv)) return stopChain(rt, conv);
  const home = homeOf(rt, turn, conv.id, args.thread, parent);
  if (home.no) return refused(home.no);
  const low = quotaFirst(rt, backend, at, { sessionId, turnId: turn.id, task: text });
  if (low) return refused(low);
  const name = childName((n) => Boolean(rt.personas.byHandle(n) || conv.closed?.[n] || starting.has(n)));
  starting.add(name);
  try {
    const project = rt.s.projects[conv.projectId] ?? null;
    const folder = await folderAt(rt, parent, project);
    const { place, back } =
      folder && here !== true ? await placeOn(rt, parent, where, { folder, name: `${conv.id}-${name}`, branch: `postbox/${name}` }) : NOWHERE;
    // The worktree took a moment: the turn may have been stopped, or the agent removed, meanwhile.
    const over = turn.closed || rt.closing || !rt.store.pending.session(sessionId);
    // Read again: the message may have been handed to another meanwhile, or taken back.
    const { entry, no: gone } = over ? { no: 'Your turn was stopped before the agent started, so it didn’t.' } : toHand(rt, sessionId, message, byPostbox);
    if (gone) {
      if (place) await dropAt(rt, parent, place, back, at);
      return refused(gone);
    }
    const o = { ...runs, entry, se, parent, conv, turn, home, name, text, model, folder, place, back, here: here === true, byPostbox, batch };
    return begin(rt, { ...o, stay: args.stay === true });
  } catch (e) {
    return refused(`Postbox couldn’t make a folder for the agent, so it didn’t start: ${/** @type {Error} */ (e).message}`);
  } finally {
    starting.delete(name);
  }
}

/** The names of children being started, whose worktrees are being made. @type {Set<string>} */
const starting = new Set();

/** A child with no worktree: in its parent’s folder, or in none. */
const NOWHERE = Object.freeze({ place: null, back: null });

/**
 * What a child runs with, and where: a copy of a room agent starts on its harness, model and effort, and may do what both
 * may (child-copy.mjs); `computer` puts it on another computer than its parent’s (child-computer.mjs), whose harnesses,
 * models and quota are then the ones asked about. @param {any} rt @param {any} se @param {any} parent @param {any} args
 */
async function runsWith(rt, se, parent, { agent, harness, model, computer, here }) {
  const copy = copyOf(rt, se, parent, agent);
  if (typeof copy === 'string') return { no: copy };
  const where = /** @type {any} */ (computerOf(rt, computer, parent));
  if (where.no) return { no: where.no };
  const { at, moved } = where;
  const like = copy ?? parent;
  const backend = String(harness || like.backend);
  const cant =
    (moved && here === true ? `Only your own computer has your folder, so \`here\` can’t go with \`computer\` ${where.name}.` : null) ??
    cantRunOn(rt, backend, copy ? { ...at, ...narrowed(parent, copy) } : at, moved ? where.name : null) ??
    (await cantUse(rt, backend, { ...like, remote: at.remote }, model)) ??
    hostsCopyRefusal({ backend, hostsCopy: inHostsCopy(parent, at) }) ??
    (inHostsCopy(parent, at) && backend === 'codex' ? await codexTrustRefusal({ codexHome: codexHomeOf(), children: childrenHere(rt) }) : null);
  if (cant) return { no: `No agent started. ${cant}` };
  const small = model === 'small' ? await smallModel(rt, backend, at) : null;
  return { copy, backend, where, at, small };
}

/**
 * The child’s worktree: on its parent’s computer as ever, or on another, with its parent’s folder moved there and `back`,
 * where its branch goes back to (child-move.mjs). @param {any} rt @param {any} parent @param {any} where @param {{ folder: string, name: string, branch: string }} o
 */
async function placeOn(rt, parent, where, o) {
  if (!where.moved) return { place: await openAt(rt, parent, o), back: null };
  return moveTo(rt, parent, where.at, o);
}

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
 * A child’s persona record: what it may do, what it runs with, where it works, and whose it is. @param {any} o
 * @returns {any}
 */
function recordOf({ entry, se, parent, copy, home, name, text, model, small, backend, folder, place, back, at, startIn, batch, stay }) {
  return {
    ...(copy ? narrowed(parent, copy) : grantsOf(parent)),
    handle: name,
    description: `${copy ? `A copy of @${copy.handle}, w` : 'W'}orking for @${se.handle}: ${clip(text, 120)}`,
    instructions: copy?.instructions ?? '',
    backend,
    ...runsOn(backend, copy ?? parent, model, small, copy && copy.id !== parent.id ? null : se.lastModel), // what this session ran, unless it copies another agent (#2493)
    folder: place?.folder ?? startIn ?? folder ?? '',
    remote: at.remote ?? null, // its own computer’s, which is its parent’s unless it names another (child-computer.mjs)
    createdBy: se.handle,
    child: {
      parent: parent.id,
      by: se.id,
      level: (parent.child?.level ?? 0) + 1,
      replyTo: home, // where its result wakes its parent, so the parent’s answer posts there too
      place,
      back, // where its branch goes back to, from another computer than its parent’s, or null (child-move.mjs)
      hostsCopy: inHostsCopy(parent, at), // here in a host’s copy, so its harness loads none of its setup (hosts-copy.mjs)
      startIn,
      copyOf: copy?.id ?? null,
      ...(entry ? { handed: handedOf(entry) } : {}),
      batch, // one of several started together, or null (child-batch.mjs)
      ...(stay ? { stay } : {}), // it stays after its result (child-stay.mjs)
    },
  };
}

/** The child’s record, session, line and first entry, all in one step. @param {any} rt @param {any} o */
function begin(
  rt,
  {
    entry,
    se,
    parent,
    copy,
    conv,
    turn,
    home: { id: home, named },
    name,
    text,
    model,
    small,
    backend,
    folder,
    place,
    back,
    at,
    where,
    here,
    byPostbox,
    batch,
    stay,
  },
) {
  const task = entry ? taskWith(rt, text, entry) : text;
  const startIn = !place && folder && !parent.remote && backend === 'antigravity-cli' ? startFolder(rt.config.workRoot, conv.id, name) : null;
  const record = recordOf({ entry, se, parent, copy, home, name, text, model, small, backend, folder, place, back, at, startIn, batch, stay });
  const persona = rt.personas.create(record, record.child);
  const threadId = entry && fromPerson(entry) ? entry.threadId : threadFor(rt, turn, se, conv.id, text, home, batch); // the person’s, where they wrote
  const line = rt.threads.addItem(threadId, { ...lineOf({ se, name, text, entry, byPostbox, copy }), batch });
  const inTheirs = folder
    ? ` You work in ${se.handle}’s own folder, ${folder}, beside it: change nothing there the task doesn’t name. Wait for what you run, and report what it said.${startIn ? ' Your commands start in another folder, so change to that one first.' : ''}`
    : '';
  const child = rt.sessions.ensure(conv.id, persona.id, {
    brief: `${se.handle} started you for one task, in the thread of the message it started you from. You can update its review blocks, unless you review them: settle their threads, and post revisions, though not who must approve them.${place ? ` Your folder, ${place.folder}, is your own copy of theirs, ${folder}, as it was when you started. Work only in yours: what you change there reaches them on your branch, ${place.branch}. Leave it uncommitted: it’s committed for you as you leave. What git ignores isn’t committed: as you leave, Postbox moves the files of it that ${se.handle}’s folder lacks to a folder it names to ${se.handle}. Publish a file the room should have, such as a report or a figure, with write_asset.` : inTheirs}${endText(se.handle, stay, Boolean(parent.child))}`,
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
    elsewhere: ahead === null ? '' : freeElsewhere(rt, parent, persona),
    computer: where.moved ? where.name : null,
    stay,
  });
}
