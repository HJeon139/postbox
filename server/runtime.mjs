// The runtime: sessions and turns, and the root that builds the services (Threads, Running, Placement). It decides
// who replies, wakes agents, enforces the wake limit, queues messages sent mid-reply, handles Stop, tracks what "needs
// you", and implements the UI tools that agents call (over MCP, or in-process for the mock).

import { homedir } from 'node:os';
import { QUESTION_TOOL } from '../shared/question-words.mjs';
import { formatDuration } from '../shared/text.mjs';
import { listProcesses } from './adapters/process-group.mjs';
import { runAgentCommand } from './agent-commands.mjs';
import { sendAppMessage } from './app-entries.mjs';
import { Apps } from './app-service.mjs';
import { ArrivingUploads } from './arriving-uploads.mjs';
import { askQuestions, questionBlocks, tellCutOffAnswers } from './ask-question.mjs';
import { asksPort } from './asks-port.mjs';
import { Assets } from './asset-service.mjs';
import { act } from './blocks.mjs';
import { Bus } from './bus.mjs';
import { blockNeeds } from './card-needs.mjs';
import { Checks } from './check-service.mjs';
import { attachClaudeSession, claudeSessions, mirror, pollMirror, rearmMirrors, stopMirrorFor, stopMirrors } from './claude-mirror.mjs';
import { Delivery } from './delivery.mjs';
import { cancelEntry, editEntry, sendEntryNow } from './entry-queue.mjs';
import { answeredAlready, httpError } from './helpers.mjs';
import { dropServerFolders } from './hosted-saved-folders.mjs';
import { listenInbox } from './inbox-listeners.mjs';
import { endJob, expireStaleJobs, recordJob } from './job-records.mjs';
import { keptJobs, pollKept, stopJob, stopKeptJobs, watchKept } from './kept-jobs.mjs';
import { Ledger } from './ledger.mjs';
import { recheckWaiting } from './live-process.mjs';
import { Memory } from './memory-service.mjs';
import * as queue from './message-queue.mjs';
import { closeOldSendCards } from './old-app-sends.mjs';
import { alwaysFor } from './permission-always.mjs';
import {
  allowAlways,
  askPerson,
  expireStalePermissions,
  readsRules,
  recordDenial,
  requestPermission,
  resolveDenial,
  resolvePermission,
  settlePermission,
} from './permission-cards.mjs';
import { retireModes } from './permission-modes.mjs';
import { changePermissionFolder, changePermissionRule, latestProject, PERMISSION_MODES, panelTarget, permissionsView } from './permissions-panel.mjs';
import { Personas } from './personas.mjs';
import { convertQueues } from './queue-convert.mjs';
import { readCapped } from './read-capped.mjs';
import { addReadFolder, readCardAlways } from './read-folders.mjs';
import { Hosts } from './remote/host-service.mjs';
import { hostTurnsPort } from './remote/host-turns-port.mjs';
import { Placement } from './remote/placement.mjs';
import { RemoteTurns } from './remote/turns.mjs';
import { retireBackends } from './retired-backends.mjs';
import { checkAsks } from './review-turns.mjs';
import { Running } from './running.mjs';
import { armWake, cancelWakeSchedule, rearmWakes, scheduleWake } from './scheduled-wakes.mjs';
import { sendMessage } from './send-message.mjs';
import { deleteSession, deleteSessionsOf, deleteThread } from './session-lifecycle.mjs';
import { Sessions } from './sessions.mjs';
import { clearSummaryPending, shareText, shareToConversation, summarizeBack, summarizing } from './share-back.mjs';
import { agentWake, bumpSideLink, resolveHop } from './side-threads.mjs';
import { gated, watchStore } from './store-outage.mjs';
import { whenWritable } from './store-wait.mjs';
import { Summaries } from './summary-service.mjs';
import { Threads } from './threads.mjs';
import { settleToolAsks } from './tool-ask.mjs';
import { startTopic } from './topic-open.mjs';
import { listenTurnEnd } from './turn-end-listeners.mjs';
import { armQuotaResets, quotaMoved } from './turn-quota.mjs';
import { Turns } from './turn-service.mjs';
import { dismissStopAsk, requestStop, stop, stopTurns } from './turn-stop.mjs';
import { armAutoRetries } from './turn-transient.mjs';
import { entrySize } from './turns.mjs';
import { toolsFor } from './ui-tools.mjs';
import { closeOrphanCards, heldFor, liftDecline } from './wake-cards.mjs';
import { Work } from './work-service.mjs';

