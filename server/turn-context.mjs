// What a turn's adapter is given (adapterContext): the turn's settings and permissions, and the callbacks through which
// it reports its words, steps, status, compactions, model and sources as the turn runs.
// turn-run.mjs’s runTurn calls it.

import { cutText } from '../shared/text-parts.mjs';
import { startsAgents } from './adapters/guide-hand-off.mjs';
import { commandEnded, commandStarted, runningSection, tellRunning } from './agents-running.mjs';
import { busyHook } from './busy-nudge.mjs';
import { lateCommandHook } from './child-command.mjs';
import { addDirsOf, rulesOf } from './child-grants.mjs';
import { headroomFor } from './child-headroom.mjs';
import { picksFor } from './child-pick.mjs';
import { freePlaces, placesText } from './child-queue.mjs';
import { noteSubagentEnd, stepGoesOn, wroteWords } from './ending-reaction.mjs';
import { runningJobs } from './job-records.mjs';
import { liveFields, liveStep, liveUpdate } from './live-buffer.mjs';
import { liveText } from './live-text.mjs';
import { wakeForLostWork, wakeForUncommittedWork } from './live-wakes.mjs';
import { localBrowser } from './local-browser.mjs';
import { calledFor, openedPicture } from './opened-pictures.mjs';
import { forgetTold, toldBefore } from './pictures-told.mjs';
import { blankWaits, callMade, placeStep, replySegment, startsReply, stepTaken, wordsSegment } from './reply-segment.mjs';
import { recordScheduledTool } from './scheduled-wakes.mjs';
import { standInOn } from './stand-in.mjs';
import { askedFor } from './standing-ask.mjs';
import { turnStep } from './step-text.mjs';
import { stopUnreachedHook } from './stop-unreached.mjs';
import { newId } from './store.mjs';
import { saveBackendState } from './store-outage.mjs';
import { turnFiles } from './turn-files.mjs';
import { promptHook } from './turn-prompt.mjs';
import { reportCallbacks } from './turn-reports.mjs';
/**
 * What a turn's adapter runs with: what the turn is, its permissions, and the callbacks it reports through.
 * @param {any} rt  the runtime @param {any} se0  the session as the turn starts @param {any} turn
 */
export function adapterContext(rt, se0, turn) {
  const live = () => !turn.closed;
  const tools = rt.toolsFor(turn.sessionId, turn);
  return {
    ...whatTheTurnIs(rt, se0, turn),
    ...turnHooks(rt, turn, live),
    ...replyWords(rt, se0, turn, live),
    ...stepCallback(rt, se0, turn, live),
    ...reportCallbacks(rt, turn, live),
    ...lateCommandHook(rt, turn),
    ...sayHook(rt, turn),
    // What the turn sends its agent, only in UAT recording mode (server/turn-prompt.mjs).
    ...promptHook(rt, turn),
    // A host that never confirmed the person’s Stop: the stopped reply says so (#2081).
    ...stopUnreachedHook(rt, turn),
    // With run clocks on: Stop gave up on the CLI’s group, which outlived SIGKILL (server/adapters/process-group.mjs),
    // so its end isn’t an exit, and a run clock voids its run.
    ...(rt.runClock && {
      unkilled: () => {
        turn.mayRunOn ??= 'unkilled';
      },
    }),
    tools,
  };
}

/**
 * The way into a running turn its adapter offers (ctx.busy), kept as turn.say for what kin run (agents-running.mjs) and a
 * temporary agent’s parent’s word (parent-word.mjs); the busy word keeps its own (busy-nudge.mjs). @param {any} rt @param {any} turn
 */
function sayHook(rt, turn) {
  const busy = busyHook(rt, turn).busy;
  return {
    busy: (/** @type {(text: string) => void} */ say) => {
      turn.say = say;
      busy?.(say);
    },
  };
}

/**
 * The turn's settings: its signal and MCP address, its persona, project, thread and room, the adapter's saved state,
 * and the permissions the person set for it.
 * @param {any} rt @param {any} se0 @param {any} turn
 */
