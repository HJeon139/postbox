// Tabs of Settings (app/js/sheets.mjs, openSettings) that stand on their own: Appearance, light or dark, and
// Backends, which shows each backend’s quota (quota-details.mjs), how many temporary agents start at once on this
// computer (#2576), how real agents reach Postbox’s tools and what this computer has.

import { HELPERS_AT_ONCE, RANGES } from '/shared/remote-settings.mjs';
import { checkField } from './check-field.mjs';
import { api, pageConfig, S } from './client.mjs';
import { h } from './dom.mjs';
import { quotaDetails } from './quota-details.mjs';

/** @param {() => void} paint  repaints the tabs, once the choice is saved */
export const appearance = (paint) => {
  const pref = S().settings.theme ?? 'system';
  return [
    h(
      'div.field',
      h('span.label', 'Mode'),
      h(
        'div.seg',
        { role: 'radiogroup', 'aria-label': 'Mode' },
        [
          ['system', 'System'],
          ['light', 'Light'],
          ['dark', 'Dark'],
        ].map(([v, l]) =>
          h(
            'button',
            { type: 'button', role: 'radio', 'aria-checked': String(pref === v), onclick: () => api('/api/settings', { theme: v }, 'PUT').then(paint) },
            l,
          ),
        ),
      ),
    ),
    h('p.small.dim', 'System follows your computer’s setting. The choice is saved in Postbox, so it follows you to other browsers.'),
    suggestionsField(paint),
  ];
};

/**
 * Whether the composer suggests your next reply (#2604): on unless turned off. @param {() => void} paint
 */
const suggestionsField = (paint) =>
  checkField({
    id: 'set-suggestions',
    label: 'Suggest my next reply',
    help: 'Now and then, when an agent or the stand-in has said something you’d likely answer, your empty message box shows a short reply in your words. Click it, or press →, to use it; it sends only when you press Enter.',
    on: S().settings.suggestions !== false,
    onToggle: (on) => void api('/api/settings', { suggestions: on }, 'PUT').then(paint),
  });

/** Why the number wasn’t saved, for each open Settings (by its repaint), so a repaint keeps it and a new one starts clear. */
const refusedIn = new WeakMap();

/**
 * How many temporary agents may start at once on this computer, saved as you leave the field. A host sets its own in its
 * settings (Hosts). @param {() => void} paint  repaints the tab, once it’s saved
 */
const atOnce = (paint) => {
  const { min, max, range } = RANGES.helpersAtOnce;
  const refused = refusedIn.get(paint) ?? '';
  const save = (/** @type {any} */ e) =>
    api('/api/settings', { helpersAtOnce: Number(e.target.value) }, 'PUT')
      .then(() => refusedIn.delete(paint))
      .catch((/** @type {any} */ no) => void refusedIn.set(paint, no?.message ?? 'Postbox couldn’t save it. Try again.'))
      .then(paint);
  return h(
    'div.field',
    h('label.label', { for: 'set-at-once' }, 'Temporary agents at work at once'),
    h('input.input', {
      id: 'set-at-once',
      type: 'number',
      min: String(min),
      max: String(max),
      step: '1',
      inputmode: 'numeric',
      value: String(S().settings.helpersAtOnce ?? HELPERS_AT_ONCE),
      style: { maxWidth: '120px' },
      'aria-describedby': 'set-at-once-help set-at-once-err',
      'aria-errormessage': 'set-at-once-err',
      'aria-invalid': refused ? 'true' : null,
      onchange: save,
    }),
    h('span.err', { id: 'set-at-once-err', hidden: !refused }, refused),
    h(
      'span.help',
      { id: 'set-at-once-help' },
      `On this computer, across every room: ${range}. More wait their turn, in order. Lower it when parallel test or browser runs slow this computer down. Each host sets its own in Hosts.`,
    ),
  );
};

/** @param {() => void} paint  repaints the tab, once a setting is saved */
export const connect = (paint) => [
  quotaDetails(),
  atOnce(paint),
  h(
    'p',
    'Real agents reach Postbox’s UI tools over MCP. Postbox connects each backend it runs, with a token for each turn, so only an agent turn Postbox started can call them.',
  ),
  h('dl.facts', h('dt', 'Adapters'), h('dd', pageConfig().adapters.join(', '))),
];