export { AgentFileError } from './agent-files.mjs';
export { httpError } from './helpers.mjs';
export { HOP_LIMIT } from './side-threads.mjs';
export { PERMISSION_MODES, readCapped };

/** @typedef {import('./agent-files.mjs').AppFile} AppFile */

export class Runtime {
  /**
   * @param {{ store: import('./store.mjs').Store, adapters: import('./adapters/adapter.mjs').AdapterRegistry,
   *           config: { origin: string, imageOrigins: string[], archiveTurns?: boolean, claudeProjectsRoot?: string, versions?: any, lintSettleMs?: number, ledgerGraceMs?: number, home?: string, hosted?: boolean, build?: { version?: string } },
   *           blobs?: import('./blobs.mjs').Blobs, narrator?: import('./narration/narrator.mjs').Narrator|null,
   *           spawnShell?: typeof import('node:child_process').spawn, signalProcess?: import('./adapters/process-group.mjs').KillFn,
   *           listProcesses?: () => Promise<import('./adapters/process-group.mjs').Proc[]>, ledger?: Ledger,
   *           hosts?: import('./remote/hosts.mjs').HostManager | null }} deps
   *   spawnShell: how `!command` starts a process (#67); signalProcess and listProcesses: how a background job Postbox
   *   kept running is signaled, and found to check it’s still the same process (#129). Tests pass fakes.
   *   ledger: the work ledger (#132); tests pass one with fake files and git
   *   hosts: the remote hosts’ manager (#120, server/remote/hosts.mjs), which reaches each host’s daemon; without it,
   *   nothing runs on a host. Tests pass a fake.
   */
  constructor({ store, adapters, config, blobs, narrator, spawnShell, signalProcess, listProcesses: list, ledger, hosts }) {
    this.store = store;
    // While the store can’t be written, no turn runs or starts, and what would write waits (ST-3, server/store-outage.mjs).
    /** @type {(() => void)[]} */
    this.storeWait = [];
    /** @type {Map<string, Record<string, any>>} a backend’s state saved meanwhile, per session, merged (saveBackendState) */
    this.backendWait = new Map();
    watchStore(this);
    // Signals between services, and the conversations with their items and presence (designs/architecture/services.md,
    // “Bus” and “Threads”). Each listener runs where its call ran: a message in a side thread counts on its line in the
    // conversation (#130).
    this.bus = new Bus();
    this.threads = new Threads({ store, bus: this.bus });
    this.bus.on('item.added', ({ threadId, item, thread }) => {
      if (thread?.kind === 'side' && (item.kind === 'user' || item.kind === 'agent')) bumpSideLink(this, threadId);
    });
    this.adapters = adapters;
    this.config = config;
    // Where the person’s Claude Code user settings are read and written (#66); tests and checks pass a temp folder.
    this.home = config.home ?? homedir();
    // CLAUDE_CONFIG_DIR moves the user settings (permission-rules.mjs, settingsFiles); an injected home never reads it.
    const { claudeConfigDir } = /** @type {{ claudeConfigDir?: string|null }} */ (config);
    this.configDir = claudeConfigDir !== undefined ? claudeConfigDir : this.home === homedir() ? process.env.CLAUDE_CONFIG_DIR || null : null;
    this.blobs = blobs ?? null;
    this.narrator = narrator ?? null;
    // A permission card’s item id, or an AskUserQuestion block’s (`question`, server/ask-question.mjs) → its call’s wait.
    this.permissionWaits = new Map(); // item id → { resolve, threadId, sessionId, timer, question? }
    this.mirrors = new Map(); // attached session id → { tail, timer, agentItem, steps }
    // The live turn per session, the stopped ones still exiting (#126), the host turns waiting to be attached again
    // (#1135), and whether Postbox is shutting down (designs/architecture/services.md, “Running”).
    this.running = new Running();
    // Each agent's inbox in each conversation, as stored entries (designs/architecture/services.md, “Delivery and Turns,
    // built as the inbox”). The chain cap stops a wake before it reaches the inbox (agentWake, #1623), so nothing it
    // holds is past the cap. An entry's size is its text until Turns gives it as turn-input.mjs's entryLine (step 3).
    // What an entry takes of a turn’s budget: its line as the turn gives it (turn-input.mjs), cut at its own ceiling.
    this.delivery = new Delivery({ store, bus: this.bus, running: this.running, chainHeld: () => false, sizeOf: entrySize(store) });
    // The person’s messages sent while their files upload, whose entries wait for the files (#2064).
    this.uploads = new ArrivingUploads({ store, threads: this.threads, delivery: this.delivery, gated: (fn) => gated(this, fn) });
    // Turns: the one way Postbox starts a turn, each start one of its steps (server/turn-service.mjs), reaching waiting code
    // only through its asks port. A card that opens closes the turn’s reply segment, synchronously, before the card
    // offers its need, so the reply goes on below it (designs/architecture/services.md, “card.opened must be synchronous”).
    this.turnService = new Turns(this, { asks: asksPort(this) });
    this.bus.on('card.opened', ({ turn }) => this.closeSegment(turn));
    this.signalProcess = signalProcess ?? process.kill;
    this.listProcesses = list ?? listProcesses;
    /** @type {NodeJS.Timeout|null} */
    this.keptPoll = null; // checks on the background jobs Postbox kept running (#129)
    this.timers = new Map(); // scheduleId → timeout
    this.watchdogs = new Set(); // stopped turns’ watchdogs, cleared by close (server/runtime-close.mjs)
    // What each conversation’s agents changed, ran and published (#132).
    this.ledger = ledger ?? new Ledger({ store, blobs: this.blobs, home: this.home, hosts });
    // Turns of agents whose persona runs on a remote host (#120): server/remote/turns.mjs.
    this.hosts = hosts ?? null;
    // Where each agent runs (designs/architecture/services.md, “Placement”). Moving an agent waits for a turn running
    // or still exiting, not for a host turn waiting to be attached (#1135), so it reads Running’s midTurn, not busy.
    this.placement = new Placement({
      store,
      midTurn: (sessionId) => this.running.midTurn(sessionId),
      adapters,
      hosts: this.hosts,
    });
    // The personas, which signal persona.updated after a change (designs/architecture/services.md, “Personas”).
    this.personas = new Personas({ store, bus: this.bus, placement: this.placement, adapters, hosted: config.hosted === true });
    // Sessions, one per agent per conversation; an agent the person adds lifts a decline of adding it there (#789).
    this.sessions = new Sessions({ store, bus: this.bus, threads: this.threads, personas: this.personas });
    this.bus.on('session.joined', ({ threadId, persona }) => liftDecline(this, threadId, persona.handle));
    // A conversation’s files and its agents’: assets, attachments, the files an agent reads, a review’s images.
    this.assets = new Assets({ store, sessions: this.sessions, personas: this.personas, placement: this.placement, blobs: this.blobs });
    // What the agents changed, ran and published, and the person’s `!` commands (designs/architecture/services.md,
    // “Ledger and work”). The archive passes are off until #305’s step 4. Writing a command’s end waits for the store
    // to be writable (store-outage.mjs) until the Store is a service.
    this.work = new Work({
      store,
      threads: this.threads,
      sessions: this.sessions,
      personas: this.personas,
      placement: this.placement,
      running: this.running,
      ledger: this.ledger,
      spawnShell,
      whenWritable: (fn) => whenWritable(this, fn),
      archiveTurns: config.archiveTurns === true,
    });
    // The checks on what agents send, whose problems go back to each agent in a lint turn
    // (designs/architecture/services.md, “Checks”). A lint turn is a message for its agent: the send port looks
    // deliver up as it sends, so it is the one in place then.
    this.checks = new Checks({
      store,
      threads: this.threads,
      sessions: this.sessions,
      running: this.running,
      // A lint turn is a check entry (designs/rooms-at-scale.md, “What an entry is”): its findings, about the agent’s own
      // replies, are what its turn is given until Turns builds input from entries.
      // It runs from a timer, so a refusal (the session deleted meanwhile) is logged, not thrown, as deliver's was.
      send: (sessionId, message, opts) => {
        const threadId = opts?.threadId ?? this.store.pending.session(sessionId)?.threadId;
        const n = message.problems?.length ?? 0;
        try {
          this.delivery.send({ sessionId, threadId, source: 'check', text: `${n} problem${n === 1 ? '' : 's'} in your last reply`, message });
        } catch (e) {
          console.error(`Couldn’t send a lint turn: ${/** @type {Error} */ (e).message}`);
        }
      },
      config,
    });
    // Agents’ apps and the blocks they show (designs/architecture/services.md, “Apps”). A withdrawn block releases the
    // need it carried, before the call returns.
    this.apps = new Apps({
      store,
      bus: this.bus,
      threads: this.threads,
      sessions: this.sessions,
      personas: this.personas,
      assets: this.assets,
      running: this.running,
      checks: this.checks,
      delivery: this.delivery,
      turns: this.turnService,
      // What an app sends its agent is an entry (server/app-entries.mjs).
      send: (sessionId, message, opts) => sendAppMessage(this, sessionId, message, opts),
      narrator: this.narrator,
      config,
    });
    blockNeeds(this);
    // What an agent reads of its conversation (designs/architecture/services.md, “Memory”). The messages held for it on
    // a card waiting for the person come into its catch-up through the catchUpLines port (#693); the readers of an item
    // brought forward read on from its stub, before the call returns (#1041).
    this.memory = new Memory({
      store,
      threads: this.threads,
      sessions: this.sessions,
      personas: this.personas,
      placement: this.placement,
      assets: this.assets,
      apps: this.apps,
      catchUpLines: (se) => heldFor(this, se),
    });
    this.bus.on('item.moved', ({ threadId, id, stubId }) => this.memory.moveMarkers(threadId, id, stubId));
    // The short summaries a model writes on a topic or side thread’s line once it’s quiet (#228).
    this.summaries = new Summaries({
      store,
      threads: this.threads,
      sessions: this.sessions,
      personas: this.personas,
      running: this.running,
      ledger: this.ledger,
      adapters,
      config,
    });
    this.remote = new RemoteTurns(this, { hosts: this.hosts });
    // The person’s remote hosts (designs/architecture/services.md, “Hosts”), which reach the turns on a host through
    // the hostTurns port (host-turns-port.mjs).
    this.hostService = new Hosts({ store, personas: this.personas, running: this.running, hostTurns: hostTurnsPort(this), hosts: this.hosts });
    this.listenToPersonas();
    // Conversations can’t be archived any more: one an older Postbox archived comes back as a live one.
    this.sessions.unarchive();
    // After that, so a card of an agent it brings back stays the person’s to answer (#693).
    closeOrphanCards(this);
    closeOldSendCards(this); // an app-send card from before #1488 closes, with nothing waiting on the person
    // Ask me and Accept edits are gone: a persona stored with one runs Auto (permission-modes.mjs).
    retireModes(this);
    retireBackends(this); // and one stored on the Agent SDK runs on Claude Code (retired-backends.mjs)
    dropServerFolders(this); // hosted, a folder on the server saved before is ignored (hosted-saved-folders.mjs)
    // A need from before needsAt gets its item's time, once, so ⌃J orders it without the page holding its items.
    this.sessions.stampNeeds();
  }