function whatTheTurnIs(rt, se0, turn) {
  const thread = rt.s.threads[turn.threadId];
  const persona = rt.personas.forSession(se0);
  return {
    signal: turn.abort.signal,
    mcpUrl: `${rt.config.origin}/mcp?session=${encodeURIComponent(turn.sessionId)}&turn=${turn.token}`,
    persona,
    project: rt.s.projects[thread?.projectId] ?? null,
    thread: { id: turn.threadId, title: thread?.title ?? '', kind: thread?.kind ?? 'thread' },
    handles: rt.personas.handles(),
    room: rt.sessions.roomOf(turn.threadId, se0),
    asked: askedFor(rt, turn),
    /** The files its conversation keeps, for its facts (#2987). */
    roomFiles: turnFiles(rt.s, turn.threadId),
    standIn: standInOn(rt, turn.threadId),
    /** Each harness’s quota, for choosing a temporary agent’s (#2634); none for one, which starts none. */
    headroom: persona.child ? '' : headroomFor(rt, persona),
    /** The long commands its parent, siblings and children run now on its computer (#2648). */
    running: runningSection(rt, se0, turn),
    /** The places free for temporary agents on each computer (#2650), counted as the turn starts, for one that can start them. */
    places: startsAgents(persona) ? placesText(freePlaces(rt, persona)) : '',
    picks: !persona.child && picksFor(rt, persona),
    /** A browser here that takes a page’s picture, for an agent on this computer that wasn’t told of it yet (pictures-told.mjs). */
    browser: turn.remote || toldBefore(se0.backendState ?? {}) ? '' : localBrowser(),
    picturesTold: () => void (turn.picturesTold = true),
    /** What the adapter saved for this session last time, such as its own session id. */
    state: { ...(se0.backendState ?? {}) },
    saveState: (patch) => saveBackendState(rt, turn.sessionId, patch, turn),
    /** Where an attachment can be read on disk, or null. */
    pathOf: (a) => rt.assets.attachmentPath(turn.threadId, a),
    /**
     * Asks the person in the thread; resolves to { allow, message?, updatedInput?, updatedPermissions? }. On a remote
     * turn, req.hostPrompt names the prompt as the host knows it (a Codex request’s codex:<id>), so the host’s
     * expiry of it marks the card (#120).
     */
    askPermission: (req) => (turn.remote ? rt.remote.ask(turn, req) : rt.turnService.asks.requestPermission(turn.sessionId, req)),
    /** Permission rules the person allowed for this turn only, after a refusal (Claude Code rule syntax). */
    allowOnce: [...turn.allowOnce],
    /** Rules the person made for this conversation only (#66): { allow, ask, deny }, passed every turn. */
    rules: rulesOf(rt, se0),
    /** Folders the person added for this conversation (#66), passed as --add-dir / additionalDirectories. */
    addDirs: addDirsOf(rt, se0),
  };
}

/**
 * For the work ledger (#132): toolUse, toolResult, taskEnded and usage (turn-work.mjs). A tool’s start also counts
 * toward a scheduled wake’s recovery (scheduled-wakes.mjs), once the ledger has it, as it did when turn-work.mjs called
 * it (designs/architecture/services.md, “How each dependency on waiting code breaks”).
 * @param {any} rt @param {any} turn @param {() => boolean} live
 */
function workCallbacks(rt, turn, live) {
  const work = rt.work.workEvents(turn, live);
  return {
    ...work,
    /** @param {any} u */
    toolUse(u) {
      work.toolUse(u);
      calledFor(rt, turn, u);
      noteSubagentEnd(turn, u);
      if (commandStarted(turn, u) && live()) tellRunning(rt, turn);
      if (live()) recordScheduledTool(rt, turn, u, false);
      if (live() && !u.who) callMade(turn);
    },
    /** @param {any} r */
    toolResult(r) {
      work.toolResult(r);
      if (r.pictures && live()) openedPicture(rt, turn, r).catch((e) => console.warn(`Postbox couldn’t keep a picture an agent opened: ${e.message}`));
    },
  };
}

