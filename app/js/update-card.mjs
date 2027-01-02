// The card that rises over the sidebar’s foot (#2964; designs/architecture/live-update.md, “The click”): the question before
// an upgrade, with who it touches, then what’s left while agents finish.

import { fill, h, icon } from './dom.mjs';
import { changelog } from './update-dialogs.mjs';
import { updateTouches } from './update-touches.mjs';

/** @param {{ start: (version: string) => void, shut: () => void, cancel: () => void }} does */
export function updateCard({ start, shut, cancel }) {
  /** @type {ReturnType<typeof updateTouches> | null} */
  let touches = null;
  let drawn = '';
  const el = h('div.up-card', { role: 'group', hidden: true });
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    shut();
  });
  const question = (/** @type {string} */ version) => [
    h('strong', `Upgrade to v${version}?`),
    touches?.el,
    changelog(version),
    h(
      'div.up-pair',
      h('button.btn.sm.primary', { type: 'button', onclick: () => start(version) }, 'Upgrade'),
      h('button.btn.sm', { type: 'button', onclick: shut }, 'Cancel'),
    ),
  ];
  const going = (/** @type {string} */ version) => [
    h(
      'div.up-head',
      h('strong', icon('up', 'i-sm.climbs'), `v${version}`),
      h('button.btn.icon.sm.ghost', { type: 'button', 'aria-label': 'Cancel update', title: 'Cancel update', onclick: cancel }, icon('x', 'i-sm')),
    ),
    touches?.el,
  ];
  return {
    el,
    /**
     * Shows the card, or hides it. Who it touches is asked for only while it shows.
     * @param {{ version: string, going: boolean } | null} about @param {string} [state] the update’s
     */
    show(about, state) {
      el.hidden = !about;
      touches?.left(state === 'finishing');
      const key = about ? `${about.version} ${about.going}` : '';
      if (key === drawn) return;
      drawn = key;
      if (!about) {
        touches?.destroy();
        touches = null;
        return;
      }
      const { version, going: under } = about;
      touches ??= updateTouches();
      touches.left(state === 'finishing');
      el.setAttribute('aria-label', under ? `Upgrading to v${version}` : 'Upgrade Postbox');
      fill(el, under ? going(version) : question(version));
    },
    /** Plays its rise, for the click that opened it alone. */
    rise() {
      el.classList.add('rises');
      el.addEventListener('animationend', () => el.classList.remove('rises'), { once: true });
    },
  };
}