  get s() {
    return this.store.state;
  }

  /**
   * What a persona’s change means elsewhere, in this order (designs/architecture/services.md, “Bus”). Whether its
   * sessions wait for a host turn to be attached again follows where it runs now (#1135), before anything below reads
   * busy; on another backend or model its sessions drop what their last turn reported (#1315); a card that asked for a
   * tool now on answers itself (#237); and what waited in the queue for a host it moved off goes now. If the queue
   * drained before the first, a moved agent’s messages would stay held.
   */
  listenToPersonas() {
    this.bus.on('persona.updated', ({ persona }) => {
      for (const se of Object.values(this.s.sessions)) if (se.personaId === persona.id) this.remote.noteAttach(se.id);
    });
    this.bus.on('persona.updated', ({ persona, was }) => this.sessions.forgetReported(was, persona));
    this.bus.on('persona.updated', ({ persona, patch }) => {
      if (patch.tools !== undefined) settleToolAsks(this, persona);
    });
    this.bus.on('persona.updated', ({ persona }) => queue.drainMovedOff(this, persona.id));
    this.bus.on('persona.updated', ({ persona }) => recheckWaiting(this, persona.id)); // free or waiting on its process
    // A quota is its backend’s on the computer that runs it: an agent moved keeps the mark of where it runs now (#442).
    this.bus.on('persona.updated', ({ persona, was }) => quotaMoved(this, persona, was));
    // The inbox’s listeners, last: a final reply’s mentions become entries, and the end of a turn settles them.
    listenTurnEnd(this);
    listenInbox(this);
  }