/**
 * What the adapter hands over or reports about the turn itself: its subagents' names, its own controls, the agent's
 * commands, background jobs, refused calls, the work ledger's events and its checkpoint.
 * @param {any} rt @param {any} turn @param {() => boolean} live
 */
function turnHooks(rt, turn, live) {
  return {
    /** The adapter says how to name a subagent from its id (a prompt’s agent id), so its prompt names it. */
    subagentNames(fn) {
      turn.subagentName = fn;
    },
    /**
     * The adapter hands over what it can do while the turn runs, such as { stopJob(job) }, a background job’s own Stop.
     * Settings aren’t among them: a persona’s change applies from its next turn.
     */
    control(c) {
      turn.control = c;
    },
    /**
     * The agent’s skills and commands (#67), from init (names) or a list the harness sends later (with descriptions
     * and argument hints): [{ name, description?, argumentHint?, skill? }]. Kept on the session for the / menu.
     */
    commands(list) {
      if (live()) rt.sessions.recordCommands(turn.sessionId, list);
    },
    /**
     * A background job the agent started (#129): { id, toolUseId, label, command, outputFile, state: 'running' }, then
     * { id, state: 'done' | 'failed' | 'stopped' } when it ends, or { id, kept: true, pgid, groups } when Stop kept it
     * running: groups are the process groups it may be in, with their leaders' command lines (#164).
     * Taken after the turn ends too, since a job outlives its turn.
     */
    job(j) {
      rt.recordJob(turn, j);
    },
    /** Its CLI closed by itself with background work in it: the agent is woken and told (live-wakes.mjs). @param {{ names: string[], jobs: boolean }} lost */
    workLost: (lost) => wakeForLostWork(rt, turn, lost),
    // The adapter committed after the agent’s last command. The private check needs the landed tip (#2824).
    committedWork(/** @type {string} */ sha) {
      if (live()) turn.autoCommit = { sha, at: Date.now() };
    },
    /** Its worktree couldn’t be committed at the turn’s end: the agent is woken and told (live-wakes.mjs). */
    uncommittedWork: (refused, { branch }) => wakeForUncommittedWork(rt, turn, refused, branch),
    /** The background jobs this turn started that run under its CLI now: [{ id, command }]. */
    runningJobs: () => runningJobs(rt, turn.sessionId, turn.id).map((j) => ({ id: j.id, command: j.command })),
    /** The backend refused a tool call without asking: { toolUseId, tool, input, label, reason, reasonType, who }. */
    denied(d) {
      if (!live()) return;
      rt.ledger.denied(turn, d.toolUseId);
      rt.turnService.asks.recordDenial(turn, d);
    },
    ...workCallbacks(rt, turn, live),
    /**
     * Where this turn ends in the backend’s own transcript, such as { claudeSessionId, uuid }. A topic
     * thread that branches from this turn’s messages forks the agent’s session there.
     */
    checkpoint(ref) {
      turn.checkpoint = ref;
    },
  };
}

/**
 * The reply's words as they stream, a compaction's note, and the sources the reply cites.
 * @param {any} rt @param {any} se0 @param {any} turn @param {() => boolean} live
 */
