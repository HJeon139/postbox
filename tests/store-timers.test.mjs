// Every timer and deferred callback in server/ is placed (designs/architecture/store.md, “The 1b invariants”, I1; the
// integrator’s reviews of #598, rule 14): a callback that writes to the store or kills a process does nothing while
// writes are closed, and a timer in rt.timers is re-armed from the recovered state at Retry (server/store-outage.mjs).
// What this checks, and what it doesn’t:
// - it counts, per file, every mention of setTimeout, setInterval, setImmediate, queueMicrotask, process.nextTick,
//   AbortSignal.timeout and an injected setTimer, with comments removed, against PLACED, whose rows give each file’s
//   behavior while closed; a new call, or an alias bound to one of them, fails it;
// - it fails a file that names the timers module in any import or require (`timers`, `node:timers`, either’s
//   `/promises`), whose timers it couldn’t count;
// - it reads every .mjs, .js and .cjs file under server/ except server/remote/host/, the host daemon: a new file there
//   is not counted, and is reviewed as the daemon’s;
// - it doesn’t see a timer reached by a computed name (globalThis['set' + 'Timeout']), one inside a dependency, or a
//   child process’s own `timeout` option, which kills the child and writes nothing (the integrator’s re-review of #598);
// - it checks that each file whose row says gated still carries the rule somewhere in its source, one regex per file,
//   so a removed gate beside another in the same file passes here: the behavior specs (store-outage-*) catch that;
// - a call through an alias is counted once, where the alias is bound, not at each call; an injected timer is counted
//   at each mention (its parameter, its default and its calls), so a count is a fingerprint of the file, not of calls.
// server/remote/host is the host daemon, another process with no store; the Store’s own files are listed in STORE_OWN.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