  // Running’s maps and its closing flag, for the code that waits for rooms at scale and still reads them through the
  // runtime (designs/architecture/services.md, “Running”). Writes go through this.running.

  /** sessionId → live turn */
  get turns() {
    return this.running.turns;
  }

  /** sessionId → a stopped turn whose process hasn’t exited yet, and what waits for it: { turn, held, silent } (#126) */
  get exiting() {
    return this.running.exiting;
  }

  /** Postbox is shutting down: no new turn starts (#126). */
  get closing() {
    return this.running.closing;
  }

  // ── Lookups ────────────────────────────────────────────────────────────────────────

  persona(id) {
    return this.personas.get(id);
  }
  thread(id) {
    return this.threads.get(id);
  }
  session(id) {
    return this.sessions.get(id);
  }

  // ── Emit helpers ───────────────────────────────────────────────────────────────────

  /**
   * Ends the turn’s current segment as done, as a card does when it opens: the reply goes on below the card. The turn
   * keeps the id of its one segment still streaming (openSegment), because an item held behind a commit isn’t in
   * store.items() yet, so the turn’s end and Stop find it by id, not by a scan (gpt’s peer read of the Stop fix). A tool
   * call or a compaction clears the segment without ending it, so it stays the open one.
   * @param {any} turn
   */
  closeSegment(turn) {
    if (turn.segment) this.threads.patchItem(turn.threadId, turn.segment, { status: 'done' });
    if (turn.openSegment === turn.segment) turn.openSegment = null;
    turn.segment = null;
  }

