// The compact Work pane reads exact totals and previews from the public ledger, using the incremental overview index
// (shared/work-overview-index.mjs) so live reads and earlier-turns paging never walk the whole ledger (#2112).

import { RELEVANT_MAX, relevantRefs } from '../shared/room-refs.mjs';
import { fileState, flagged, STATES, turnLine } from '../shared/work.mjs';
import { fileGroups } from '../shared/work-groups.mjs';
import { ledgerIndex } from '../shared/work-index.mjs';
import { appsAndReviews } from '../shared/work-list.mjs';
import { workCommandPreview } from '../shared/work-live-fields.mjs';
import { overviewIndex } from '../shared/work-overview-index.mjs';
import { httpError } from './helpers.mjs';
import { publicItems, publicState, publicWork } from './public-state.mjs';

const PREVIEW = 3;
const TURN_PAGE = 8;
const failed = (command) => command.state === 'failed' || command.state === 'denied';
const zero = () => ({ files: 0, added: 0, deleted: 0 });
const addFile = (into, f) => {
  into.files += 1;
  into.added += f.added ?? 0;
  into.deleted += f.deleted ?? 0;
};

/** Read only the work allowed by the project’s public-state boundary. */
function ledgerOf(store, convId) {
  if (!Object.hasOwn(store.state.threads, convId)) throw httpError(404, 'That conversation doesn’t exist. It may have been deleted.');
  const entries = publicWork(store.state, convId);
  if (!entries) throw httpError(404, 'This conversation’s work isn’t available.');
  return entries;
}