/** file → number of timer mentions (SITE), each file placed in the timers table (the 1b PR body). */
const PLACED = {
  'adapters/agy-cli-probes.mjs': 1, // kills a CLI probe: no store
  'adapters/agy-subagents.mjs': 1, // reads a subagent’s log while its turn runs, and stops at its end: no store
  'adapters/agy-usage.mjs': 1, // kills a CLI probe: no store
  'adapters/codex-late.mjs': 1, // lets go of a command that outlasts its turn (#2412): a store outage stops the turn, which clears it
  'adapters/codex-steer.mjs': 1, // how long a turn has to answer what was said to it (#2693): it writes nothing to the store
  'adapters/claude-bin.mjs': 1, // kills a CLI probe: no store
  'adapters/claude-stdin.mjs': 2, // ends a held-open Claude Code CLI at its wait limit (#1975), as the CLI ends itself at its ceiling on main, outage or not; the turn then settles as after any exit
  'adapters/codex-models.mjs': 1, // kills a CLI probe: no store
  'adapters/codex-remote.mjs': 1, // an interrupt’s reach: no store
  'adapters/kiro-cli-models.mjs': 1, // kills a CLI probe: no store
  'adapters/mock.mjs': 1, // the mock’s pacing: no store
  'adapters/process-group.mjs': 5, // SIGKILL after a Stop’s grace, and a remote Stop’s deadline (#2081): Stop is allowed while closed
  'app-check-wait.mjs': 1, // a show_app or update_app reply that stops waiting for its app’s check: no store (#337)
  'ask-question.mjs': 1, // a question’s CARD_WAIT_MS, expireWait: gated (#521)
  'claude-mirror.mjs': 1, // the mirror’s poll of an attached session’s transcript: skips its tick while closed
  'claude-once.mjs': 1, // ends a Haiku call through the claude CLI that took too long (a summary, the write check): no store
  'diagram-parse.mjs': 1, // ends a diagram parse that took too long, by ending its worker: no store (#731)
  'diagram-parse-worker.mjs': 2, // the timer functions the worker’s stand-in page hands Mermaid: another thread, no store (#731)
  'identity/stream-end.mjs': 3, // ends a hosted stream when its sign-in ends, by closing its connection: no store
  'identity/alb-key-fetch.mjs': 1, // the deadline on a hosted Postbox’s fetch of a sign-in key, which ends the fetch: no store
  'kept-jobs.mjs': 2, // pollKept: skips its tick while closed; endLeft: between its looks at a leaving agent’s processes, no store
  'lag-log.mjs': 2, // checkStall’s interval: reads store counts and writes lag.jsonl, no store write (#821)
  'checks-wake.mjs': 1, // armChecks: a checks wake's read once a minute (#2520), skipped while the store is closed; in rt.timers, re-armed with its wake at Retry
  'stall-wakes.mjs': 1, // watchStalls: a look once a minute for a stalled room (#1746), skipped while the store is closed
  'stand-in-ask.mjs': 1, // gives up a stand-in’s ask that took too long (#2590): no store
  'suggestions.mjs': 1, // gives up a suggestion’s ask that took too long (#2604): no store
  'child-pick.mjs': 1, // gives up the picker’s ask that took too long, and the helper starts as with no pick (#2697): no store
  'stand-in.mjs': 1, // watchStandIn: a look once a minute for a room stuck on the person (#2590), skipped while the store is closed
  'live-admit.mjs': 1, // a message its live process never took, with the process gone, starts again once its turn has ended: through startTurn, whose turns wait while the store is closed (heldTurn)
  'live-process.mjs': 1, // a microtask: what waited for a job’s report goes in once it has come (#2790), through takePending, whose turns wait while the store is closed (heldTurn)
  'live-stop.mjs': 1, // the idle Stop’s watchdog (#1975): lets go of a process that won’t exit; what waited goes through takePending, whose turns wait while the store is closed, as the Stop watchdog’s do
  'lint-delivery.mjs': 5, // an injected setTimer before a lint turn: a start, held by heldTurn while closed
  'live-buffer.mjs': 1, // a turn’s coalesced session frame, at the end of its tick: sendLive, which holds it behind the store’s held writes
  'live-text.mjs': 1, // stores a running reply’s words as its window ends: an item.text emit, memory-only while closed like stream text (I1)
  'live-streams.mjs': 3, // sends frames, the events’ and the live frames’ lag alike: reads
  'model-try.mjs': 2, // stops a model’s try that took too long, and bounds a close’s wait for one: no store (#1977)
  'narration/narrator.mjs': 1, // stops the narrator: no store
  'net-fetch.mjs': 1, // net.fetch’s deadline, which ends a fetch: no store
  'net-fetch-line.mjs': 1, // the wait between patches of a fetch’s activity step: gated, skips its patch while closed
  'arriving-uploads.mjs': 2, // a message’s wait for an upload that never began, which fails it: gated; and forgetting an ended upload’s outcome: memory only (#2064)
  'permission-cards.mjs': 1, // expireWait: gated
  'turn-run.mjs': 1, // a microtask: a host turn attached again while its run clock holds the agent is stopped as its adapter follows it; Stop is allowed while closed
  'http-server.mjs': 2, // a request body must keep moving from its arrival until it has all arrived (#2022), and as Postbox quits, an answer nobody reads is cut off (#2219): each closes connections, no store
  'request-body.mjs': 1, // a JSON body’s deadline (#2022): closes a slow request’s connection, no store
  'run-clock.mjs': 2, // a run clock’s expiry, and its timers’ type: stops the turn, which is allowed while closed; its record waits through whenWritable, and Retry re-arms it
  'remote/host-admin.mjs': 1, // a wait: no store
  'remote/host-status.mjs': 1, // a microtask after a host event publishes host status: an emit, memory-only while closed like stream text (I1)
  'remote/hosts-accounts.mjs': 1, // the wait for a host’s accounts (#2484): a connection; quota-accounts.mjs learns nothing while writes are closed
  'remote/hosts-models.mjs': 3, // the wait for a host’s model list: a connection, no store
  'remote/hosts-observation.mjs': 1, // ends a read of commit state when a host is slow: it writes nothing to the store
  'remote/hosts-places.mjs': 2, // the wait for a host to make or close a temporary agent’s folder (#1614), and to ask it again: a connection, no store
  'remote/hosts-signins.mjs': 2, // a microtask after a welcome, and the wait for the host’s sign-ins (#1608): a connection; the answer is a host status emit
  'remote/host-forget.mjs': 6, // the wait for a host to answer its memory removals (#491): a connection, no store
  'remote/hosts-links.mjs': 5, // a link’s idle timer and listener microtasks: connections, no store
  'remote/hosts-requests.mjs': 2, // request timeouts on a host link: no store
  'remote/hosts-status.mjs': 1, // a host’s heard-from timer: connection status, no store
  'remote/hosts-update.mjs': 2, // an install’s ssh timeouts, passed to installHost: no store
  'view-app/browser.mjs': 3, // view_app’s download time limit, its idle browser’s close, and a capture’s or close’s own limit (#95): no store
  'remote/hosts.mjs': 3, // a reconnect’s timer: no store
  'remote/install.mjs': 5, // a wait and an injected timeout: no store
  'remote/link.mjs': 7, // passes an injected setTimer through to a host link: no store
  'remote/process-receive.mjs': 1, // an ack: no store
  'remote/process.mjs': 1, // a nextTick that starts or reads a host turn’s process after spawn returns: messages to a host, no store
  'remote/ssh-connection.mjs': 6, // a reconnect timer, and the kill, welcome and exit timers of an ssh child: no store
  'remote/ssh-reconnect.mjs': 4, // reconnect timers: no store
  'remote/transfers.mjs': 3, // a chunk’s wait for its answer, the wait to ask a host it couldn’t reach again, and to ask one that took nothing new again (#2592): a connection, no store
  'remote/turns-jobs.mjs': 1, // asks hosts about the jobs left running there (#1614): reads; an answer ends none while closed, and the next one after Retry does
  'remote/turns-replay.mjs': 1, // a host prompt’s ceiling on its wait for the read (#353): ends that wait as turn-work.mjs’s does, memory only
  'remote/turns-resume.mjs': 1, // a microtask resumes turns waiting on a host: a start, held by heldTurn while closed
  'remote/turns-snapshot.mjs': 1, // flushes conversation snapshots to hosts: reads
  'remote/turns.mjs': 5, // tick: stops a hung host turn (the outage’s stop ended the turns); a sign-in resume’s start is held
  'remote/turns-stops.mjs': 1, // a wait: no store
  'remote/turns-take-back.mjs': 1, // a turn’s bound on its wait for a stop the host confirms: no store
  'remote/wake.mjs': 2, // an injected setInterval that reconnects hosts after sleep: no store
  'runtime-close.mjs': 1, // the shutdown’s bound on its wait for the work ledger’s records: before the store closes
  'scheduled-wakes.mjs': 1, // armWake: cleared and re-armed at Retry; the start is held
  'shell-runs.mjs': 2, // a `!` command’s output flush (memory-only, I1); the shutdown’s Stop grace wait for commands: no store
  'shell.mjs': 1, // SIGKILL after a Stop’s grace: Stop is allowed while closed
  'store-run.mjs': 1, // a microtask starts the writer at the end of the run of code that emitted: the writer doesn’t start while closed
  'review-moves.mjs': 1, // a yield between batches of threads a revision places (#2217): no store; the change is refused after it while closed
  'review-stall.mjs': 1, // 10 minutes after a part of a review send waits (#2217): it wakes the agent, as any new entry does, and writes nothing to the store
  'thread-search.mjs': 1, // a yield between search indexing batches: reads only, including while the store is closed
  'thread-summary.mjs': 4, // settleThread's quiet wait, through an injected setTimer as lint-delivery's, skips while closed
  'turn-quota.mjs': 2, // a wake at a quota’s reset (#442), and a microtask as a turn shows it’s back (#2344): what they start waits for the store (quota-again.mjs)
  'turn-transient.mjs': 1, // a retry after a provider’s failure (#1713): a Retry the closed store refuses is caught, and the reply stays failed with Retry
  'turn-stop.mjs': 1, // the stop watchdog (turnExited defers)
  'shutdown-turns.mjs': 1, // the shutdown’s grace wait for its stopped turns to exit: no store
  'turn-work.mjs': 1, // a permission prompt’s wait for its call’s line (#353): memory only, no store
  'backends.mjs': 1, // stops a harness’s account read (#2484): no store; quota-accounts.mjs learns nothing while writes are closed
  'archive-runtime.mjs': 2, // a yield between conversations, and the shutdown's ARCHIVE_STOP_MS bound on the passes (#305): no store
  'erased-files.mjs': 1, // a yield between parts of a deleted conversation, so its reading holds no one up (#2230): it stops once the store is closed
  'busy-handover.mjs': 1, // a minute after the note: it starts a helper only for a turn still running, and is cleared as Postbox closes
  'busy-nudge.mjs': 1, // two minutes into a turn (#2413): it writes nothing to the store
  'child-advisor.mjs': 1, // ends an advisor’s answer that took too long, and the agent goes on: no store
  'child-close.mjs': 2, // a temporary agent closes once its turn’s end has settled (#1614): while writes are closed it waits for them (whenWritable); and a child waiting for a place starts then (child-queue.mjs), which waits for them too
  'child-stay.mjs': 1, // a staying temporary agent’s idle end, a day after its last turn (#2594): gated, its close waits for writes (whenWritable), and a restart sets it again from the stored time
  'child-queue.mjs': 1, // a computer’s number raised starts those waiting for a place (#2576), once the event that raised it has settled: startWaiting waits for writes while they are closed (whenWritable)
  'worktree-cleanup.mjs': 1, // the pass after a persona or project delete, unref’d: it writes nothing to the store, and removes nothing once the store is closed (#2230)
  'work-archive.mjs': 1, // a yield between archived turns, so held emits drain (#305): no store; the pass checks canWrite before each file
};