  // ── A conversation’s own record: server/threads.mjs and sessions.mjs ──────────────

  /**
   * Starts a conversation with the agents it starts with, each given its session there, and answers it as written, with
   * its members: behind a held commit the published state doesn’t have it yet, and the route sends this as its body.
   * @param {{ projectId: string, title: string, personaIds?: string[], kind?: string, parentId?: string|null }} opts
   */
  createThread({ personaIds = [], ...opts }, personId) {
    const t = this.threads.create(opts, personId);
    for (const pid of personaIds) this.ensureSession(t.id, pid);
    return this.store.pending.thread(t.id);
  }
  ensureSession(threadId, personaId, opts) {
    return this.sessions.ensure(threadId, personaId, opts);
  }

  // ── Messages from you: server/send-message.mjs and message-queue.mjs ──────────────

  /** You send a message: @mentions wake agents (joining them to the thread); otherwise the last speaker replies. */
  sendMessage(threadId, message, sender) {
    return sendMessage(this, threadId, message, sender);
  }

  // A message waiting in an agent’s queue is an entry in its inbox (server/entry-queue.mjs).
  editQueued(threadId, queueId, text) {
    return editEntry(this, threadId, queueId, text);
  }

  cancelQueued(threadId, queueId) {
    return cancelEntry(this, threadId, queueId);
  }

  /** Send now: stops the agent’s current turn and delivers the queued message at once. */
  sendQueuedNow(threadId, queueId) {
    return sendEntryNow(this, threadId, queueId);
  }

  /** Once Postbox listens after a restart: what waited goes now, a wake or a message of yours (#228). */
  drainAll() {
    // A queue a store holds from before #1404 becomes entries first (#1423).
    convertQueues(this);
    // A reset an agent out of quota waits for wakes it then, as before the restart (#442).
    armQuotaResets(this);
    // And a failed turn that waited to go again on its own goes when its wait ends (#1713).
    armAutoRetries(this);
    // Then the inbox: a turn lost to the restart reopens what it took, with the answers its calls had, and each agent with
    // entries is woken.
    tellCutOffAnswers(this);
    this.delivery.start();
    // And a review an agent was asked for, when the restarts lost the ask (#2221).
    for (const id of this.delivery.sessionIds()) checkAsks(this, id);
  }

  // ── Turns: server/turn-run.mjs, turn-stop.mjs and job-records.mjs ──────────────────

  /** The person’s Retry of a failed reply (Turns’ step). @param {string} threadId @param {string} itemId */
  retry(threadId, itemId) {
    return this.turnService.retry(threadId, itemId);
  }

  // ── Stopping a turn: server/turn-stop.mjs ──────────────────────────────────────────

  /** @param {string} sessionId @param {import('./turn-stop.mjs').StopOptions} opts  who stopped it, with no default (#1987) */
  stop(sessionId, opts) {
    return stop(this, sessionId, opts);
  }
  requestStop(sessionId, choice) {
    return requestStop(this, sessionId, choice);
  }
  dismissStopAsk(sessionId) {
    return dismissStopAsk(this, sessionId);
  }
  stopTurns(opts) {
    return stopTurns(this, opts);
  }

  // ── Background jobs (#129): server/job-records.mjs and kept-jobs.mjs ───────────────

  recordJob(turn, j) {
    return recordJob(this, turn, j);
  }
  endJob(sessionId, jobId, state, detail, opts) {
    return endJob(this, sessionId, jobId, state, detail, opts);
  }
  expireStaleJobs() {
    return expireStaleJobs(this);
  }

  /** The kept jobs, everywhere. */
  keptJobs() {
    return keptJobs(this);
  }

  watchKept() {
    return watchKept(this);
  }
  pollKept() {
    return pollKept(this);
  }