/** Binary search for the last workTurn whose turn index is strictly less than `limit`. */
function lastBefore(workTurns, limit) {
  let lo = 0;
  let hi = workTurns.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (workTurns[mid].index < limit) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

function latestTurns(entries, ix, before, turnId) {
  const lines = [];
  let nextBefore = null;
  let start = ix.workTurns.length - 1;
  if (before) {
    const beforeMeta = ix.turnById.get(before);
    start = beforeMeta ? lastBefore(ix.workTurns, beforeMeta.index) : -1;
  }
  let sawSelected = false;
  for (let i = start; i >= 0 && lines.length < TURN_PAGE; i--) {
    const { id, handle, startedAt } = ix.workTurns[i].turn;
    lines.push({ t: { id, handle, startedAt }, line: turnLine(entries, id) });
    nextBefore = id;
    if (id === turnId) sawSelected = true;
  }
  if (turnId && !sawSelected) {
    const meta = ix.turnById.get(turnId);
    if (meta?.hasLine) {
      const { id, handle, startedAt } = meta.turn;
      lines.push({ t: { id, handle, startedAt }, line: turnLine(entries, id) });
    }
  }
  return { turnCount: ix.workTurns.length, lines, nextBefore };
}

function summarizeFiles(ix, git) {
  const files = [...ix.files.values()];
  const byState = Object.fromEntries(STATES.map((s) => [s, zero()]));
  const total = zero();
  const keptByAgent = new Map();
  let flaggedCount = 0;
  for (const f of files) {
    const st = fileState(f, git);
    addFile(byState[st], f);
    if (st !== 'unchanged') addFile(total, f);
    if (flagged(f, git)) flaggedCount += 1;
    if (f.lastHandle != null) {
      let k = keptByAgent.get(f.lastHandle);
      if (!k) {
        k = zero();
        keptByAgent.set(f.lastHandle, k);
      }
      addFile(k, f);
    }
  }
  const groups = fileGroups(
    files,
    (f) => fileState(f, git),
    (f) => flagged(f, git),
  ).map(({ state, files: groupFiles }) => ({
    state,
    files: groupFiles.slice(0, RELEVANT_MAX + PREVIEW).map((f) => ({
      id: f.id,
      rel: f.rel,
      added: f.added,
      deleted: f.deleted,
      binary: f.binary,
      lastAt: f.lastAt,
      review: flagged(f, git),
    })),
    total: groupFiles.length,
  }));
  return { groups, total, byState, flagged: flaggedCount, keptByAgent };
}

function byAgentOf(ix, keptByAgent) {
  const handles = new Set([...ix.agents.keys(), ...keptByAgent.keys()]);
  const rows = [];
  for (const h of handles) {
    const a = ix.agents.get(h);
    const k = keptByAgent.get(h) ?? zero();
    rows.push({
      handle: h,
      turns: a?.turns ?? 0,
      ms: a?.ms ?? 0,
      toolCalls: a?.toolCalls ?? 0,
      costUsd: a?.costUsd ?? 0,
      tokens: a?.tokens ?? 0,
      ...(a?.pricedCount ? { priced: true } : {}),
      commands: a?.commands ?? 0,
      failed: a?.failed ?? 0,
      written: a?.written ?? 0,
      writtenDel: a?.writtenDel ?? 0,
      ...k,
    });
  }
  return rows.sort((a, b) => b.added + b.deleted - (a.added + a.deleted) || b.turns - a.turns).slice(0, 40);
}

function previewOf(entries, git, query) {
  const ix = overviewIndex(entries);
  const { groups, total, byState, flagged: flaggedCount, keptByAgent } = summarizeFiles(ix, git);
  const latest = ix.turns.at(-1)?.id;
  const failedPreview = ix.failedList.lastN(PREVIEW);
  const commands = (failedPreview.length < PREVIEW ? [...failedPreview, ...ix.okList.lastN(PREVIEW - failedPreview.length)] : failedPreview).map(
    workCommandPreview,
  );
  const latestEntries = latest ? (ledgerIndex(entries).byTurn.get(latest) ?? []) : [];
  let latestAlerts = 0;
  for (const e of latestEntries) if (e.kind === 'command' && failed(e)) latestAlerts += 1;
  const shown = appsAndReviews(entries);
  const edits = [...ix.hostFiles.values()].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, PREVIEW);
  return {
    groups,
    total,
    byState,
    flagged: flaggedCount,
    latestTurn: latest,
    git: { files: git?.files },
    commandCount: ix.commandCount,
    failedCount: ix.failedCount,
    commands,
    latestAlerts,
    failedNow: latestAlerts > 0,
    shown: shown.slice(0, PREVIEW),
    shownCount: shown.length,
    externalCount: ix.external.length,
    external: ix.external.slice(-PREVIEW).reverse(),
    effort: {
      turns: ix.effort.turns,
      ms: ix.effort.ms,
      toolCalls: ix.effort.toolCalls,
      costUsd: ix.effort.costUsd,
      tokens: ix.effort.tokens,
      priced: ix.effort.pricedCount > 0,
      written: ix.effort.written,
      kept: total.added,
    },
    byAgent: byAgentOf(ix, keptByAgent),
    hosts: [...ix.hosts.values()].slice(0, 40),
    edits,
    editCount: ix.hostFiles.size,
    idle: {
      turns: ix.idle.turns,
      ms: ix.idle.ms,
      toolCalls: ix.idle.toolCalls,
      costUsd: ix.idle.costUsd,
      tokens: ix.idle.tokens,
      priced: ix.idle.pricedCount > 0,
    },
    ...latestTurns(entries, ix, query.get('before'), query.get('turn')),
  };
}

/** A bounded view of the same published ledger other Work reads use. */
export async function workOverview(store, convId, query, getGit) {
  const listed = ledgerOf(store, convId);
  const before = query.get('before');
  if (before) {
    const ix = overviewIndex(listed);
    return { seq: store.state.seq, epoch: store.epoch, ...latestTurns(listed, ix, before, null) };
  }
  let git = null;
  let gitError = '';
  try {
    git = await getGit(convId);
  } catch (error) {
    gitError = error.message;
  }
  const entries = ledgerOf(store, convId);
  const state = publicState(store.state);
  const relevant = relevantRefs(state, convId, publicItems(store.state, convId) ?? []);
  return { seq: store.state.seq, epoch: store.epoch, gitError, relevant, ...previewOf(entries, git, query) };
}
