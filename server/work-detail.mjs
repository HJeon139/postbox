// Full-screen Work reads one window per list. A direct link centers its list on the target, and a
// continuation names the first or last row already drawn, so new rows don’t shift the cursor.

import { fileEffort, flagged, summarize } from '../shared/work.mjs';
import { ledgerIndex } from '../shared/work-index.mjs';
import { workCommandPreview } from '../shared/work-live-fields.mjs';
import { commitStatus, headIds, settledIds } from '../shared/work-local-only.mjs';
import { httpError } from './helpers.mjs';
import { publicWork } from './public-state.mjs';

const PAGE = 50;
const gitByStore = new WeakMap();
const lastProjection = new WeakMap();
const newestFirst = new Set(['files', 'remote']);
const orderByTime = (a, b) => (a.at ?? 0) - (b.at ?? 0);

/** @param {any[]} edits */
function remoteFiles(edits) {
  const byFile = new Map();
  for (const e of edits) {
    const key = JSON.stringify([e.host?.id, e.path]);
    const row = byFile.get(key);
    if (row) {
      row.tools += e.tools ?? 1;
      row.handles.add(e.handle);
      row.turns.add(e.turnId);
      row.at = Math.max(row.at ?? 0, e.at ?? 0);
      row.outside ||= e.outside;
    } else byFile.set(key, { ...e, tools: e.tools ?? 1, handles: new Set([e.handle]), turns: new Set([e.turnId]) });
  }
  return [...byFile.values()].sort((a, b) => -orderByTime(a, b));
}

function lists(s, git) {
  return {
    files: s.files.sort((a, b) => Number(flagged(b, git)) - Number(flagged(a, git)) || (b.lastAt ?? 0) - (a.lastAt ?? 0)),
    remote: remoteFiles(s.edits),
    vcs: [...s.branches, ...s.commits, ...s.pushes].sort(orderByTime),
    external: s.external,
    shown: s.publishes,
    commands: s.commands,
    idle: s.idle.list,
    reads: s.reads,
  };
}

function windowOf(rows, key, q) {
  const before = q.get('older');
  const after = q.get('newer');
  const cursor = before ?? after ?? q.get('at');
  const at = cursor === null ? -1 : rows.findIndex((row) => (row.changeId ?? row.id) === cursor);
  if ((before !== null || after !== null) && at < 0) throw httpError(409, 'Work changed. Open the list again.');
  const end = before !== null ? at : rows.length;
  let from = initialStart(rows.length, at, key);
  if (before !== null) from = Math.max(0, end - PAGE);
  if (after !== null) from = at + 1;
  return { start: from, total: rows.length, rows: rows.slice(from, Math.min(end, from + PAGE)) };
}

/**
 * A refresh of a list the person has scrolled through answers the span they loaded, from its first drawn row to its
 * last, so each row drawn again carries what changed, Git’s answer included. With `tail`, the drawn rows reached the
 * end new rows arrive at, and up to a page of those joins them. The span is only what was loaded, so the answer
 * stays as bounded as the scrolling. A drawn row that’s gone answers 409, as a stale cursor does.
 */
function spanOf(rows, key, q) {
  const ids = [q.get(`first.${key}`), q.get(`last.${key}`)];
  const [a, b] = ids.map((id) => rows.findIndex((row) => (row.changeId ?? row.id) === id));
  if (a < 0 || b < 0) throw httpError(409, 'Work changed. Open the list again.');
  const tail = q.has(`tail.${key}`);
  let from = Math.min(a, b);
  let end = Math.max(a, b) + 1;
  if (tail && newestFirst.has(key)) from = Math.max(0, from - PAGE);
  if (tail && !newestFirst.has(key)) end = Math.min(rows.length, end + PAGE);
  return { start: from, total: rows.length, rows: rows.slice(from, end) };
}

function initialStart(length, at, key) {
  if (at >= 0) return Math.max(0, Math.min(at - PAGE / 2, length - PAGE));
  return newestFirst.has(key) ? 0 : Math.max(0, length - PAGE);
}