  stopKeptJobs(sessionIds, why) {
    return stopKeptJobs(this, sessionIds, why);
  }

  /** A background job’s own Stop (#129): server/kept-jobs.mjs. On a host, the daemon stops a turn as a whole (#120). */
  async stopJob(sessionId, jobId) {
    const se = this.session(sessionId);
    const job = (se.jobs ?? []).find((j) => j.id === jobId);
    const turn = this.turns.get(sessionId);
    if (job && !job.kept && turn?.id === job.turnId && turn.remote) throw httpError(409, `A job on a host stops with its turn. Stop @${se.handle} to stop it.`);
    return stopJob(this, sessionId, jobId);
  }

  /**
   * At startup: turns that were running on a remote host are attached again, and replayed, once the host’s welcome
   * lists them; one it doesn’t is Interrupted (server/remote/turns.mjs). Call after expireStalePermissions.
   */
  restoreRemoteTurns() {
    this.remote.restore();
  }

  /**
   * Resume, after a remote turn stopped with Sign-in needed or Interrupted: a turn that starts with why the last one
   * stopped (#120, D2).
   * @param {string} sessionId
   */
  resumeRemote(sessionId) {
    const r = this.remote.resume(sessionId);
    if (!r.ok) throw httpError(409, r.message);
    return { ok: true };
  }

  // ── Agents waking agents ───────────────────────────────────────────────────────────

  agentWake(fromSessionId, handle, text, opts) {
    return agentWake(this, fromSessionId, handle, text, opts);
  }
  resolveHop(threadId, itemId, allow) {
    return resolveHop(this, threadId, itemId, allow);
  }

  // ── Acting in blocks ───────────────────────────────────────────────────────────────

  act(threadId, itemId, action, values, revision, sender) {
    return act(this, threadId, itemId, action, values, revision, sender);
  }

  resolveProposal(threadId, itemId, action) {
    const it = this.store.item(threadId, itemId);
    if (it?.kind !== 'proposal') throw httpError(409, 'That proposal doesn’t exist any more.');
    // Answered already, as the person saw it: a repeat, which the page shows no error for (#2003).
    if (it.status !== 'open') throw answeredAlready('That proposal was already answered.');
    // A second answer sent before the first’s write is published (a double click, a second tab) finds it held (#2003).
    if (this.store.pending.item(threadId, itemId)?.status !== 'open') throw answeredAlready('That proposal was already answered.');
    if (action === 'dismiss') {
      this.threads.patchItem(threadId, itemId, { status: 'dismissed' });
      this.threads.addItem(threadId, { kind: 'voice', text: `Dismissed: @${it.proposal.handle}` });
      return { ok: true };
    }
    if (action !== 'create') throw httpError(400, 'A proposal accepts “create” or “dismiss”. To edit it first, open the new-agent sheet.');
    // A proposed teammate runs where its proposer runs, with the default permissions and model.
    const proposer = this.s.sessions[it.sessionId];
    const backend = (proposer && this.persona(proposer.personaId)?.backend) ?? 'mock';
    const { handle, description, instructions, tools } = it.proposal;
    const p = this.createPersona({ handle, description, instructions, tools, backend, createdBy: it.sessionId });
    this.threads.patchItem(threadId, itemId, { status: 'created', personaId: p.id });
    this.threads.addItem(threadId, { kind: 'voice', text: `Created @${p.handle}` });
    // In a topic or side thread too, it joins the conversation: one session per agent there (#228).
    this.ensureSession(this.threads.lineage(threadId).at(-1), p.id, { brief: it.proposal.description });
    this.threads.addItem(threadId, { kind: 'system', variant: 'joined', to: p.handle });
    return { ok: true, personaId: p.id };
  }

  // ── Topic threads ──────────────────────────────────────────────────────────────────
  // Any message in a conversation can start a topic thread, as in Slack. Its agents are the conversation’s own, one
  // session each (#228): an agent answers there from that session, so it remembers the thread, and the conversation’s
  // other agents see the thread’s line, with a short summary, and read it if they choose. Nothing in it is posted in
  // the conversation unless you send it, or an agent posts the thread’s outcome with bring_to_conversation (#382).

  startTopic(threadId, itemId) {
    return startTopic(this, threadId, itemId);
  }

  shareToConversation(topicId, itemId) {
    return shareToConversation(this, topicId, itemId);
  }
  summarizeBack(topicId, opts) {
    return summarizeBack(this, topicId, opts);
  }
  summarizing(topicId) {
    return summarizing(this, topicId);
  }
  clearSummaryPending(topicId, ended) {
    return clearSummaryPending(this, topicId, ended);
  }
  shareText(threadId, opts) {
    return shareText(this, threadId, opts);
  }

