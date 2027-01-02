// Tabs of Settings (app/js/sheets.mjs, openSettings) that stand on their own: Appearance, light or dark, and
// Backends, which shows each backend’s quota (quota-details.mjs), how many temporary agents start at once on this
// computer (#2576), how real agents reach Postbox’s tools and what this computer has, its disk use included (#2230).

import { HELPERS_AT_ONCE, RANGES } from '/shared/remote-settings.mjs';
import { checkField } from './check-field.mjs';
import { api, client, pageConfig, S } from './client.mjs';
import { diskLine } from './disk-line.mjs';
import { h } from './dom.mjs';
import { onChangeWhileAlive } from './held-weakly.mjs';
import { quotaDetails } from './quota-details.mjs';
import { showStored, switchSaved } from './switch-save.mjs';

/** By setting, the seq of the newest answer put into S().settings. @type {Map<string, number>} */
const folded = new Map();

/**
 * Saves a settings patch and folds the server’s answer into S().settings unless the response carries a seq the stream,
 * or a newer answer for the same setting, has already moved past (an answer held behind a commit carries no seq), so a
 * repaint before a late settings event shows what was saved, and an older answer with a seq never overwrites a newer
 * one (#2725; #2794, item 6). Such an answer is stale, so what a field falls back to doesn’t move back either.
 * @param {Record<string, unknown>} patch
 */
const saveSetting = (patch) =>
  api('/api/settings', patch, 'PUT').then((saved) => {
    const seq = typeof saved?.seq === 'number' ? saved.seq : null;
    const older = seq !== null && Object.keys(patch).every((k) => seq < (folded.get(k) ?? 0));
    const stale = seq !== null && (client.seq > seq || older);
    if (!stale && saved && typeof saved === 'object') {
      for (const k of Object.keys(patch)) {
        if (!Object.hasOwn(saved, k) || (seq !== null && seq < (folded.get(k) ?? 0))) continue;
        S().settings[k] = saved[k];
        if (seq !== null) folded.set(k, seq);
      }
    }
    return { saved, stale };
  });

/**
 * Sets Appearance’s controls, wherever Settings shows them now, to the saved settings, each only when its stored value
 * changed since it last did (switch-save.mjs, showStored), so another setting’s event or answer heard while a click is
 * on its way doesn’t show the old value (#2808). A save’s answer can land after Settings was closed and opened again,
 * so it finds the controls on the page rather than the ones it was sent from (#2766). A refusal puts back the
 * settings it sent (force), whatever they show.
 * @param {string[]} [force]
 */
const showAppearance = (force = []) => {
  const pref = S().settings.theme ?? 'system';
  showStored(
    document.getElementById('set-mode'),
    pref,
    (modes) => {
      for (const b of modes.querySelectorAll('[data-theme-choice]')) b.setAttribute('aria-checked', String(b.getAttribute('data-theme-choice') === pref));
    },
    force.includes('theme'),
  );
  const on = String(S().settings.suggestions !== false);
  showStored(document.getElementById('set-suggestions'), on, (box) => box.setAttribute('aria-checked', on), force.includes('suggestions'));
};

/**
 * Saves one of Appearance’s controls as it’s turned. Refused, the controls go back to what’s stored, and a toast says
 * why (switch-save.mjs). @param {Record<string, unknown>} patch @param {string} title
 */
const saveAppearance = (patch, title) =>
  switchSaved(
    saveSetting(patch).then(() => showAppearance()),
    { putBack: () => showAppearance(Object.keys(patch)), title },
  );

/** Appearance: light or dark, and suggestions. It follows saves and settings events in place, without a repaint. */
export const appearance = () => {
  const pref = S().settings.theme ?? 'system';
  const modes = h(
    'div.seg',
    { id: 'set-mode', role: 'radiogroup', 'aria-label': 'Mode', dataset: { stored: pref } },
    [
      ['system', 'System'],
      ['light', 'Light'],
      ['dark', 'Dark'],
    ].map(([v, l]) =>
      h(
        'button',
        {
          type: 'button',
          role: 'radio',
          'aria-checked': String(pref === v),
          dataset: { themeChoice: v },
          onclick: () => void saveAppearance({ theme: v }, 'Couldn’t change the mode'),
        },
        l,
      ),
    ),
  );
  onChangeWhileAlive(modes, (live, change, off) => {
    if (!live.isConnected) return off();
    if (change.type === 'settings' || change.type === 'load') showAppearance();
  });
  return [
    h('div.field', h('span.label', 'Mode'), modes),
    h('p.small.dim', 'System follows your computer’s setting. The choice is saved in Postbox, so it follows you to other browsers.'),
    suggestionsField(),
  ];
};