function projectPage(page, key, index, git, marks, now) {
  page.rows = page.rows.map((row) => {
    if (key === 'commands') {
      const { command, ...fields } = row;
      const preview = workCommandPreview(row).command;
      return { ...fields, command: preview, commandPreview: preview !== command };
    }
    if (key === 'remote') return { ...row, handles: [...row.handles], turns: [...row.turns] };
    if (key === 'vcs' && row.kind === 'commit') {
      const status = commitStatus(row, git, now);
      return { ...row, ...status, localOnly: status.localOnly && !marks.settled.has(row.id), head: marks.heads.has(row.id) };
    }
    if (key === 'idle') {
      const entries = index.byTurn.get(row.id) ?? [];
      const commands = entries.filter((entry) => entry.kind === 'command');
      return {
        ...row,
        idleCounts: {
          commands: commands.length,
          failed: commands.filter((entry) => entry.state === 'failed').length,
          files: entries.filter((entry) => entry.kind === 'change').length,
        },
      };
    }
    return row;
  });
  return page;
}

function gitFor(store, convId, refresh, getGit) {
  if (!gitByStore.has(store)) gitByStore.set(store, new Map());
  const rooms = gitByStore.get(store);
  if (refresh || !rooms.has(convId)) {
    const read = getGit(convId).then(
      (git) => ({ git, gitError: '' }),
      (error) => ({ git: null, gitError: error.message }),
    );
    rooms.delete(convId);
    rooms.set(convId, read);
    if (rooms.size > 8) rooms.delete(rooms.keys().next().value);
  }
  return rooms.get(convId);
}

function ledgerOf(store, convId) {
  const entries = publicWork(store.state, convId);
  if (!Object.hasOwn(store.state.threads, convId) || !entries) throw httpError(404, 'This conversation’s work isn’t available.');
  return entries;
}

function fileHistory(store, convId, q) {
  const entries = ledgerOf(store, convId);
  const fileId = q.get('file');
  const { files } = ledgerIndex(entries);
  if (!files.has(fileId)) throw httpError(404, 'That file isn’t in this conversation’s work.');
  const changes = entries.filter((row) => row.kind === 'change' && row.fileId === fileId);
  const { start, total, rows } = windowOf(changes, 'changes', q);
  return { total, rows, before: start ? rows[0]?.id : null, effort: fileEffort(entries, fileId) };
}

// Keep only the last projection per store. Scrolling through a quiet room can reuse the sorted
// lists, without keeping a second full copy of every ledger that someone opened Work in.
function projection(store, entries, git, turnId, handle) {
  const seq = store.state.seq;
  const last = lastProjection.get(store);
  if (last?.entries === entries && last.seq === seq && last.git === git && last.turnId === turnId && last.handle === handle) return last;
  const summary = summarize(entries, { git, turnId, handle });
  const next = { seq, entries, git, turnId, handle, summary, sections: lists(summary, git), heads: headIds(entries, git), settled: settledIds(entries, git) };
  lastProjection.set(store, next);
  return next;
}

/** @param {{ state: any, epoch: string }} store @param {string} convId @param {URLSearchParams} q
 * @param {(id: string) => Promise<any>} getGit @param {number} [now] */
export async function workDetail(store, convId, q, getGit, now = Date.now()) {
  ledgerOf(store, convId);
  const only = q.get('detail');
  if (only === 'changes') return fileHistory(store, convId, q);
  const { git, gitError } = await gitFor(store, convId, !only && !q.has('cachedGit'), getGit);
  const entries = ledgerOf(store, convId);
  const index = ledgerIndex(entries);
  const turnId = q.get('turn');
  const marks = projection(store, entries, git, turnId, q.get('handle'));
  const { summary: s, sections } = marks;
  if (only && !Object.hasOwn(sections, only)) throw httpError(400, 'That Work list isn’t available.');
  const pages = Object.fromEntries(
    Object.entries(sections)
      .filter(([key]) => !only || key === only)
      .map(([key, rows]) => [key, projectPage(!only && q.has(`first.${key}`) ? spanOf(rows, key, q) : windowOf(rows, key, q), key, index, git, marks, now)]),
  );
  const base = { epoch: store.epoch, seq: store.state.seq, pages };
  if (only) return base;
  const { list: _idle, ...idle } = s.idle;
  const hosts = new Map();
  for (const row of s.turns) {
    if (row.host) hosts.set(JSON.stringify([row.host, row.handle]), { host: row.host, handle: row.handle });
  }
  return {
    ...base,
    summary: { total: s.total, byState: s.byState, effort: s.effort, flagged: s.flagged, idle, byAgent: s.byAgent },
    handles: turnId ? [] : [...new Set(entries.filter((e) => e.kind === 'turn').map((e) => e.handle))],
    turn: turnId && index.byId.get(turnId)?.kind === 'turn' ? index.byId.get(turnId) : null,
    hosts: [...hosts.values()],
    commits: s.commits.length,
    git: git ? { files: git.files, repos: git.repos } : null,
    gitError,
  };
}