/**
 * The Store’s own files, which own their own timers and are reviewed with the Store; store-outage.mjs is runtime code
 * and is counted (the integrator’s re-review of #598).
 */
const STORE_OWN = new Set([
  'store.mjs',
  'store-commit.mjs',
  'store-lock.mjs',
  'store-recover.mjs',
  'store-replay.mjs',
  'store-retry.mjs',
  'store-snapshot.mjs',
]);
/** A timer or a deferred callback: the ways server code schedules work, an injected setTimer included. */
const SITE = /\b(setTimeout|setInterval|setImmediate|queueMicrotask|nextTick|setTimer)\b|\bAbortSignal\.timeout\b/g; // every mention, so an alias is counted where it is bound
/** Timers imported under another name, or as promises, would not match SITE: such an import fails the guard instead. */
const TIMERS_IMPORT = /['"](node:)?timers(\/promises)?['"]/;
/** @type {string[]} files that import node:timers */
const imports = [];

async function sites(dir, rel = '') {
  /** @type {Record<string, number>} */
  const out = {};
  for (const e of await readdir(join(dir, rel), { withFileTypes: true })) {
    const path = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (path !== 'remote/host') Object.assign(out, await sites(dir, path));
      continue;
    }
    if (!/\.(mjs|js|cjs)$/.test(e.name) || STORE_OWN.has(path)) continue;
    const code = (await readFile(join(dir, path), 'utf8')).replace(/^\s*(\/\/|\*).*$/gm, ''); // comments and JSDoc out
    const n = (code.match(SITE) ?? []).length;
    if (n) out[path] = n;
    if (TIMERS_IMPORT.test(code)) imports.push(path);
  }
  return out;
}

