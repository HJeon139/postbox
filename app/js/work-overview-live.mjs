// The compact pane keeps the last authoritative overview and applies the entries it hears after its sequence.
// Git refreshes, archive and resync replace the baseline. History pages never replay Work events into it.

import { RELEVANT_MAX } from '../../shared/room-refs.mjs';
import { fileState, flagged, turnLine } from '../../shared/work.mjs';
import { FILE_STATES } from '../../shared/work-groups.mjs';
import { ledgerIndex } from '../../shared/work-index.mjs';
import { workCommandPreview } from '../../shared/work-live-fields.mjs';

const SHORT = 3;
const failed = (c) => c?.state === 'failed' || c?.state === 'denied';
const fileOrder = (a, b) => Number(b.review) - Number(a.review) || (b.lastAt ?? 0) - (a.lastAt ?? 0);
const totals = () => ({ files: 0, added: 0, deleted: 0 });

function countFile(into, row, direction) {
  into.files += direction;
  into.added += direction * (row.added ?? 0);
  into.deleted += direction * (row.deleted ?? 0);
}

function takeFile(s, previous) {
  const group = s.groups.find((g) => g.state === previous.state);
  if (group) {
    group.files = group.files.filter((f) => f.id !== previous.id);
    group.total--;
    if (!group.total) s.groups.splice(s.groups.indexOf(group), 1);
  }
  countFile(s.byState[previous.state], previous, -1);
  if (previous.state !== 'unchanged') countFile(s.total, previous, -1);
  if (previous.review) s.flagged--;
}

function fileChanged(s, row, previous) {
  if (previous) takeFile(s, previous);
  const state = fileState(row, s.git);
  const review = flagged(row, s.git);
  if (review) s.flagged++;
  countFile((s.byState[state] ??= totals()), row, 1);
  if (state === 'unchanged') return;
  countFile(s.total, row, 1);
  let group = s.groups.find((g) => g.state === state);
  if (!group) s.groups.push((group = { state, files: [], total: 0 }));
  group.total++;
  const { id, rel, added, deleted, binary, lastAt } = row;
  group.files = [{ id, rel, added, deleted, binary, review, lastAt }, ...group.files].sort(fileOrder).slice(0, RELEVANT_MAX + SHORT);
  s.groups.sort(
    (a, b) => Number(Boolean(b.files[0]?.review)) - Number(Boolean(a.files[0]?.review)) || FILE_STATES.indexOf(a.state) - FILE_STATES.indexOf(b.state),
  );
}

function commandChanged(s, entry, before, added) {
  if (added) s.commandCount++;
  s.failedCount += Number(entry.state === 'failed') - Number(before?.state === 'failed');
  if (entry.turnId === s.latestTurn) {
    s.latestAlerts += Number(failed(entry)) - Number(failed(before));
    s.failedNow = s.latestAlerts > 0;
  }

  const { id } = entry;
  const existing = s.commands.findIndex((c) => c.id === id);
  if (existing < 0 && !added && !failed(entry)) return;
  const row = workCommandPreview(entry);
  if (existing < 0) s.commands.unshift(row);
  else s.commands[existing] = row;
  s.commands = s.commands.sort((a, b) => Number(failed(b)) - Number(failed(a))).slice(0, SHORT);
}

function shownChanged(s, entry) {
  if (entry.what !== 'app' && entry.type !== 'review') return;
  const matches = (p) =>
    entry.what === 'app' ? p.what === 'app' && p.blockId === entry.blockId : p.threadId === entry.threadId && p.blockId === entry.blockId;
  if (!s.shown.some(matches)) s.shownCount++;
  s.shown = [entry, ...s.shown.filter((p) => !matches(p))].slice(0, SHORT);
}

function turnChanged(s, entries, entry) {
  const id = entry.kind === 'turn' ? entry.id : entry.turnId;
  if (!id) return;
  const t = ledgerIndex(entries).byId.get(id);
  if (!t) return;
  const line = turnLine(entries, id);
  if (!line) return;
  const prior = s.lines.find((x) => x.t.id === id);
  if (prior) {
    prior.line = line;
    return;
  }
  if (s.latestTurn === id && !s.newTurns?.has(id)) (s.newTurns ??= new Map()).set(id, false);
  if (!s.newTurns?.has(id)) return;
  if (!s.newTurns.get(id)) s.turnCount++;
  s.newTurns.set(id, true);
  s.lines = [{ t, line }, ...s.lines].sort((a, b) => (b.t.startedAt ?? 0) - (a.t.startedAt ?? 0)).slice(0, s.lines.length > 8 ? 9 : 8);
  s.nextBefore = s.lines.at(-1)?.t.id ?? null;
}

function turnEffort(s, entry, previous, added) {
  const sum = (tokens) => (tokens?.input ?? 0) + (tokens?.output ?? 0) + (tokens?.cacheRead ?? 0) + (tokens?.cacheWrite ?? 0);
  let by = s.byAgent.find((a) => a.handle === entry.handle);
  if (!by) s.byAgent.push((by = { handle: entry.handle }));
  for (const into of [s.effort, by]) {
    if (added) into.turns = (into.turns ?? 0) + 1;
    for (const key of ['ms', 'toolCalls', 'costUsd']) into[key] = (into[key] ?? 0) + (entry[key] ?? 0) - (previous?.[key] ?? 0);
    into.tokens = (into.tokens ?? 0) + sum(entry.tokens) - sum(previous?.tokens);
    into.priced ||= typeof entry.costUsd === 'number';
  }
}

function applyRow(s, entry, previous, entries, added) {
  switch (entry.kind) {
    case 'command':
      commandChanged(s, entry, previous, added);
      break;
    case 'file':
      if (added || previous) {
        const before = previous && { ...previous, state: fileState(previous, s.git), review: flagged(previous, s.git) };
        fileChanged(s, entry, before);
      }
      break;
    case 'publish':
      if (added) shownChanged(s, entry);
      break;
    case 'external':
      if (added) {
        s.externalCount++;
        s.external = [entry, ...s.external].slice(0, SHORT);
      } else s.external = s.external.map((x) => (x.id === entry.id ? entry : x));
      break;
    case 'change':
      if (added) s.effort.written += entry.added ?? 0;
      break;
    case 'reader':
      // The standing-ask reader’s calls have no turn: their cost counts in all, and no agent’s (#2310).
      if (added) {
        s.effort.costUsd = (s.effort.costUsd ?? 0) + (entry.costUsd ?? 0);
        s.effort.priced ||= typeof entry.costUsd === 'number';
      }
      break;
    case 'turn':
      if (added) {
        s.latestTurn = entry.id;
        s.latestAlerts = 0;
        s.failedNow = false;
        (s.newTurns ??= new Map()).set(entry.id, false);
      }
      turnEffort(s, entry, previous, added);
      break;
  }
  turnChanged(s, entries, entry);
}

export function applyWorkOverview(s, event, entries) {
  const { seq, type, data, known } = event;
  if (seq <= s.seq || s.earlier) return;
  if (type === 'work.add') applyRow(s, data.entry, null, entries, true);
  else {
    const previous = data.prior ?? known ?? s.commands.find((cmd) => cmd.id === data.id);
    if (previous) applyRow(s, { kind: 'command', ...previous, ...data.patch }, previous, entries, false);
    else if (data.prior === undefined) s.stale = true;
  }
  s.seq = seq;
}
