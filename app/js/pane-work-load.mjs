import { route } from './ui.mjs';
import { loadWork } from './work-load.mjs';

export function loadPaneWork(convId, r) {
  if (!r.at) void loadWork(convId, { overview: true, selected: r.turn ?? undefined });
}

export function reloadPaneWork(convId, fullKind, ch) {
  if (ch.type !== 'load' || fullKind === 'work') return;
  const r = route();
  if (r.threadId === convId && r.work) loadPaneWork(convId, r);
}