/** Files whose row says the callback is gated: each must carry the rule in its source, so it can’t be dropped silently. */
const GATED = [
  'ask-question.mjs',
  'checks-wake.mjs',
  'claude-mirror.mjs',
  'child-stay.mjs',
  'kept-jobs.mjs',
  'net-fetch-line.mjs',
  'arriving-uploads.mjs',
  'permission-cards.mjs',
  'run-clock.mjs',
  'stall-wakes.mjs',
  'stand-in.mjs',
  'thread-summary.mjs',
  'turn-stop.mjs',
];
const RULE = /\bstore\.writable\b|\bwhenWritable\(|\bgated\(/;

test('every file whose timers table row says “gated” checks the store, defers through whenWritable or runs through gated()', async () => {
  const dir = new URL('../server', import.meta.url).pathname;
  for (const f of GATED) assert.match(await readFile(join(dir, f), 'utf8'), RULE, `${f} dropped the rule its timers table row promises`);
});

test('every setTimeout and setInterval in server/ is placed in the timers table, with its behavior while the store is closed', async () => {
  const found = await sites(new URL('../server', import.meta.url).pathname);
  assert.deepEqual(
    found,
    PLACED,
    'a timer was added, moved or removed: give it a row in the timers table (the 1b PR body, docs/508/storage-design.md) saying what it does while the store is closed, and update PLACED here',
  );
});

test('no server file imports node:timers, whose aliased or promised timers the count above can’t see', async () => {
  imports.length = 0;
  await sites(new URL('../server', import.meta.url).pathname);
  assert.deepEqual(
    imports,
    [],
    'a timer imported from node:timers: call it through setTimeout or setInterval so it is counted, or add the file here with its row',
  );
});
