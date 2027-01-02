// Starting an agent's turn: deliver waits behind a turn, an exit or a held commit, builds the turn's message and its
// record, marks the session at work, and runs the adapter; retry delivers a failed reply's message again. Turns
// (server/turn-service.mjs) calls each, Runtime keeps `retry`, and each exported function here takes the runtime first.

import { attachedFiles } from './adapters/attached-files.mjs';
import { workFolder } from './adapters/folder.mjs';
import { toolsDownNote } from './adapters/tools-down.mjs';
import { withCardPictures } from './card-pictures.mjs';
import { heldSession } from './held-session.mjs';
import { answeredAlready, httpError, retiredError } from './helpers.mjs';
import { enters, mayUse, putBack, refusedAtWrite, stopUntilWritten, writeInto } from './live-admit.mjs';
import { afterTurnIn, liveHooks, noteLastReply, waitingOnProcess } from './live-process.mjs';
import { withAttachedPictures, withOpenedPictures } from './message-pictures.mjs';
import { joinProcess } from './prompt-asker.mjs';
import { refuseUnregistered } from './remote/placement.mjs';
import { picturesDue, withTurnPictures } from './review-pictures.mjs';
import { isRereview, withItsThreads } from './review-rereview.mjs';
import { clockTurn } from './run-clock.mjs';
import { holdForClock, refuseWhileHeld } from './run-clock-held.mjs';
import { prepareScheduledRetry } from './scheduled-wakes.mjs';
import { newId } from './store.mjs';
import { heldTurn, saveBackendState } from './store-outage.mjs';
import { notUrgent } from './subagent-end.mjs';
import { withToolsChanged } from './tools-changed.mjs';
import { arrival } from './turn-batch.mjs';
import { adapterContext } from './turn-context.mjs';
import { endTurn } from './turn-finish.mjs';
import { askedAgain } from './turn-marks.mjs';
import { atWork, newTurn } from './turn-new.mjs';
import { turnExited } from './turn-stop.mjs';
import { inputOf, withEntries } from './turns.mjs';
import { waitingText } from './waiting-list.mjs';

/**
 * Runs one agent turn through its adapter.
 * threadId: where the turn speaks, when that isn’t the session’s own thread: a conversation session answers in a side
 * thread (#110), so one persona has one memory per conversation.
 * @param {any} rt  the runtime
 * @param {string} sessionId @param {any} message
 * @param {{ summarizeTo?: string|null, threadId?: string|null }} [opts]
 */
