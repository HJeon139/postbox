// The compact Work pane reads exact totals and previews from the public ledger. The history route supplies the
// full entries when a person opens a turn, a file, or the detailed view.

import { RELEVANT_MAX, relevantRefs } from '../shared/room-refs.mjs';
import { fileState, flagged, summarize, turnLine } from '../shared/work.mjs';
import { fileGroups } from '../shared/work-groups.mjs';
import { hasWorkLine, ledgerIndex } from '../shared/work-index.mjs';
import { appsAndReviews } from '../shared/work-list.mjs';
import { workCommandPreview } from '../shared/work-live-fields.mjs';
import { httpError } from './helpers.mjs';
import { publicItems, publicState, publicWork } from './public-state.mjs';

const PREVIEW = 3;
const TURN_PAGE = 8;
const failed = (command) => command.state === 'failed' || command.state === 'denied';

/** Read only the work allowed by the project’s public-state boundary. */
function ledgerOf(store, convId) {
  if (!Object.hasOwn(store.state.threads, convId)) throw httpError(404, 'That conversation doesn’t exist. It may have been deleted.');
  const entries = publicWork(store.state, convId);
  if (!entries) throw httpError(404, 'This conversation’s work isn’t available.');
  return entries;
}

function latestTurns(entries, turns, before, turnId) {
  const lines = [];
  let total = 0;
  let collecting = !before;
  let nextBefore = null;
  const index = ledgerIndex(entries);
  for (let i = turns.length - 1; i >= 0; i--) {
    const { id, handle, startedAt } = turns[i];
    if (hasWorkLine(index, id)) {
      total++;
      const inPage = collecting && lines.length < TURN_PAGE;
      if (inPage || id === turnId) lines.push({ t: { id, handle, startedAt }, line: turnLine(entries, id) });
      if (inPage) nextBefore = id;
    }
    if (id === before) collecting = true;
  }
  return { turnCount: total, lines, nextBefore };
}

// Remote edits are named by file and host. One preview row stands for the same grouped file as the full screen.
function hostPreview(s) {
  const files = new Map();
  for (const e of s.edits) {
    const key = JSON.stringify([e.host?.id, e.path]);
    const row = files.get(key);
    if (!row) files.set(key, e);
    else if ((row.at ?? 0) < (e.at ?? 0)) files.set(key, { ...row, at: e.at });
  }
  const hosts = new Map();
  for (const t of s.turns) {
    if (t.host) hosts.set(JSON.stringify([t.host, t.handle]), { host: t.host, handle: t.handle });
  }
  const edits = [...files.values()].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, PREVIEW);
  return { hosts: [...hosts.values()].slice(0, 40), edits, editCount: files.size };
}

function previewOf(entries, git, query) {
  const s = summarize(entries, { git });
  const commands = [...s.commands].reverse();
  const errors = commands.filter(failed);
  const latest = s.turns.at(-1)?.id;
  const groups = fileGroups(
    s.files,
    (f) => fileState(f, git),
    (f) => flagged(f, git),
  ).map(({ state, files }) => ({
    state,
    files: files.slice(0, RELEVANT_MAX + PREVIEW).map((f) => ({
      id: f.id,
      rel: f.rel,
      added: f.added,
      deleted: f.deleted,
      binary: f.binary,
      lastAt: f.lastAt,
      review: flagged(f, git),
    })),
    total: files.length,
  }));
  const { list: _idle, ...idle } = s.idle;
  const shown = appsAndReviews(entries);
  return {
    groups,
    total: s.total,
    byState: s.byState,
    flagged: s.flagged,
    latestTurn: latest,
    git: { files: git?.files },
    commandCount: commands.length,
    failedCount: commands.filter((c) => c.state === 'failed').length,
    commands: [...errors, ...commands.filter((c) => !failed(c))].slice(0, PREVIEW).map(workCommandPreview),
    latestAlerts: errors.filter((c) => c.turnId === latest).length,
    failedNow: errors.some((c) => c.turnId === latest),
    shown: shown.slice(0, PREVIEW),
    shownCount: shown.length,
    externalCount: s.external.length,
    external: s.external.slice(-PREVIEW).reverse(),
    effort: s.effort,
    byAgent: s.byAgent.slice(0, 40),
    ...hostPreview(s),
    idle,
    ...latestTurns(entries, s.turns, query.get('before'), query.get('turn')),
  };
}

/** A bounded view of the same published ledger other Work reads use. */
export async function workOverview(store, convId, query, getGit) {
  const listed = ledgerOf(store, convId);
  const before = query.get('before');
  if (before) {
    const turns = listed.filter((row) => row.kind === 'turn');
    return { seq: store.state.seq, epoch: store.epoch, ...latestTurns(listed, turns, before, null) };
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