function replyWords(rt, se0, turn, live) {
  const se = () => rt.s.sessions[turn.sessionId];
  const ensureSegment = () => replySegment(rt, turn, se0);
  return {
    text(given) {
      if (!live() || !given || turn.endedOnReaction) return; // ending-reaction.mjs
      const delta = blankWaits(turn, given);
      if (!delta) return;
      const id = wordsSegment(rt, turn, se0);
      turn.said += delta;
      if (delta.trim()) wroteWords(turn);
      turn.partWords[id] = (turn.partWords[id] ?? 0) + delta.length;
      liveText(rt, turn, id, delta); // held for its window, then stored (server/live-text.mjs)
      if (rt.store.pending.session(turn.sessionId)?.state !== 'gen') liveUpdate(rt, turn, { state: 'gen', currentStep: 'Writing a reply' });
    },
    compaction({ kept, total, summary }) {
      if (!live()) return;
      const n = (rt.store.pending.session(turn.sessionId) ?? se()).compactions + 1; // one held behind a commit counts too
      turn.segment = null;
      forgetTold(rt, turn);
      rt.threads.addItem(turn.threadId, {
        kind: 'system',
        variant: 'compaction',
        handle: se0.handle,
        n,
        kept,
        total,
        summary: cutText(String(summary ?? ''), 20000),
      });
      // With no counts, the context’s next reading says where it stands (#425).
      const counted = Number.isFinite(kept) && Number.isFinite(total) && total > 0;
      rt.sessions.update(turn.sessionId, { compactions: n, ...(counted ? { ctx: Math.round((kept / total) * 100) } : {}) });
    },
    sources(list) {
      if (!live()) return;
      const id = ensureSegment();
      rt.threads.patchItem(turn.threadId, id, {
        sources: list.slice(0, 50).map((x) => ({
          title: String(x.title ?? ''),
          authors: String(x.authors ?? ''),
          year: x.year ?? null,
          url: x.url ?? null,
          note: x.note ? String(x.note) : '',
        })),
      });
    },
  };
}

/**
 * A step the agent or a subagent takes, as the turn's activity shows it and the session's tool calls count it.
 * @param {any} rt @param {any} se0 @param {any} turn @param {() => boolean} live
 */
function stepCallback(rt, se0, turn, live) {
  const ensureSegment = () => replySegment(rt, turn, se0);
  return {
    // who: the subagent that took the step; parent nests it under its starting step; detail holds an error,
    // thought, narration or subagent result; kind names non-tool work; job names its background job (#73, #129); tool
    // names the tool a call ran.
    activity({
      id,
      label,
      tool = null,
      state = 'running',
      ms = null,
      who = null,
      parent = /** @type {string|null} */ (null),
      detail = null,
      kind = null,
      job = /** @type {string|null} */ (null),
      input = null,
      output = null,
      added = null,
      deleted = null,
      diff = null,
      postbox = false,
    }) {
      if (!live()) return;
      commandEnded(turn, id, state, job);
      stepGoesOn(turn, { who, kind, postbox });
      if (startsReply(turn, kind)) ensureSegment();
      if (!who) stepTaken(turn);
      const i = turn.steps.findIndex((s) => s.id === id);
      const sid = id ?? newId('st');
      // A step of one of Postbox’s own tools is work only if the tool acted, which its answer says (reply-back.mjs).
      if (postbox) (turn.postboxSteps ??= new Set()).add(sid);
      // A new step of the agent’s own shows in the part it writes in now, after that part’s words so far.
      const place = i < 0 && !who ? placeStep(rt, turn, sid) : {};
      const step = turnStep({ id: sid, label, tool, state, ms, who, parent, detail, kind, job, input, output, ...place, added, deleted, diff });
      if (i >= 0) turn.steps[i] = { ...turn.steps[i], ...step };
      else turn.steps.push(step);
      // Live, and stored at the next commit point (live-buffer.mjs).
      if (turn.first) liveStep(rt, turn, step);
      // A thought or a subagent’s narration is in the list, but it isn’t a tool call.
      if (kind === 'thought' || kind === 'said') return;
      if (state === 'running' && !who) recordScheduledTool(rt, turn, { id, name: label }, false);
      // A subagent’s step is its own: it moves its arc, not the agent’s state or step (#189).
      const own = state === 'running' && !(i >= 0 ? turn.steps[i] : step).who;
      // The calls and the step from the buffer, over what was stored as the turn began; the state stays stored.
      const now = liveFields(rt, turn);
      liveUpdate(rt, turn, {
        ...(own ? { state: 'tool' } : {}),
        toolCalls: [{ name: step.label, state: step.state, ms: step.ms }, ...now.toolCalls.filter((/** @type {any} */ c) => c.name !== step.label)].slice(0, 5),
        toolCount: now.toolCount + (i >= 0 ? 0 : 1),
        ...(own ? { currentStep: step.label } : {}),
      });
    },
  };
}