export function deliver(rt, sessionId, message, { summarizeTo = null, threadId = null } = {}) {
  // A session just made behind a held commit: its turn starts once it's published (#796's class in sessions).
  if (heldSession(rt, sessionId, () => rt.turnService.run(sessionId, message, { summarizeTo, threadId }))) return;
  const se = rt.store.pending.session(sessionId) ?? rt.session(sessionId); // a summary's or a notice's write held (#506)
  if (se.retiredFork) throw retiredError(se);
  // With run clocks on (server/run-clock-install.mjs), a paused or expired clock starts no turn of its agent, and what
  // came another way than its inbox waits for the resume (server/run-clock.mjs). A host turn attached again after a
  // restart starts, to be stopped once its remote turn is made (runTurn): it may be working on its host.
  const held = rt.runClock?.holds(sessionId) ?? false;
  if (held && typeof message.attach !== 'string') return holdForClock(rt, sessionId, { message, summarizeTo, threadId });
  message = prepareScheduledRetry(rt, message, se.threadId);
  // As it was asked, for Retry (askedOf).
  const asked = { message, summarizeTo, threadId };
  // The store can’t be written: the turn starts once it can (ST-3).
  if (heldTurn(rt, sessionId, () => rt.turnService.run(sessionId, asked.message, { summarizeTo, threadId }), message)) return;
  if (waitsBehind(rt, sessionId, message, { summarizeTo, threadId })) return;
  const where = threadId && threadId !== se.threadId && rt.store.pending.thread(threadId) ? threadId : se.threadId;
  rt.apps.answerDelivered(where, message);
  // A skill or command (#67) is the whole prompt, since Claude Code runs it only when the prompt starts with /name:
  // the context below waits for the agent’s next turn instead. So does a remote turn attached again after a restart
  // (#120, message.attach): it sends the agent nothing, and replays what the host has.
  const slash = message.slash === true || typeof message.attach === 'string';
  // The agent’s waiting entries in this thread come with it (turns.mjs), and Retry sends them again with it.
  if (!slash && !summarizeTo) asked.message = message = withEntries(rt, sessionId, where, message);
  // Postbox’s own marks (the turn’s chosen id, and how it takes entries) stay with Postbox, not the agent’s message.
  const { turnId, fromEntries: _taken, entriesWait: _waits, ...asSent } = message;
  // What the agent is sent, and what it took from the session, which a turn that never reaches the agent gives back
  // (store-outage.mjs, takenBack): the tools-down note (#1171), the notices, the folded lint (#1904), the tools’ hash.
  const { toolsDownTaken, contextTaken, lintTaken, toolsSeenTaken, ...built } = turnMessage(rt, se, asSent, where, slash);
  message = built;
  const persona = rt.persona(se.personaId);
  const adapter = rt.placement.registeredAdapter(persona);
  const turn = newTurn(se, { ...message, turnId }, persona, { where, slash, summarizeTo, asked });
  if (held) turn.clockStops = true;
  // A result that came back is the turn’s to report on, so an ending reaction doesn’t end it first (#2517, ending-reaction.mjs).
  if (message.ofResult) turn.untold = true;
  tookFrom(turn, { toolsDownTaken, contextTaken, lintTaken, toolsSeenTaken });
  rt.running.begin(turn);
  // A persona on a remote host (#120): the turn is remote from here on (server/remote/turns.mjs).
  const hostId = adapter ? rt.placement.hostOf(persona) : null;
  if (hostId) rt.remote.begin(turn, hostId, adapter);
  else rt.remote?.leaveMoved(se.id);
  // The work ledger (#132) follows the turn’s tool calls. A change outside the project’s folder and the agent’s is
  // flagged; the adapter knows the agent’s folder. A remote agent’s folder is on its host, never made here.
  const project = rt.s.projects[rt.s.threads[se.threadId]?.projectId] ?? null;
  rt.ledger.startTurn(turn, {
    se,
    folder: hostId ? null : workFolder(adapter, persona, project),
    projectFolder: project?.folder ?? null,
  });
  atWork(rt, se, turn);
  runTurn(rt, se, turn, rt.runClock ? clockTurn(rt, se.id, turn.id, message) : message, { adapter, persona, hostId });
}

/**
 * A turn already running, or a stopped one still exiting, takes the message to start after it; while Postbox shuts
 * down, none starts. True when the message waits, or goes nowhere, instead of starting a turn now.
 * @param {any} rt @param {string} sessionId @param {any} message
 * @param {{ summarizeTo: string|null, threadId: string|null }} opts
 */
function waitsBehind(rt, sessionId, message, { summarizeTo, threadId }) {
  if (rt.turns.has(sessionId)) {
    // Agent-to-agent messages and events wait for the current turn to end.
    const t = rt.turns.get(sessionId);
    t.pending.push({ message: { ...message, at: message.at ?? Date.now(), seq: message.seq ?? arrival() }, summarizeTo, threadId });
    return true;
  }
  // A stopped turn’s process is still exiting: the next turn waits for it, so a session never runs two (#126). An answer
  // held here isn’t read yet: it’s read when the turn it starts begins.
  const exiting = rt.exiting.get(sessionId);
  if (exiting) {
    exiting.held.push({ message: { ...message, at: message.at ?? Date.now(), seq: message.seq ?? arrival() }, summarizeTo, threadId });
    return true;
  }
  // A live process that outlived its turn: the message enters it if a process started for it now would be the same one
  // (live-admit.mjs, 2b); otherwise its turn waits for the exit, or for a job’s report owed (live-process.mjs).
  const live = rt.running.executionOf(sessionId);
  if (live && !enters(rt, rt.store.pending.session(sessionId) ?? rt.s.sessions[sessionId], live, message, { summarizeTo })) {
    live.held.push({ message: { ...message, at: message.at ?? Date.now(), seq: message.seq ?? arrival() }, summarizeTo, threadId });
    waitingOnProcess(rt, sessionId, live); // a message waits on it now, so the agent reads as waiting (live-process.mjs)
    return true;
  }
  // Shutting down: a new CLI would outlive Postbox. A message you sent waits in the queue (turnExited).
  return Boolean(rt.closing);
}

/**
 * Takes out of the live turn’s queue the messages `carries` picks, which no longer wait for it: update_block’s refusal
 * gave the agent the answer one held (#1810). Beside waitsBehind, which fills it: only Turns writes a turn’s queue
 * (designs/architecture/services.md, “Running”). Returns what it took.
 * @param {any} rt @param {string} sessionId @param {(message: any) => boolean} carries
 */
