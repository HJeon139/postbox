// Incremental per-conversation overview index (#2112): keeps exact totals, per-agent effort, idle-turn totals,
// command previews, remote-edit previews, and work-line turn positions as entries arrive (work.add) or change in
// place (work.patch via shared/state.mjs), so GET /api/threads/:id/work/overview and earlier-turns paging never walk
// the whole ledger on a live path.

const LINE_KINDS = new Set(['command', 'commit', 'edit', 'external', 'publish', 'read']);
const LASTING_KINDS = new Set(['change', 'commit', 'push', 'external', 'publish', 'edit']);
const TRIED_KINDS = new Set(['change', 'command']);
const isFailed = (c) => c.state === 'failed' || c.state === 'denied';
const sumTokens = (t) => (t ? (t.input ?? 0) + (t.output ?? 0) + (t.cacheRead ?? 0) + (t.cacheWrite ?? 0) : 0);

/** O(1) push/delete doubly-linked list ordered by ledger position (`seq`), with O(k) tail slice. */
function linkedList() {
  /** @type {any} */
  let head = null;
  /** @type {any} */
  let tail = null;
  const nodes = new Map();
  return {
    push(entry, seq) {
      if (nodes.has(entry.id)) return;
      let cur = tail;
      while (cur && cur.seq > seq) cur = cur.prev;
      const node = { entry, seq, prev: cur, next: cur ? cur.next : head };
      if (cur) {
        if (cur.next) cur.next.prev = node;
        else tail = node;
        cur.next = node;
      } else {
        if (head) head.prev = node;
        else tail = node;
        head = node;
      }
      nodes.set(entry.id, node);
    },
    delete(id) {
      const node = nodes.get(id);
      if (!node) return;
      nodes.delete(id);
      if (node.prev) node.prev.next = node.next;
      else head = node.next;
      if (node.next) node.next.prev = node.prev;
      else tail = node.prev;
    },
    lastN(n) {
      const out = [];
      for (let cur = tail; cur && out.length < n; cur = cur.prev) out.push(cur.entry);
      return out;
    },
  };
}

const emptyTotals = () => ({ turns: 0, ms: 0, toolCalls: 0, costUsd: 0, tokens: 0, pricedCount: 0 });

function addTurnDelta(bucket, t, sign) {
  bucket.turns += sign;
  bucket.ms += sign * (t.ms ?? 0);
  bucket.toolCalls += sign * (t.toolCalls ?? 0);
  bucket.costUsd += sign * (t.costUsd ?? 0);
  bucket.tokens += sign * sumTokens(t.tokens);
  if (typeof t.costUsd === 'number') bucket.pricedCount += sign;
}

function agentOf(ix, handle) {
  let a = ix.agents.get(handle);
  if (!a) {
    a = { handle, turns: 0, ms: 0, toolCalls: 0, costUsd: 0, tokens: 0, pricedCount: 0, commands: 0, failed: 0, written: 0, writtenDel: 0 };
    ix.agents.set(handle, a);
  }
  return a;
}

function markWorkLine(ix, meta) {
  if (meta.hasLine) return;
  meta.hasLine = true;
  const list = ix.workTurns;
  if (!list.length || list.at(-1).index < meta.index) {
    list.push(meta);
    return;
  }
  let pos = list.length;
  while (pos > 0 && list[pos - 1].index > meta.index) pos--;
  list.splice(pos, 0, meta);
}

function updateIdle(ix, meta) {
  const shouldBeIdle = meta.tried && !meta.lasting;
  if (shouldBeIdle === meta.idle) return;
  meta.idle = shouldBeIdle;
  addTurnDelta(ix.idle, meta.turn, shouldBeIdle ? 1 : -1);
}

function ingestChild(ix, meta, e, seq) {
  if (TRIED_KINDS.has(e.kind)) meta.tried = true;
  if (LASTING_KINDS.has(e.kind)) meta.lasting = true;
  updateIdle(ix, meta);
  if (LINE_KINDS.has(e.kind)) markWorkLine(ix, meta);
  if (e.kind === 'change') {
    ix.effort.written += e.added ?? 0;
    const a = agentOf(ix, e.handle);
    a.written += e.added ?? 0;
    a.writtenDel += e.deleted ?? 0;
    if (ix.files.has(e.fileId)) markWorkLine(ix, meta);
    else {
      const wait = ix.pendingChangesByFile.get(e.fileId);
      if (wait) wait.push(meta);
      else ix.pendingChangesByFile.set(e.fileId, [meta]);
    }
  } else if (e.kind === 'command') {
    ix.commandCount += 1;
    if (e.state === 'failed') ix.failedCount += 1;
    const a = agentOf(ix, e.handle);
    a.commands += 1;
    if (e.state === 'failed') a.failed += 1;
    ix.cmdSeq.set(e.id, seq);
    (isFailed(e) ? ix.failedList : ix.okList).push(e, seq);
  } else if (e.kind === 'external') {
    ix.external.push(e);
  } else if (e.kind === 'edit') {
    ix.editIds.add(e.id);
    const key = JSON.stringify([e.host?.id, e.path]);
    const row = ix.hostFiles.get(key);
    if (!row || (row.at ?? 0) < (e.at ?? 0)) ix.hostFiles.set(key, row ? { ...row, at: e.at } : e);
  }
}

