// #1975, slice 2 (designs/508/1975-live-process.md, “Every reader of the live-turn map, between turns”): once a Claude
// Code process outlives its turn, the live-turn map has no entry between turns while a process still runs. Every
// reader of it was given a kind, which says what it does then. A new reader must say which kind it is: this test lists
// read sites by enclosing function and expression, through `.turns`, `.executions`, Running’s readers (including
// `this.live.*`, `this.midTurn`, multiline and optional calls), `for … of` loops, `Object.values/keys/entries`, and
// local aliases, and fails when any site is added, removed, or moved between functions (swapping one read for another
// of the same expression in the same function still passes).

import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';

const ROOT = new URL('../server/', import.meta.url).pathname;
const MAP_METHODS = '(?:has|get|set|delete|values|entries|keys)';
const RUN_METHODS = '(?:turnOf|busy|all|turnFor|midTurn|exitOf|executionOf|processExit)';
const BOUND_METHODS = '(?:turnOf|turnFor|midTurn|exitOf|executionOf|processExit)';

/** Replaces comments and string literals with spaces, preserving line numbers so enclosing functions stay aligned. */
function stripCommentsAndStrings(src) {
  return src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, (m) => m.replace(/[^\n]/g, ' '));
}

/** Maps each 0-based line index of cleaned source to its enclosing function or method name (or `<top>`). */
function enclosingAt(clean) {
  const names = [];
  const stack = [];
  let pending = null;
  for (const line of clean.split('\n')) {
    const fn =
      /\b(?:async\s+)?function\s+(\w+)\s*\(/.exec(line)?.[1] ??
      /\b(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*=>/.exec(line)?.[1] ??
      /^\s+(?:async\s+)?(?!if|for|while|switch|catch|return|else)(\w+)\s*\([^)]*\)\s*\{/.exec(line)?.[1];
    if (fn) pending = fn;
    for (const ch of line) {
      if (ch === '{') {
        stack.push(pending ?? null);
        pending = null;
      } else if (ch === '}') stack.pop();
    }
    names.push([...stack].reverse().find(Boolean) ?? '<top>');
  }
  return names;
}

/** Every live-turn map or Running read site in a module’s source, formatted as `<enclosing>:<expr>`. */
export function findReads(src) {
  const clean = stripCommentsAndStrings(src);
  const fnAt = enclosingAt(clean);
  const hits = [];
  const add = (idx, expr) => hits.push(`${fnAt[clean.slice(0, idx).split('\n').length - 1]}:${expr}`);

  // 1. Direct .turns / .executions reads: methods, .size, spread, `for ... of`, and Object.values/keys/entries.
  const mapRe = new RegExp(
    `\\b(\\w+)\\.(turns|executions)\\??\\.(${MAP_METHODS})\\s*(?:\\?\\.)?\\(|\\b(\\w+)\\.(turns|executions)\\??\\.size\\b|\\[\\.\\.\\.(?:[\\w.]+\\.)?(\\w+)\\.(turns|executions)\\]|\\bfor\\s*(?:await\\s*)?\\([^)]*\\bof\\s+(?:[\\w.]+\\.)?(\\w+)\\.(turns|executions)\\b(?!\\s*\\??\\.)|\\bObject\\.(values|keys|entries)\\s*\\(\\s*(?:[\\w.]+\\.)?(\\w+)\\.(turns|executions)\\b`,
    'g',
  );
  for (const m of clean.matchAll(mapRe)) {
    if (m[1]) add(m.index, `${m[1]}.${m[2]}.${m[3]}`);
    else if (m[4]) add(m.index, `${m[4]}.${m[5]}.size`);
    else if (m[6]) add(m.index, `[...${m[6]}.${m[7]}]`);
    else if (m[8]) add(m.index, `for-of:${m[8]}.${m[9]}`);
    else if (m[10]) add(m.index, `Object.${m[10]}(${m[11]}.${m[12]})`);
  }
  // 2. Running / live reader calls (including multiline `.all()` and optional `?.all?.()`).
  const runRe = new RegExp(`\\b(running|live)\\s*\\??\\.\\s*(${RUN_METHODS})\\s*(?:\\?\\.)?\\(`, 'g');
  for (const m of clean.matchAll(runRe)) add(m.index, `${m[1]}.${m[2]}`);
  // 3. Bound Running reader calls on `this` (such as `this.midTurn(...)`).
  const boundRe = new RegExp(`\\bthis\\s*\\??\\.\\s*(${BOUND_METHODS})\\s*(?:\\?\\.)?\\(`, 'g');
  for (const m of clean.matchAll(boundRe)) add(m.index, `this.${m[1]}`);
  // 4. Local aliases of `.turns`, `.executions`, or `.running` (`const t = rt.turns`, `const { executions } = rt.running`).
  const aliasRe =
    /\b(?:const|let|var)\s+(?:(\w+)\s*=\s*(?:[\w.]+\.)?\w+\.(turns|executions|running)\b(?!\s*(?:\??\.|\?|&&|\|\||===|!==|==|!=))|\{[^}]*\b(turns|executions|running)\b(?:\s*:\s*(\w+))?[^}]*\}\s*=\s*(?:[\w.]+\.)?\w+)/g;
  for (const m of clean.matchAll(aliasRe)) add(m.index, `alias:${m[2] ?? m[3]}`);
  return hits.sort();
}