/** Whether the composer suggests your next reply (#2604): on unless turned off. */
const suggestionsField = () => {
  const on = S().settings.suggestions !== false;
  const field = checkField({
    id: 'set-suggestions',
    label: 'Suggest my next reply',
    help: 'Now and then, when an agent or the stand-in has said something you’d likely answer, your empty message box shows a short reply in your words. Click it, or press →, to use it; it sends only when you press Enter.',
    on,
    onToggle: (next) => void saveAppearance({ suggestions: next }, 'Couldn’t change “Suggest my next reply”'),
  });
  /** @type {HTMLElement} */ (field.firstElementChild).dataset.stored = String(on);
  return field;
};

const shownAtOnce = () => String(S().settings.helpersAtOnce ?? HELPERS_AT_ONCE);

/**
 * Shows or clears the refusal under the field in place, without replacing the input (#2725).
 * @param {HTMLInputElement} input @param {HTMLElement} err @param {string} text
 */
function showRefusal(input, err, text) {
  err.textContent = text;
  err.hidden = !text;
  if (text) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
}

/**
 * Keeps an open “Temporary agents at work at once” field current when a settings or load event arrives, without
 * replacing the input or clobbering what the person is typing. A refusal stays until the saved value changes while the
 * field isn’t focused (#2725).
 * @param {{ lastSaved: string, refused: string }} state
 */
function followAtOnce(state) {
  return (/** @type {HTMLInputElement} */ live, /** @type {any} */ change, /** @type {() => void} */ off) => {
    if (!live.isConnected) return off();
    if (change.type !== 'settings' && change.type !== 'load') return;
    const next = shownAtOnce();
    const changed = next !== state.lastSaved;
    state.lastSaved = next;
    if (document.activeElement === live) return;
    if (state.refused && !changed) return;
    if (changed) {
      state.refused = '';
      const err = live.parentElement?.querySelector('#set-at-once-err');
      if (err instanceof HTMLElement) showRefusal(live, err, '');
    }
    if (live.value !== next) live.value = next;
  };
}

/**
 * How many temporary agents may start at once on this computer, saved as you leave the field. Updates in place from
 * the server’s response rather than repainting the tab, so a late settings event never replaces the input while the
 * person types another value (#2725). A refusal is an alert, so a screen reader reads it out as it appears (#2766). A
 * host sets its own in its settings (Hosts).
 */
const atOnce = () => {
  const { min, max, range } = RANGES.helpersAtOnce;
  const initial = shownAtOnce();
  const state = { seq: 0, lastSaved: initial, onFocus: initial, refused: '' };
  const err = h('span.err', { id: 'set-at-once-err', role: 'alert', hidden: true });
  const input = /** @type {HTMLInputElement} */ (
    h('input.input', {
      id: 'set-at-once',
      type: 'number',
      min: String(min),
      max: String(max),
      step: '1',
      inputmode: 'numeric',
      value: state.lastSaved,
      style: { maxWidth: '120px' },
      'aria-describedby': 'set-at-once-help set-at-once-err',
      'aria-errormessage': 'set-at-once-err',
      onfocus: () => {
        state.onFocus = input.value;
      },
      onblur: () => {
        // Leaving without an edit fires no change event; catch up to any settings event that arrived while focused.
        if (!state.refused && input.value === state.onFocus && input.value !== state.lastSaved) input.value = state.lastSaved;
      },
      onchange: () => {
        const turn = ++state.seq;
        const raw = input.value.trim();
        const value = raw === '' ? null : Number(raw);
        void saveSetting({ helpersAtOnce: value })
          .then(({ saved, stale }) => {
            if (!stale) {
              const next = String(saved?.helpersAtOnce ?? S().settings.helpersAtOnce ?? HELPERS_AT_ONCE);
              state.lastSaved = next;
              if (turn === state.seq && document.activeElement !== input) input.value = next;
            }
            if (turn !== state.seq) return;
            state.refused = '';
            showRefusal(input, err, '');
          })
          .catch((/** @type {any} */ no) => {
            if (turn !== state.seq) return;
            state.refused = no?.message ?? 'Postbox couldn’t save it. Try again.';
            showRefusal(input, err, state.refused);
          });
      },
    })
  );
  onChangeWhileAlive(input, followAtOnce(state));
  return h(
    'div.field',
    h('label.label', { for: 'set-at-once' }, 'Temporary agents at work at once'),
    input,
    err,
    h(
      'span.help',
      { id: 'set-at-once-help' },
      `On this computer, across every room: ${range}. More wait their turn, in order. Lower it when parallel test or browser runs slow this computer down. Each host sets its own in Hosts.`,
    ),
  );
};

/** The Backends tab of Settings: each backend’s quota, the local concurrency limit, adapter info and disk use. */
export const connect = () => [
  quotaDetails(),
  atOnce(),
  h(
    'p',
    'Real agents reach Postbox’s UI tools over MCP. Postbox connects each backend it runs, with a token for each turn, so only an agent turn Postbox started can call them.',
  ),
  h('dl.facts', h('dt', 'Adapters'), h('dd', pageConfig().adapters.join(', ')), diskLine()),
];