export function takeQueued(rt, sessionId, carries) {
  const pending = rt.running.turnOf(sessionId)?.pending ?? [];
  const taken = pending.filter((/** @type {any} */ p) => carries(p.message));
  if (taken.length) pending.splice(0, pending.length, ...pending.filter((/** @type {any} */ p) => !taken.includes(p)));
  return taken;
}

/**
 * Keeps on the turn what it took from its session, which takenBack (store-outage.mjs) gives back if it never reaches
 * its agent.
 * @param {any} turn @param {{ toolsDownTaken?: any, contextTaken?: any[], lintTaken?: any[], toolsSeenTaken?: any }} took
 */
function tookFrom(turn, took) {
  turn.toolsDownTaken = took.toolsDownTaken ?? null;
  turn.contextTaken = took.contextTaken ?? [];
  turn.lintTaken = took.lintTaken ?? [];
  turn.toolsSeenTaken = took.toolsSeenTaken ?? null;
}

/**
 * The message as the turn reads it: a pointer for a mention it already read, Postbox’s waiting notices, a note that
 * its tools didn’t load, the lint it owes, and its thread’s context.
 * @param {any} rt @param {any} se @param {any} message @param {string} where @param {boolean} slash
 */
function turnMessage(rt, se, message, where, slash) {
  const sessionId = se.id;
  // A plain batch is given turn-input.mjs’s text, built now, with the room’s tail in it, so no catch-up follows (#1427).
  const input = message.kind === 'input';
  if (input) {
    // What else it carries (a Retry’s `woken` and `retry`) stays; its entries and plain parts are on what was asked.
    const { entries: _entries, messages: _parts, ...carried } = message;
    message = { ...carried, ...inputOf(rt, se, message, where) };
  }
  // Postbox’s notices that waited for this agent’s next turn (tellAgent: what became of its earlier messages) lead the
  // background; the brief isn’t context, it goes with the room’s facts (turnFacts).
  if (se.context?.length && !slash) {
    // Not an urgent note to stop a subagent (#229): its turn ended, and the subagent with it.
    const told = notUrgent(se.context);
    message = { ...message, context: [...told, ...(message.context ?? [])], contextTaken: told };
    rt.sessions.update(sessionId, (now) => ({ context: (now.context ?? []).filter((/** @type {string} */ x) => !se.context.includes(x)) })); // only what it read
  }
  // Postbox’s tools didn’t load last turn: told once, whatever the backend, and given back by a turn that never ran
  // (tools-down.mjs).
  const down = toolsDownNote(se, message);
  if (down) {
    message = { ...message, context: [down, ...(message.context ?? [])], toolsDownTaken: se.backendState.postboxToolsDown };
    saveBackendState(rt, sessionId, { postboxToolsDown: null });
  }
  // Postbox’s tools changed since the session last saw them, as after an upgrade: it loads them again, in its backend’s
  // way (tools-changed.mjs).
  const reload = rt.placement.registeredAdapter(rt.persona(se.personaId))?.toolsReload;
  if (!slash) message = withToolsChanged(se, message, reload, (patch) => saveBackendState(rt, sessionId, patch));
  // Problems the checks found in its last replies that no lint turn has taken yet come with this turn instead, as
  // message.lint: fixes it owes, placed with the request rather than in the background. Undefined terms alone wait for
  // a turn in their own thread, whose glossary define_term writes (#2519).
  if (message.kind !== 'lint' && !slash) message = rt.checks.foldLint(sessionId, where, message);
  // What else waits for it, last (#2417).
  const queue = slash ? '' : waitingText(rt, rt.store.pending.session(sessionId) ?? se);
  if (queue) message = { ...message, context: [...(message.context ?? []), queue] };
  if (input) return message;
  // A topic or side thread’s request leads; its room catch-up is background. A room turn keeps the existing order. What
  // still waits for the agent as an entry stays out of it, the person’s messages and agents’ mentions alike: each is
  // given in its own turn, whole, so a summary never gives it first (#484), as inputOf leaves them out of a tail.
  const waiting = rt.delivery
    .waiting(sessionId)
    .map((/** @type {any} */ e) => e.itemId)
    .filter(Boolean);
  return rt.memory.turnContext(rt.store.pending.session(sessionId) ?? rt.s.sessions[sessionId], where, message, slash, waiting);
}

/**
 * The plain message a turn answers, for Postbox’s own scripted backend (the mock), which picks its script by a message’s
 * kind, sender and words where a model reads the prompt: an input’s batch as it was asked, with the input’s text and
 * what rode with it as its context (#1427); any other message as it is. @param {any} turn @param {any} message
 */
