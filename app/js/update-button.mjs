// The button beside the version, and the card that rises over the sidebar’s foot when it’s clicked (#2964;
// designs/architecture/live-update.md, “The click” and “Its place”). What it’s about comes with the store’s status
// (server/update/updates.mjs). It opens, closes and starts nothing by itself: only the person’s click does.

import { api, client } from './client.mjs';
import { h } from './dom.mjs';
import { toast } from './ui.mjs';
import { updateCard } from './update-card.mjs';
import { confirmMajor, updateFailed, updateUnverified } from './update-dialogs.mjs';

const shown = () => /** @type {any} */ (client.store)?.update ?? null;
const own = () => client.config?.build?.version ?? '';
const UNDER_WAY = ['getting', 'finishing'];

// Kept as the person goes from one conversation to another: each has a sidebar of its own.
/** The version the open card is about, or null while it’s closed: the one the person read, whatever comes meanwhile. @type {string | null} */
let about = null;
/** The version whose button has come with its motion, which plays once. */
let arrived = '';

/** Whether a click opens the card: on a release to move to, or one being moved to. @param {any} up */
const opens = (up) => up?.state === 'offered' || UNDER_WAY.includes(up?.state);

/** @param {string} path @param {object} body */
const ask = (path, body) => api(path, body).catch((e) => toast({ title: 'The update didn’t change', text: e.message }));

/** What the button says and is called, for what it’s about. @param {any} up */
function face(up) {
  if (up?.state === 'failed') return { mark: 'warn', text: 'Update failed', name: 'Update failed: see what happened' };
  if (up?.state === 'unverified') return { mark: 'warn', text: 'Check failed', name: 'Check failed: see why no release is offered' };
  if (up?.state === 'offered') return { mark: 'up', text: `v${up.version}`, name: `v${up.version}: upgrade Postbox` };
  if (UNDER_WAY.includes(up?.state)) return { mark: 'up', text: `v${up.version}`, name: `v${up.version}: see the update under way` };
  return null;
}

/** Draws the button for what it’s about. Its arrival plays once for each version. @param {HTMLElement} button @param {any} up */
function draw(button, up) {
  const says = face(up);
  button.hidden = !says;
  if (!says) return;
  const [mark, text] = /** @type {HTMLElement[]} */ ([...button.children]);
  mark.className = `i i-sm i-${says.mark}`;
  if (text.textContent !== says.text) text.textContent = says.text;
  button.setAttribute('aria-label', says.name);
  if (up.state === 'offered' && arrived !== up.version) {
    arrived = up.version;
    button.classList.add('arrives');
  }
  if (opens(up)) button.setAttribute('aria-expanded', String(!!about));
  else button.removeAttribute('aria-expanded');
}

/**
 * The button and its card, for the sidebar’s foot. changed is called when what stands beside the version changes.
 * @param {() => void} changed
 */
export function updateButton(changed) {
  const button = h('button.btn.sm.up-btn', { type: 'button', hidden: true, onclick: () => press() }, h('span', { 'aria-hidden': 'true' }), h('span'));
  const shut = () => {
    about = null;
    button.focus({ preventScroll: true });
    paint();
  };
  const start = (/** @type {string} */ version) => {
    about = version;
    button.focus({ preventScroll: true }); // what was pressed goes, and this stays
    void ask('/api/update', { version });
  };
  const cancel = () => {
    shut();
    void ask('/api/update/cancel', {});
  };
  const card = updateCard({ start, shut, cancel });
  const press = () => {
    const up = shown();
    if (up?.state === 'failed') return updateFailed(up, own(), () => start(up.version));
    if (up?.state === 'unverified') return updateUnverified();
    if (up?.state === 'offered' && (up.major || up.oneWay)) return confirmMajor(up, own(), () => start(up.version));
    about = about ? null : (up?.version ?? null);
    paint();
    if (about) card.rise();
  };
  button.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !about) return;
    e.stopPropagation();
    shut();
  });
  const paint = () => {
    const up = shown();
    if (!opens(up)) about = null;
    draw(button, up);
    card.show(about, UNDER_WAY.includes(up?.state));
    changed();
  };
  const off = client.on((ch) => {
    if (ch.type === 'store' || ch.type === 'load') paint();
  });
  paint();
  const destroy = () => {
    off();
    card.show(null, false);
  };
  return { button, card: card.el, closing: () => shown()?.state === 'closing', destroy };
}