  // ── The lint pipeline: server/check-service.mjs ───────────────────────────────────
  // Every check returns problems, { code, message, scope } (server/checks.mjs). The problems an agent turn caused
  // go back to the agent as one lint turn: the server’s checks run when the turn ends, and the browser reports what
  // it measures (diagrams, the app check) as the reply renders, so the lint turn waits a moment for those. There’s
  // at most one lint turn per agent turn, a lint turn is never linted, and problems from a turn that failed or was
  // stopped are dropped.

  /** The browser drew a diagram, or couldn’t: what it measured. */
  diagramCheck(threadId, itemId, report) {
    return this.checks.diagramCheck(threadId, itemId, report);
  }

  // ── Permission prompts: server/permission-cards.mjs ──────────────────────────────────

  requestPermission(sessionId, req) {
    // Claude Code’s AskUserQuestion asks as choice blocks, here and on a host: server/ask-question.mjs (#521, #1059).
    const questions = req.tool === QUESTION_TOOL ? questionBlocks(req.input) : null;
    // shown: a host prompt’s blocks from before a restart, which the resend carries on from (#1059).
    return questions ? askQuestions(this, sessionId, req, questions, req.shown ?? []) : requestPermission(this, sessionId, req);
  }
  askPerson(sessionId, req) {
    return askPerson(this, sessionId, req);
  }
  alwaysFor(se, req) {
    // A read outside an Antigravity agent’s folders offers its folder as readable (#338); otherwise as before.
    return readCardAlways(this, se, req) ?? alwaysFor(this, se, req);
  }
  readsRules(backend) {
    return readsRules(this, backend);
  }
  settlePermission(itemId, status, message, answer, patch) {
    return settlePermission(this, itemId, status, message, answer, patch);
  }
  resolvePermission(threadId, itemId, action, values) {
    return resolvePermission(this, threadId, itemId, action, values);
  }
  allowAlways(threadId, it, asked) {
    // A readable folder is saved for the conversation, then the card is answered as any Always allow (#338).
    if (it.always?.readDir && !it.remote) addReadFolder(this, it.sessionId, it.always.readDir);
    return allowAlways(this, threadId, it, asked);
  }
  recordDenial(turn, d) {
    return recordDenial(this, turn, d);
  }
  resolveDenial(threadId, itemId, action) {
    return resolveDenial(this, threadId, itemId, action);
  }
  expireStalePermissions() {
    return expireStalePermissions(this);
  }

  // ── The permissions panel (#66): server/permissions-panel.mjs ─────────────────────

  panelTarget(who) {
    return panelTarget(this, who);
  }
  latestProject(personaId) {
    return latestProject(this, personaId);
  }
  permissionsView(who) {
    return permissionsView(this, who);
  }
  changePermissionRule(change) {
    return changePermissionRule(this, change);
  }
  changePermissionFolder(change) {
    return changePermissionFolder(this, change);
  }

  // ── Commands in the composer (#67): server/agent-commands.mjs and shell-runs.mjs ──────────
  // `/` runs Postbox’s own commands without a turn, or an agent’s skill or command as its turn; `!` runs a command line
  // as the person, in the conversation’s folder, and the agents read it on their next turn, without being woken.

  runAgentCommand(threadId, req) {
    return runAgentCommand(this, threadId, req);
  }
  runShellCommand(threadId, command) {
    return this.work.runShellCommand(threadId, command);
  }
  stopShellCommand(threadId, itemId) {
    return this.work.stopShellCommand(threadId, itemId);
  }

  // ── The work ledger’s answers to the page (#132): server/work-service.mjs ──────────

  workGit(threadId) {
    return this.work.workGit(threadId);
  }
  workDiff(threadId, fileId, changeId) {
    return this.work.workDiff(threadId, fileId, changeId);
  }
  workOutput(threadId, entryId) {
    return this.work.workOutput(threadId, entryId);
  }
  restoreWork(threadId, fileId) {
    return this.work.restoreWork(threadId, fileId);
  }

  // ── Attached Claude Code sessions: server/claude-mirror.mjs ─────────────────────────

  claudeSessions() {
    return claudeSessions(this);
  }
  attachClaudeSession(req) {
    return attachClaudeSession(this, req);
  }
  mirror(sessionId) {
    return mirror(this, sessionId);
  }
  rearmMirrors() {
    return rearmMirrors(this);
  }
  stopMirrors() {
    return stopMirrors(this);
  }
  pollMirror(sessionId) {
    return pollMirror(this, sessionId);
  }
  stopMirrorFor(sessionId) {
    return stopMirrorFor(this, sessionId);
  }