// Each file’s read sites and their kind, as the note’s table names them: what each does between turns.
const KINDS = {
  'agent-commands.mjs': [['<top>:rt.turns.has'], 'admission: a slash command waits for the process to close'],
  'agents-running.mjs': [
    ['runningNow:rt.turns.get'],
    'identity: a shell call that holds its turn goes with it; what runs on between turns is a job, read from its record',
  ],
  'app-hints.mjs': [['tell:running.turnOf'], 'identity'],
  'apps.mjs': [['<top>:running.turnOf'], 'identity'],
  'archive-runtime.mjs': [['running:live.all'], 'identity: hot turns kept out of the archive'],
  'ask-again.mjs': [['askAgain:rt.turns.get'], 'identity'],
  'ask-question.mjs': [['askOne:rt.turns.get', 'handOver:rt.turns.get'], 'identity'],
  'block-unread.mjs': [['mixedHeld:running.turnOf', 'stillWaits:running.turnOf', 'unreadAnswer:running.turnOf', 'unreadSends:running.turnOf'], 'identity'],
  'busy-handover.mjs': [['answerFor:rt.turns.get'], 'identity: only the turn that was told, still running, is answered for'],
  'busy-nudge.mjs': [['tell:rt.turns.get'], 'identity: only the turn it was offered for is told'],
  'card-needs.mjs': [
    ['<top>:rt.turns.has', '<top>:rt.turns.has', 'offerShown:rt.turns.get', 'runningKeep:rt.turns.has', 'turnsOf:rt.turns.get'],
    'identity and the ring',
  ],
  'child-close.mjs': [
    ['close:running.busy', 'close:running.executionOf', 'exitedWithin:running.processExit', 'settleChild:running.busy'],
    'process control: a temporary agent isn’t done while its turn or its process goes on, and closing it ends both',
  ],
  'child-stay.mjs': [['endIdle:running.busy', 'holdsStarter:running.busy', 'keepOnStop:running.busy'], 'process control: a staying agent at work isn’t idle'],
  'child-queue.mjs': [['<top>:running.busy'], 'admission: a temporary agent whose first turn runs holds one of its computer’s places'],
  'child-waits.mjs': [['workLeft:running.executionOf'], 'process control: a temporary agent isn’t done while what its turn left running goes on'],
  'claude-mirror.mjs': [['pollMirror:rt.turns.has', 'pollMirror:running.executionOf'], 'identity: the live process’s own lines are skipped too'],
  'delivery.mjs': [
    ['<top>:running.turnOf', 'ready:running.busy'],
    'admission: a live process keeps the session busy (2a); identity: between turns, what another turn took isn’t given yet',
  ],
  'entry-starts.mjs': [['holds:running.turnOf'], 'identity: the turn an entry waits for the end of'],
  'inbox-listeners.mjs': [['<top>:running.executionOf'], 'process control: a message that waits frees an agent from its subagents'],
  'job-records.mjs': [['<top>:rt.turns.has', 'setJobStep:rt.turns.get'], 'identity and the ring'],
  'kept-jobs.mjs': [['stopJob:rt.turns.get', 'stopJob:running.executionOf'], 'process control: a job’s own Stop reaches the process'],
  'lint-delivery.mjs': [['lint:running.all'], 'every live turn, by id'],
  'live-admit.mjs': [
    ['<top>:rt.turns.has', 'putBack:running.executionOf'],
    'admission: a message enters only an idle process with no turn in it, and one it never took waits for it again',
  ],
  'live-buffer.mjs': [['liveSnapshots:running.all', 'watchStored:running.turnOf'], 'identity: live progress for active turns'],
  'live-process.mjs': [
    [
      '<top>:rt.turns.has',
      'processGone:rt.turns.has',
      'processGone:rt.turns.has',
      'processGone:running.executionOf',
      'recheckWaiting:running.executionOf',
      'waitingOnProcess:rt.turns.has',
      'waitingOnProcess:running.executionOf',
    ],
    'the live process itself, and whether its agent reads as free or waiting on it',
  ],
  'live-stop.mjs': [
    ['<top>:rt.turns.has', '<top>:running.executionOf', 'watchIdleStop:rt.turns.has', 'watchIdleStop:running.executionOf'],
    'process control: the idle Stop and its watchdog',
  ],
  'live-wakes.mjs': [['wakeAfterShutdown:running.executionOf'], 'process control: what held a process open, for the wake when Postbox ends it'],
  'live-text.mjs': [['watchSettles:running.all'], 'identity: live reply text for active turns'],
  'mcp-caller.mjs': [['callerOf:rt.turns.get', 'callerOf:running.executionOf'], 'identity: whose call it is'],
  'mcp.mjs': [['offered:rt.turns.get', 'one:rt.turns.get', 'one:rt.turns.get'], 'identity'],
  'mention-entries.mjs': [['<top>:running.turnFor', '<top>:running.turnOf'], 'identity'],
  'narrow-save.mjs': [['guardNarrowing:running.executionOf'], 'process control: a save that narrows a live process asks first, then stops it'],
  'message-queue.mjs': [['takePending:rt.turns.get'], 'admission'],
  'net-fetch-line.mjs': [['noteFetch:running.turnOf'], 'identity'],
  'newer-waiting.mjs': [['newerFromSender:rt.turns.get'], 'identity: only the turn still running'],
  'parent-word.mjs': [['listenParentWord:rt.turns.get'], 'identity: only the turn at work is told'],
  'permission-cards.mjs': [['<top>:running.executionOf'], 'identity'],
  'permissions-panel.mjs': [['runningOf:rt.turns.get', 'runningOf:rt.turns.has'], 'the ring'],
  'person-mentions.mjs': [['<top>:running.turnFor'], 'identity'],
  'prompt-asker.mjs': [['askerOf:rt.turns.get', 'askerOf:running.executionOf'], 'identity'],
  'remote/host-admin.mjs': [['stopTurnsOn:running.exitOf', 'stopTurnsOn:running.exitOf'], 'process control, host turns only'],
  'remote/host/relay.mjs': [
    [
      'endRelay:for-of:relay.turns',
      'endRelay:for-of:relay.turns',
      'fromOlder:relay.turns.has',
      'refused:[...relay.turns]',
      'relayedEnded:relay.turns.delete',
      'relayedEnded:relay.turns.size',
      'unreadable:relay.turns.has',
    ],
    'another map named turns: the relay’s host turns',
  ],
  'remote/placement.mjs': [['placedPatch:this.midTurn'], 'admission: moving a persona waits for a live process'],
  'remote/turns-resume.mjs': [
    ['autoResume:rt.turns.has', 'reattach:rt.turns.has', 'reattach:rt.turns.has', 'resume:rt.turns.has'],
    'admission: never resumed beside a live process',
  ],
  'review-comments.mjs': [['<top>:running.turnOf', '<top>:running.turnOf', 'reviewBlock:running.turnOf'], 'identity'],
  'review-turns.mjs': [['inHand:running.turnOf'], 'identity: the host turn this one goes on from'],
  'run-clock.mjs': [
    ['<top>:rt.turns.has', '<top>:running.executionOf', 'refuseStart:running.busy', 'stopHeldTurn:rt.turns.get', 'unconfirmedStops:rt.turns.has'],
    'process control and admission; its stops reach an idle process too (working)',
  ],
  'running.mjs': [
    [
      'all:this.turns.values',
      'begin:this.turns.has',
      'begin:this.turns.set',
      'busy:this.executions.get',
      'busy:this.turns.has',
      'closeExecution:this.executions.delete',
      'closeExecution:this.executions.get',
      'end:this.turns.delete',
      'end:this.turns.get',
      'executionOf:this.executions.get',
      'exit:this.turns.get',
      'exitsOfDeleted:this.executions.keys',
      'exitsOfDeleted:this.processExit',
      'midTurn:this.executions.has',
      'midTurn:this.turns.has',
      'openExecution:this.executions.has',
      'openExecution:this.executions.set',
      'processExit:this.executions.get',
      'retire:this.executions.get',
      'turnFor:this.turns.get',
      'turnOf:this.turns.get',
    ],
    'the turn’s own lifecycle, and busy: a turn, an exit, an attach or a retiring process',
  ],
  'runtime.mjs': [
    ['<top>:running.midTurn', 'deletePersona:running.processExit', 'stopJob:this.turns.get'],
    'admission, process control, and removal waits for the live process’s exit',
  ],
  'share-back.mjs': [['shareToConversation:rt.turns.values', 'summarizing:rt.turns.values'], 'identity'],
  'shutdown-turns.mjs': [
    ['<top>:running.executions.keys', 'failed:[...rt.turns]'],
    'process control: the shutdown stops every turn, and every process that ran on past its last',
  ],
  'side-threads.mjs': [
    ['<top>:rt.turns.get', '<top>:running.busy', 'agentWake:rt.turns.get', 'endChain:rt.turns.has', 'replyInOf:rt.turns.get'],
    'identity and admission',
  ],
  'store-outage.mjs': [
    [
      'dropOwned:rt.turns.values',
      'settleOrphanTurns:rt.turns.has',
      'settleOrphanTurns:running.executionOf',
      'stopForStore:rt.turns.get',
      'watchStore:rt.turns.has',
      'watchStore:rt.turns.keys',
      'watchStore:running.executions.keys',
    ],
    'process control, the outage’s sweep (an idle live process too) and the lifecycle',
  ],
  'subagent-end.mjs': [['endSubagent:rt.turns.get', 'endSubagent:rt.turns.has'], 'identity: a background subagent between turns isn’t reached yet'],
  'thread-erase.mjs': [['eraseThreads:rt.turns.has', 'eraseThreads:running.executionOf'], 'process control: erasing a conversation stops its live process too'],
  'stand-in-ask.mjs': [['ask:running.all'], 'identity: whether a turn whose work the stand-in reads still runs (#2590)'],
  'thread-summary.mjs': [['<top>:running.all'], 'identity'],
  'tool-ask.mjs': [['<top>:rt.turns.get'], 'identity'],
  'topic-open.mjs': [['post:rt.turns.get'], 'identity'],
  'turn-checks.mjs': [['stallSteps:running.executionOf'], 'identity: held steps while a live process runs'],
  'turn-run.mjs': [
    [
      '<top>:rt.turns.get',
      '<top>:rt.turns.has',
      '<top>:running.executionOf',
      '<top>:running.executionOf',
      'ended:running.executionOf',
      'takeQueued:running.turnOf',
    ],
    'admission: a message enters the idle live process, or waits behind it',
  ],
  'stop-ask.mjs': [
    ['jobsNow:rt.turns.get', 'jobsNow:running.executionOf', 'jobsOf:running.executionOf'],
    'process control: a Stop’s jobs in a live process, its own and those of the agents nested under it',
  ],
  'turn-stop.mjs': [
    ['<top>:rt.turns.get', 'idleStop:running.executionOf', 'stop:rt.turns.get', 'watchExit:running.executionOf'],
    'process control: Stop and the watchdog reach the process',
  ],
  'view-app/consent.mjs': [['showCard:rt.turns.get'], 'identity'],
  'wake-cards.mjs': [['needsCard:rt.turns.has'], 'the ring'],
  'work-detail.mjs': [['projectPage:[...row.turns]', 'workDetail:for-of:s.turns'], 'another list named turns: Work’s own rows'],
  'write-intent.mjs': [['<top>:rt.turns.get', '<top>:rt.turns.get', 'settledCall:rt.turns.get', 'settledCall:rt.turns.get'], 'identity'],
};

