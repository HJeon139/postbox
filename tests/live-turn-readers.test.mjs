// #1975, slice 2 (designs/508/1975-live-process.md, “Every reader of the live-turn map, between turns”): once a Claude
// Code process outlives its turn, the live-turn map has no entry between turns while a process still runs. Every
// reader of it was given a kind, which says what it does then. A new reader must say which kind it is: this test lists
// each file’s reads, through the map (`.turns`) and through Running’s readers, and fails when a count changes.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';

const ROOT = new URL('../server/', import.meta.url).pathname;
const READ =
  /\b\w+\.turns\??\.(has|get|set|delete|values|entries|keys)\(|\b\w+\.turns\??\.size\b|\[\.\.\.\w+\.turns\]|\brunning\??\.(turnOf|busy|all|turnFor|midTurn|exitOf|executionOf|processExit)\(/g;

// Each file’s reads, and their kind, as the note’s table names them: what each does between turns.
const KINDS = {
  'agent-commands.mjs': [1, 'admission: a slash command waits for the process to close'],
  'app-hints.mjs': [1, 'identity'],
  'apps.mjs': [1, 'identity'],
  'ask-again.mjs': [1, 'identity'],
  'ask-question.mjs': [2, 'identity'],
  'block-unread.mjs': [2, 'identity'],
  'card-needs.mjs': [4, 'identity and the ring'],
  'claude-mirror.mjs': [2, 'identity: the live process’s own lines are skipped too'],
  'delivery.mjs': [1, 'admission: a live process keeps the session busy (2a)'],
  'job-records.mjs': [2, 'identity and the ring'],
  'kept-jobs.mjs': [2, 'process control: a job’s own Stop reaches the process'],
  'lint-delivery.mjs': [1, 'every live turn, by id'],
  'live-process.mjs': [6, 'the live process itself'],
  'live-wakes.mjs': [1, 'process control: what held a process open, for the wake when Postbox ends it'],
  'live-stop.mjs': [4, 'process control: the idle Stop and its watchdog'],
  'mcp-caller.mjs': [2, 'identity: whose call it is'],
  'mcp.mjs': [3, 'identity'],
  'mention-entries.mjs': [2, 'identity'],
  'newer-waiting.mjs': [1, 'identity: only the turn still running'],
  'message-queue.mjs': [1, 'admission'],
  'net-fetch-line.mjs': [1, 'identity'],
  'permission-cards.mjs': [1, 'identity'],
  'permission-prompt.mjs': [1, 'a backend lookup with a fallback'],
  'permissions-panel.mjs': [2, 'the ring'],
  'person-mentions.mjs': [1, 'identity'],
  'prompt-claim.mjs': [2, 'identity'],
  'remote/host/relay.mjs': [5, 'another map named turns: the relay’s host turns'],
  'remote/host-admin.mjs': [2, 'process control, host turns only'],
  'remote/turns-resume.mjs': [4, 'admission: never resumed beside a live process'],
  'review-comments.mjs': [2, 'identity'],
  'run-clock.mjs': [5, 'process control and admission; its stops reach an idle process too (working)'],
  'running.mjs': [9, 'the turn’s own lifecycle'],
  'runtime.mjs': [3, 'admission, process control, and removal waits for the live process’s exit'],
  'share-back.mjs': [2, 'identity'],
  'side-threads.mjs': [5, 'identity and admission'],
  'store-outage.mjs': [6, 'process control, the outage’s sweep (an idle live process too) and the lifecycle'],
  'subagent-end.mjs': [2, 'identity: a background subagent between turns isn’t reached yet'],
  'thread-erase.mjs': [2, 'process control: erasing a conversation stops its live process too'],
  'thread-summary.mjs': [1, 'identity'],
  'tool-ask.mjs': [1, 'identity'],
  'topic-open.mjs': [1, 'identity'],
  'turn-run.mjs': [4, 'admission: a message waits behind the live process'],
  'turn-stop.mjs': [6, 'process control: Stop, the watchdog and shutdown reach the process, and a Stop’s jobs in a live process'],
  'view-app/consent.mjs': [1, 'identity'],
  'wake-cards.mjs': [1, 'the ring'],
  'write-intent.mjs': [4, 'identity'],
};

/** Every server file’s reads of the live-turn map. @param {string} dir @param {Record<string, number>} out */
function reads(dir, out = {}) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) reads(path, out);
    else if (name.endsWith('.mjs')) {
      const n = readFileSync(path, 'utf8').match(READ)?.length ?? 0;
      if (n) out[relative(ROOT, path)] = n;
    }
  }
  return out;
}

test('#1975 every reader of the live-turn map has a kind, which says what it does between turns', () => {
  const counts = Object.fromEntries(Object.entries(KINDS).map(([file, [n]]) => [file, n]));
  assert.deepEqual(
    reads(ROOT),
    counts,
    'a read of the live-turn map was added, moved or removed: give it its kind here, from designs/508/1975-live-process.md’s table, and make it do what that kind does between turns',
  );
});