  // ── Personas: the facade’s, over server/personas.mjs ──────────────────────────────

  createPersona(spec) {
    return this.personas.create(spec);
  }
  updatePersona(id, patch) {
    return this.personas.update(id, patch);
  }

  /**
   * Deletes a persona at once (#208): its sessions go first, as deleting each would take them, then the persona, and
   * each backend forgets it (Personas.remove).
   * @param {string} id @returns {{ handle: string, forgotten: Promise<void> }}
   */
  deletePersona(id) {
    // Pending, the agent and its sessions: either may have been made behind a held commit.
    const persona = this.store.pending.persona(id);
    if (!persona) throw httpError(404, 'That agent doesn’t exist.');
    const own = deleteSessionsOf(this, id, persona.handle);
    // Its backends forget it once its stopped turns, and any process that outlived its turn, have exited (#1797, #1975).
    const exits = own.flatMap((se) => [this.running.afterExit(se.id), this.running.processExit(se.id)]);
    const removed = this.personas.remove(id, Promise.all(exits));
    // Its memory on a host is that host’s to remove (#491).
    this.hostService.forgetPersona(id);
    return removed;
  }

  // ── Remote hosts (#120): server/remote/placement.mjs and host-service.mjs ──────────

  localBackends() {
    return this.placement.localBackends();
  }

  addHost(opts) {
    return this.hostService.add(opts);
  }

  updateHost(id, patch) {
    return this.hostService.update(id, patch);
  }

  removeHost(id, opts) {
    return this.hostService.remove(id, opts);
  }

  describeHostInstall(id) {
    return this.hostService.describeInstall(id);
  }

  installHost(id) {
    return this.hostService.install(id);
  }

  retryHost(id, opts) {
    return this.hostService.retry(id, opts);
  }

  setHostKeepUpdated(id, body) {
    return this.hostService.setKeepUpdated(id, body);
  }

  setProjectHostFolder(projectId, hostId, folder) {
    return this.hostService.setProjectFolder(projectId, hostId, folder);
  }

  // What the persona sheet shows of a persona’s setup: server/setup-context.mjs.
  mcpContext(personaId, projectId) {
    return this.personas.setupFor(personaId, projectId);
  }

  // ── Session lifecycle: server/session-lifecycle.mjs ─────────────────────────────

  deleteSession(sessionId, opts) {
    return deleteSession(this, sessionId, opts);
  }
  deleteThread(threadId) {
    return deleteThread(this, threadId);
  }

  // ── Scheduled wake-ups ─────────────────────────────────────────────────────────────

  schedule(sessionId, options) {
    return scheduleWake(this, sessionId, options);
  }

  arm(sc) {
    return armWake(this, sc);
  }

  cancelSchedule(scheduleId, status) {
    return cancelWakeSchedule(this, scheduleId, status);
  }

  rearmSchedules() {
    return rearmWakes(this);
  }

  // ── Apps (server/apps.mjs) ─────────────────────────────────────────────────────────

  appCheck(appId, report) {
    return this.apps.appCheck(appId, report);
  }
  appEvent(appId, action, values, opts) {
    return this.apps.appEvent(appId, action, values, opts);
  }
  appState(appId, state) {
    return this.apps.appState(appId, state);
  }
  appQuery(appId, tool, args) {
    return this.apps.appQuery(appId, tool, args);
  }
  appFile(appId, name, v) {
    return this.apps.appFile(appId, name, v);
  }

  // ── Presence ───────────────────────────────────────────────────────────────────────

  /**
   * A browser has a thread open: its agents’ unread counts clear, then the thread’s (Threads.view), in the order they
   * always did. Each is read pending, as the thread's next: an unread a turn's end counted behind a held commit is
   * cleared too (#796).
   * @param {string} threadId @param {string} [personId]  who has it open (#1742)
   */
  view(threadId, personId) {
    if (!threadId) return;
    this.sessions.markRead(threadId);
    this.threads.view(threadId, personId);
  }

  // ── UI tools (the same set MCP exposes): server/ui-tools.mjs ──────────────────────

  /** @param {string} sessionId @param {any} [turn]  the turn the tools act for; null outside a turn @param {{ hostImages?: boolean }} [o] */
  toolsFor(sessionId, turn = null, o = {}) {
    return toolsFor(this, sessionId, turn, o);
  }
}

export { formatDuration };