function plainOf(turn, message) {
  const asked = turn.asked?.message;
  if (message.kind !== 'input' || !asked?.as) return message;
  return { ...asked, kind: asked.as.kind, context: [message.text, ...(message.context ?? [])] };
}

/** A Re-review with its threads, read from the review’s journal, a retried one’s again. A Stop meanwhile ends the turn. @param {any} rt @param {any} se @param {any} turn @param {any} message */
async function readAgain(rt, se, turn, message) {
  const given = await withItsThreads(rt, se, turn.threadId, message);
  turn.abort.signal.throwIfAborted();
  return given;
}

/**
 * The files a turn here lets its agent read: those attached to its message (#1307), where turn-context.mjs’s pathOf
 * finds them. The pictures of the reviews that ask it join them once their copies are checked (withTurnPictures, #2581).
 * @param {any} rt @param {any} turn @param {any} message
 */
const readsOf = (rt, turn, message) => attachedFiles(message, (/** @type {any} */ a) => rt.assets.attachmentPath(turn.threadId, a));

/**
 * The live process the turn runs in, if any, which it joins now: the session’s idle one it’s written into (`into`), or
 * one it opens. `early` is its Stop until the write (stopUntilWritten).
 * @param {any} rt @param {any} se @param {any} turn @param {any} message @param {{ adapter: any, hostId: string|null }} how
 */
function processOf(rt, se, turn, message, { adapter, hostId }) {
  // A process that can outlive its turn holds the token, and the turn holds the process’s, before anything reads it for
  // the turn’s MCP URL (designs/508/1975-live-process.md).
  // A message admitted into the session’s idle live process runs there (live-admit.mjs); any other opens its own.
  // Only a message the process may take, by the rule enters() reads too (mayUse): one that slipped past goes back, never
  // taken, rather than reaching a process it can’t use.
  const live = rt.running.executionOf(se.id);
  const into = live && mayUse(rt, se, live, turn.asked?.message ?? message, { summarizeTo: turn.summarizeTo ?? null }) ? live : undefined;
  const execution = into ?? (!live && !hostId && adapter?.capabilities?.liveProcess ? rt.running.openExecution(se.id, adapter.name) : undefined);
  if (execution) {
    turn.token = execution.token;
    joinProcess(turn, execution);
  }
  // A Stop before the write, as its pictures are read, reaches the process it joined (#2819).
  const early = into ? stopUntilWritten(rt, se.id, into, turn.abort.signal) : undefined;
  return { live, into, execution, early };
}

/**
 * The adapter runs the turn; it ends through endTurn, and its exit lets the session’s next turn start.
 * @param {any} rt @param {any} se @param {any} turn @param {any} message
 * @param {{ adapter: any, persona: any, hostId: string|null }} how
 */