/** Every server file’s reads of the live-turn map. @param {string} dir @param {Record<string, string[]>} out */
function reads(dir, out = {}) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) reads(path, out);
    else if (name.endsWith('.mjs')) {
      const list = findReads(readFileSync(path, 'utf8'));
      if (list.length) out[relative(ROOT, path)] = list;
    }
  }
  return out;
}

test('#1975 every reader of the live-turn map has a kind, which says what it does between turns', () => {
  const expected = Object.fromEntries(Object.entries(KINDS).map(([file, [sites]]) => [file, sites]));
  assert.deepEqual(
    reads(ROOT),
    expected,
    'a read of the live-turn map was added, moved or removed: give it its kind here, from designs/508/1975-live-process.md’s table, and make it do what that kind does between turns',
  );
});

test('#1975 SF10: findReads catches live.all, this.midTurn, for-of, aliases, optional/multiline calls, and same-file add+remove swaps', () => {
  assert.deepEqual(findReads('class A {\n  running() {\n    return this.live.all();\n  }\n}'), ['running:live.all']);
  assert.deepEqual(findReads('class P {\n  placedPatch() {\n    return this.midTurn(id);\n  }\n}'), ['placedPatch:this.midTurn']);
  assert.deepEqual(findReads('function sweep(rt) {\n  for (const [id, t] of rt.turns) use(id, t);\n}'), ['sweep:for-of:rt.turns']);
  assert.deepEqual(findReads('function alias(rt) {\n  const t = rt.turns;\n  const { running } = rt;\n  return [t, running];\n}'), [
    'alias:alias:running',
    'alias:alias:turns',
  ]);
  assert.deepEqual(findReads('function opt(rt) {\n  rt.running?.all?.();\n  return rt.running\n    .turnOf?.(id);\n}'), [
    'opt:running.all',
    'opt:running.turnOf',
  ]);
  assert.deepEqual(
    findReads('function execs(rt) {\n  const m = rt.running.executions;\n  Object.values(rt.running.executions);\n  return rt.running.executions.get(id);\n}'),
    ['execs:Object.values(running.executions)', 'execs:alias:executions', 'execs:running.executions.get'],
  );
  // Same-file add+remove swap keeps the count at 1, but changes the recorded site.
  const before = findReads('function a(rt) {\n  return rt.turns.get(id);\n}\nfunction b(rt) {\n  return null;\n}');
  const after = findReads('function a(rt) {\n  return null;\n}\nfunction b(rt) {\n  return rt.turns.get(id);\n}');
  assert.equal(before.length, after.length);
  assert.notDeepEqual(before, after);
  // Comments and strings mentioning .turns are ignored.
  assert.deepEqual(findReads('// rt.turns.get(id)\nconst s = "rt.turns.has(id)";\n'), []);
});
