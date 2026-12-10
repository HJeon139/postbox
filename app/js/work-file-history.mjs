// In full-screen Work, a file’s effort and the changes behind it.
import { formatCost, signed } from '/shared/work.mjs';
import { plural } from './dom.mjs';
import { dur } from './work-sections.mjs';

export function fileWorkLine(file, effort, turnId) {
  if (turnId) return `This turn’s change: ${signed(file.added, file.deleted)}, in ${plural(file.tools ?? 1, 'edit')}.`;
  if (!effort) return null;
  return [
    `Changed in ${plural(effort.turns, 'turn')} by ${file.handles.join(', ')}`,
    effort.ms ? `, ${dur(effort.ms)}` : '',
    effort.priced ? `, ${formatCost(effort.costUsd)}` : '',
    file.written > file.added ? `. +${file.written.toLocaleString('en-US')} lines written along the way, +${file.added.toLocaleString('en-US')} kept.` : '.',
  ].join('');
}

export async function extendChanges(page, url, load, repaint) {
  const cursor = page.before;
  const earlier = await load(`${url}:${cursor}`, `${url}&older=${encodeURIComponent(cursor)}`);
  if (!earlier || earlier.error || page.before !== cursor) return;
  page.before = earlier.before;
  page.rows.unshift(...earlier.rows);
  repaint();
}