function runTurn(rt, se, turn, message, { adapter, persona, hostId }) {
  const { live, into, execution, early } = processOf(rt, se, turn, message, { adapter, hostId });
  rt.bus.emit('turn.started', { turn, backend: persona.backend, hostId });
  // With the turn’s last raw lines, which each adapter’s recorder keeps (recorderFor), for an empty reply (#485).
  // And the files its agent may read (readsOf): a host turn reads its own copies of them.
  const base = adapterContext(rt, se, turn);
  const ctx = Object.assign(base, { rawTail: turn.rawTail, readFiles: hostId ? [] : readsOf(rt, turn, message), plain: plainOf(turn, message) });
  if (execution) ctx.live = liveHooks(rt, turn, execution, { adapter, persona });
  // A remote turn has its host’s welcome, its host turn and the conversation’s snapshot before the adapter starts.
  const run = Promise.resolve().then(async () => {
    if (!adapter) refuseUnregistered(se, persona);
    if (!hostId) rt.placement.refuseHere(se, persona);
    if (isRereview(message)) ctx.plain = plainOf(turn, (message = await readAgain(rt, se, turn, message)));
    const attached = withAttachedPictures(rt, turn, message, ctx.pathOf, { adapter, hostId });
    if (attached !== message) message = await attached;
    if (picturesDue(rt, se, turn, message, hostId)) message = await withTurnPictures(rt, se, turn, message, ctx, { adapter, hostId, live: Boolean(into) });
    const opened = withOpenedPictures(rt, turn, message, ctx.pathOf, { adapter, hostId });
    if (opened !== message) message = await opened;
    const cards = withCardPictures(rt, se, turn, message, { adapter, hostId });
    if (cards !== message) message = await cards;
    const sent = hostId ? await rt.remote.prepare(turn, ctx, message) : message;
    // A host turn attached again while its run clock holds the agent: stopped once the adapter follows it, so the stop
    // names its host turn and goes to the host, and the clock hears when the host confirms it (#1526).
    if (turn.clockStops) queueMicrotask(() => rt.runClock?.stopHeld(turn));
    if (live && !into) throw refusedAtWrite(live);
    if (into) return writeInto(into, rt.s.sessions[turn.sessionId], sent, ctx, early);
    const run = adapter.deliver(rt.s.sessions[turn.sessionId], sent, ctx);
    return hostId ? rt.remote.withCalls(se.id, run) : run;
  });
  // The process’s record goes as its run settles, before endTurn, whose end may start the session’s next turn at once
  // (takePending), with a process of its own: these two handlers run in the order they’re added. A process that outlived
  // the turn goes at its own exit instead (live-process.mjs), and the turn has exited only then.
  const gone = () => (execution?.outlived ? execution.gone : rt.running.closeExecution(turn.sessionId, execution));
  turn.exited = run.then(gone, gone);
  const ended = (/** @type {any} */ err) => {
    // A message its live process never took goes back to where it waited (live-admit.mjs, putBack), and the turn ends
    // as a stop does, with no failure to show. Not a stopped one, whoever stopped it (the person, shutdown, the run clock,
    // a store outage): its stop settled it, and a turn that never reached the agent is given back by `takenBack`
    // (store-outage.mjs) alone. Run again here, it would undo the stop (found in review of #2172).
    if (err?.notTaken && !turn.abort.signal.aborted) putBack(rt, se.id, turn);
    endTurn(rt, turn, err);
    if (execution) noteLastReply(rt, turn, execution); // the first turn’s, or a message written in (2b)
    // Its process runs on, or the one it couldn’t enter, which its message waits for now (live-process.mjs).
    const process = execution ?? rt.running.executionOf(se.id);
    if (process) afterTurnIn(rt, se.id, process);
  };
  run.then(() => ended(null), ended);
  void turn.exited.then(() => turnExited(rt, turn));
}

/**
 * Retry a failed reply: sends the same message again, or a promise of that when it’s read back from the store first.
 * onSend runs once it’s sent, before the turn starts, so what it tells the agent reaches that turn and no other (#1713).
 * @param {any} rt @param {string} threadId @param {string} itemId @param {() => void} [onSend]
 */
export function retry(rt, threadId, itemId, onSend) {
  const it = rt.store.item(threadId, itemId);
  // Retried already, as the person saw it: a repeat, which the page shows no error for (#2003).
  if (it?.status === 'retried') throw answeredAlready('That reply is already being retried.');
  if (it?.status !== 'failed') throw httpError(409, 'Only a failed reply can be retried.');
  // A second Retry sent before the first’s write is published (a double click, a second tab) finds it held (#2003).
  if (rt.store.pending.item(threadId, itemId)?.status !== 'failed') throw answeredAlready('That reply is already being retried.');
  // With run clocks on: a clock that holds the agent would only hold the retry, so it’s refused (#1526).
  if (rt.runClock) refuseWhileHeld(rt, it.sessionId, 'retry');
  // What it was asked (turn-marks.mjs): refused, with nothing sent, when it was kept and can’t be read back exactly.
  return askedAgain(rt, threadId, it, (asked) => {
    // Again here: two Retries can both pass the checks above before either one’s kept message is read back (#2003).
    if (rt.store.pending.item(threadId, itemId)?.status !== 'failed') return;
    onSend?.();
    rt.threads.patchItem(threadId, itemId, { status: 'retried' });
    // Only the cards that wait until answered can take the need: the failed turn's own asks would flash until the
    // retried turn starts, and that turn's end decides them.
    rt.turnService.asks.releaseNeed(rt.s.sessions[it.sessionId], itemId, undefined, { turnIds: [] });
    // Whom the failed reply already handed work to (#485), so the retry doesn't hand it over again.
    const woken = it.wokeOnFailure ?? [];
    // A turn that took entries: they reopen as a resend, and the turn that takes them is built from them, so nothing
    // sends the asked message again (#1429).
    if (it.turnId && rt.turnService.retryEntries(it.sessionId, it.turnId, woken)) return;
    // One that took none, such as a host turn's replay or a message a test sent: its request goes again.
    const message = { ...asked.message, retry: true, woken, backTo: asked.backTo, turnId: newId('turn'), entriesWait: true };
    rt.turnService.run(it.sessionId, message, { summarizeTo: asked.summarizeTo, threadId });
  });
}
