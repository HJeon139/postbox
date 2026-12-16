import { PERMISSIONS } from '/shared/agent-facts.mjs';
import { h } from './dom.mjs';

/**
 * The permission modes the sheet offers: the harness judges, or it runs everything. Postbox’s own permission layer, with
 * Ask me and Accept edits, is going, so the harness decides and Postbox shows what it did.
 */
/** @type {[string, string, string][]} */
export const SHEET_MODES = [
  ['auto', 'Auto (the harness judges)', 'Its harness judges each call in its own Auto mode, and asks you only when it can’t decide.'],
  ['bypass', 'Run everything', PERMISSIONS.find(([id]) => id === 'bypass')?.[2] ?? ''],
];
export function seg(label, options, value, onPick) {
  return h(
    'div.seg',
    { role: 'radiogroup', 'aria-label': label },
    options.map(([id, name]) =>
      h(
        'button',
        {
          type: 'button',
          role: 'radio',
          'aria-checked': String(value === id),
          onclick: () => onPick(id),
        },
        name,
      ),
    ),
  );
}
