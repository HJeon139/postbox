// A failed reply’s actions (#883): Retry, and Dismiss until the person has dismissed it. The room’s callout
// (thread.mjs) and a side thread’s line (side-line.mjs) both draw them from here, so the choice of buttons is made in
// one place. A dismissed reply keeps its error readable in a quieter row, with no role="alert", so a screen reader
// isn’t told about it again on every redraw; so does one its backend refused for quota (#442), and one its provider
// failed for a while (#1713). Install this Postbox and reconnect comes first where installFor offers it (#732).

import { INSTALL_AND_RECONNECT, offersInstall } from '/shared/install-offer.mjs';
import { api, S } from './client.mjs';
import { h, icon } from './dom.mjs';
import { heldLine } from './held-line.mjs';
import { confirmInstall } from './hosts-confirm.mjs';
import { holdStill, slot } from './press-still.mjs';
import { toast } from './ui.mjs';

/**
 * Retry, and Dismiss unless the reply is dismissed. `name` names the turn in each button’s label where the button
 * alone wouldn’t say which, as on a side thread’s line. `focusAfter` is the control, inside the same transcript item,
 * that keeps the keyboard once Dismiss is gone (app/AGENTS.md: focus stays on the control you used): the room’s Retry,
 * or the side line’s Open.
 * @param {string} threadId @param {string} itemId @param {{ dismissed?: boolean, name?: string, focusAfter?: string }} [o]
 */
export function failedActions(threadId, itemId, { dismissed = false, name, focusAfter = '.callout button' } = {}) {
  const at = `/api/threads/${threadId}/items/${itemId}`;
  const retry = h(
    'button.btn.sm',
    {
      type: 'button',
      'aria-label': name ? `Retry ${name}` : null,
      onclick: () => api(`${at}/retry`, {}).catch((e) => e.code === 'answered' || toast({ title: 'Retry didn’t start', text: e.message, level: 'blocking' })),
    },
    icon('retry', 'i-sm'),
    'Retry',
  );
  // Just dismissed by a press: its place stays empty for as long as a double press takes, so Retry doesn’t slide under it.
  if (dismissed) return [retry, slot(`dismiss:${itemId}`, 'btn.sm.ghost', 'Dismiss')];
  return [retry, dismissButton(threadId, itemId, { name, focusAfter })];
}

/**
 * A failed reply’s Dismiss: it stops being the agent’s need and shows quietly. A host turn’s callout (thread-host.mjs)
 * offers it too, so no card that needs you is left without a button (#2087).
 * @param {string} threadId @param {string} itemId @param {{ name?: string, focusAfter: string }} o
 */
export function dismissButton(threadId, itemId, { name, focusAfter }) {
  return h(
    'button.btn.sm.ghost',
    {
      type: 'button',
      'aria-label': name ? `Dismiss ${name}` : null,
      onclick: (/** @type {MouseEvent} */ ev) => {
        const used = /** @type {HTMLElement} */ (ev.currentTarget);
        const holder = used.closest('[data-key]');
        holdStill(ev, `dismiss:${itemId}`);
        api(`/api/threads/${threadId}/items/${itemId}/dismiss`, {})
          .then(() => holder && focusWhenDrawn(/** @type {HTMLElement} */ (holder), used, focusAfter))
          .catch((e) => toast({ title: 'It wasn’t dismissed', text: e.message, level: 'blocking' }));
      },
    },
    'Dismiss',
  );
}

/**
 * The callout under a failed reply in the room: its error and its actions, quieter once dismissed. A reply with no
 * words of its own says first, in a quiet line, what its turn held (server/turn-held.mjs); the error follows as before.
 * @param {string} threadId @param {any} it  the failed reply @param {any[]} errorText  its error, as the room words it
 */