function ingestEntry(ix, e, seq) {
  if (e.kind === 'file') {
    ix.files.set(e.id, e);
    const waiting = ix.pendingChangesByFile.get(e.id);
    if (waiting) {
      ix.pendingChangesByFile.delete(e.id);
      for (const meta of waiting) markWorkLine(ix, meta);
    }
    return;
  }
  if (e.kind === 'turn') {
    const index = ix.turns.length;
    ix.turns.push(e);
    const meta = { turn: e, index, tried: false, lasting: false, idle: false, hasLine: false };
    ix.turnById.set(e.id, meta);
    addTurnDelta(ix.effort, e, 1);
    addTurnDelta(agentOf(ix, e.handle), e, 1);
    if (e.host) ix.hosts.set(JSON.stringify([e.host, e.handle]), { host: e.host, handle: e.handle });
    const pending = ix.pendingByTurn.get(e.id);
    if (pending) {
      ix.pendingByTurn.delete(e.id);
      for (const [child, childSeq] of pending) ingestChild(ix, meta, child, childSeq);
    }
    return;
  }
  if (!e.turnId) return;
  const meta = ix.turnById.get(e.turnId);
  if (meta) ingestChild(ix, meta, e, seq);
  else {
    const list = ix.pendingByTurn.get(e.turnId);
    if (list) list.push([e, seq]);
    else ix.pendingByTurn.set(e.turnId, [[e, seq]]);
  }
}

/** @type {WeakMap<any[], any>} */
const summaries = new WeakMap();

function freshIndex() {
  return {
    seen: 0,
    turns: [],
    turnById: new Map(),
    workTurns: [],
    pendingByTurn: new Map(),
    pendingChangesByFile: new Map(),
    files: new Map(),
    commandCount: 0,
    failedCount: 0,
    failedList: linkedList(),
    okList: linkedList(),
    cmdSeq: new Map(),
    editIds: new Set(),
    external: [],
    effort: { ...emptyTotals(), written: 0 },
    idle: emptyTotals(),
    agents: new Map(),
    hostFiles: new Map(),
    hosts: new Map(),
  };
}

/** Returns the incremental overview index for `entries`, ingesting only entries pushed since the last call. */
export function overviewIndex(entries) {
  let ix = summaries.get(entries);
  if (!ix || ix.seen > entries.length) {
    ix = freshIndex();
    summaries.set(entries, ix);
  }
  for (; ix.seen < entries.length; ix.seen++) ingestEntry(ix, entries[ix.seen], ix.seen);
  return ix;
}

/** Captures the mutable fields of an entry before `work.patch` mutates it in place, or null if not indexed. */
export function snapshotWorkEntry(entries, e) {
  if (!entries || !e || !summaries.has(entries)) return null;
  if (e.kind === 'turn') return { kind: 'turn', handle: e.handle, host: e.host, ms: e.ms, toolCalls: e.toolCalls, costUsd: e.costUsd, tokens: e.tokens };
  if (e.kind === 'command') return { kind: 'command', handle: e.handle, state: e.state };
  if (e.kind === 'edit') return { kind: 'edit', host: e.host, path: e.path, at: e.at };
  return null;
}

/** Applies a `work.patch` mutation to the conversation’s cached overview index in O(1). */
export function noteWorkPatched(entries, before, e) {
  const ix = summaries.get(entries);
  if (!ix || !before) return;
  if (before.kind === 'turn') {
    const meta = ix.turnById.get(e.id);
    if (!meta) return;
    addTurnDelta(ix.effort, before, -1);
    addTurnDelta(ix.effort, e, 1);
    addTurnDelta(agentOf(ix, before.handle), before, -1);
    addTurnDelta(agentOf(ix, e.handle), e, 1);
    if (meta.idle) {
      addTurnDelta(ix.idle, before, -1);
      addTurnDelta(ix.idle, e, 1);
    }
    if (e.host) ix.hosts.set(JSON.stringify([e.host, e.handle]), { host: e.host, handle: e.handle });
  } else if (before.kind === 'command') {
    if (!ix.cmdSeq.has(e.id)) return;
    const wasFailed = before.state === 'failed';
    const nowFailed = e.state === 'failed';
    if (wasFailed !== nowFailed) {
      const delta = nowFailed ? 1 : -1;
      ix.failedCount += delta;
      agentOf(ix, e.handle).failed += delta;
    }
    if (isFailed(before) !== isFailed(e)) {
      (isFailed(before) ? ix.failedList : ix.okList).delete(e.id);
      (isFailed(e) ? ix.failedList : ix.okList).push(e, ix.cmdSeq.get(e.id) ?? ix.seen);
    }
  } else if (before.kind === 'edit') {
    if (!ix.editIds.has(e.id)) return;
    const key = JSON.stringify([e.host?.id, e.path]);
    const row = ix.hostFiles.get(key);
    if (!row || (row.at ?? 0) < (e.at ?? 0)) ix.hostFiles.set(key, row ? { ...row, at: e.at } : e);
  }
}