export function failedCallout(threadId, it, errorText) {
  const held = heldLine(it);
  const failedInstall = it.remote?.install?.error ? installFailedLine(it.remote.install) : null;
  // A turn Claude Code started itself, for its background work, was asked nothing: Retry has nothing to send (#2188).
  const cli = it.asked?.cli === true;
  const text = [
    ...(held ? [held] : []),
    ...errorText,
    ...(failedInstall ? [failedInstall] : []),
    ...(cli ? [h('span.dim', ' Claude Code started this turn itself, so there’s nothing to send again.')] : []),
  ];
  const install = installFor(threadId, it);
  const actions = cli ? cliActions(threadId, it) : [...(install ? [install] : []), ...failedActions(threadId, it.id, { dismissed: it.dismissed === true })];
  if (it.dismissed)
    return h('div.callout.quiet', h('span.g.g-failed', { 'aria-hidden': 'true' }), h('div.grow', ...text, h('span.dim', ' Dismissed.')), ...actions);
  // Out of quota, no alert: the person can’t act on it before the reset, though Retry tries again (#442). Nor for a
  // provider’s failure, which Postbox tries again on its own, or did until its tries ran out (#1713); nor for a scheduled
  // wake’s turn the network took, whose schedule goes again on its own (#466); nor for a turn Claude Code started
  // itself, which the person can only dismiss (#2188).
  if (it.outOfQuota || it.transient || it.wakeRetry || cli)
    return h('div.callout.quiet', h('span.g.g-failed', { 'aria-hidden': 'true' }), h('div.grow', ...text), ...actions);
  return h('div.callout', { role: 'alert' }, h('span.g.g-failed', { 'aria-hidden': 'true' }), h('div.grow', ...text), ...actions);
}

/**
 * Install this Postbox and reconnect, on a reply that offers it (shared/install-offer.mjs) whose host is still here: it
 * opens the install confirm, which installs and then sends the reply’s messages again. Decided by the failure’s kind
 * the runtime recorded, never by the reply’s words. Null otherwise.
 * @param {string} threadId @param {any} it
 */
function installFor(threadId, it) {
  if (!offersInstall(it)) return null;
  const host = S().hosts?.[it.remote.hostId];
  if (!host) return null;
  return h('button.btn.sm.send', { type: 'button', onclick: () => confirmInstall(host, { threadId, itemId: it.id }) }, INSTALL_AND_RECONNECT);
}

/** Why the install from the reply failed, in Postbox’s words for its kind, with its next step. @param {{ error: string, next?: string | null }} install */
const installFailedLine = (install) => h('span', ` The install didn’t finish: ${install.error}${install.next ? ` ${install.next}` : ''}`);

/**
 * A failed turn Claude Code started itself: Dismiss alone until it’s dismissed, and once it’s gone the keyboard goes to
 * the item’s next control, if it has one. @param {string} threadId @param {any} it
 */
function cliActions(threadId, it) {
  if (it.dismissed) return [];
  return [dismissButton(threadId, it.id, { focusAfter: 'button, a[href]' })];
}

/**
 * Puts the keyboard on `selector` inside the item that held Dismiss, once the redraw has taken Dismiss away and dropped
 * the focus to the page; the redraw comes with the store's next event, so it looks every 50 ms for up to 2 s. It leaves
 * the focus alone if the person has moved it meanwhile.
 * @param {HTMLElement} holder  the transcript item, `[data-key]`
 * @param {HTMLElement} used  the Dismiss button, focused until the redraw takes it away @param {string} selector
 */
function focusWhenDrawn(holder, used, selector) {
  const key = holder.dataset.key ?? '';
  // The transcript it's in, which outlives the redraw; the item itself is drawn anew.
  const scope = holder.closest('#main, .sidepanel') ?? document;
  const until = Date.now() + 2000;
  const look = () => {
    const now = document.activeElement;
    // Nobody has moved the keyboard yet: it's still on Dismiss, or the redraw dropped it to the page.
    if (now && now !== document.body && now !== used) return;
    const target = /** @type {HTMLElement | null} */ (scope.querySelector(`[data-key="${CSS.escape(key)}"] ${selector}`));
    // Only once the redraw has taken Dismiss away: before that, the control found may be the one about to be replaced.
    if (target && !used.isConnected) target.focus();
    else if (Date.now() < until) setTimeout(look, 50);
  };
  look();
}
