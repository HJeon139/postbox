// The dialogs of the button beside the version (#2964; designs/architecture/live-update.md, “The click”): the confirm of a
// version that changes more than most, which needs more room than the sidebar’s card, and what went wrong.

import { h, icon } from './dom.mjs';
import { openDialog } from './ui.mjs';
import { updateTouches } from './update-touches.mjs';

const REPO = 'https://github.com/HJeon139/postbox/blob';
const BY_HAND = `${REPO}/main/designs/running.md#updating-by-hand`;

/** A link that opens GitHub in a tab of its own. @param {string} href @param {string} text */
const link = (href, text) => h('a.up-link', { href, target: '_blank', rel: 'noopener' }, text, icon('link', 'i-sm'));
/** What changed up to a version. The version is three numbers, since the server offers no other. @param {string} version */
export const changelog = (version) => link(`${REPO}/v${version}/CHANGELOG.md`, 'Changelog');

/**
 * The confirm of a new major version, or of one that can’t be gone back from.
 * @param {{ version: string, oneWay: boolean }} to @param {string} own this version @param {() => void} go
 */
export function confirmMajor({ version, oneWay }, own, go) {
  const touches = updateTouches();
  const dlg = openDialog({
    title: `Upgrade to v${version}?`,
    sub: `${oneWay ? 'It can’t be undone' : 'A new major version'}. You have v${own}.`,
    role: 'alertdialog',
    onClose: touches.destroy,
    body: [
      oneWay ? h('div.callout.warn', icon('warn'), h('div', `Once v${version} runs, v${own} can’t open your conversations again.`)) : null,
      touches.el,
      h('p.small.dim', { style: { margin: 0 } }, 'Messages sent meanwhile are kept, and delivered after the restart.'),
    ],
    foot: [
      h('span', { style: { marginRight: 'auto' } }, changelog(version)),
      h('button.btn', { type: 'button', onclick: () => dlg.close() }, 'Cancel'),
      h(
        'button.btn.primary',
        {
          type: 'button',
          onclick: () => {
            dlg.close();
            go();
          },
        },
        'Upgrade',
      ),
    ],
  });
}

/** What happened, by the step that failed. @param {string} why @param {string} version @param {string} own */
const happened = (why, version, own) =>
  ({
    changed: `This copy of Postbox was changed since, so v${version} wasn’t installed.`,
    gone: `The Node that Postbox runs on isn’t there anymore, as after an upgrade of Node, so v${version} wasn’t installed. Start Postbox again, and then upgrade.`,
    verify: `v${version} isn’t a release Postbox can verify, so it wasn’t installed.`,
    unpack: `v${version} couldn’t be unpacked, so it wasn’t installed.`,
    node: `v${version} needs a newer Node than the one Postbox runs on. Install that, start Postbox again, and then upgrade.`,
    start: `v${version} couldn’t be started, so v${own} is running again.`,
  })[why] ?? `v${version} couldn’t be downloaded.`;

/** What went wrong, with another try where one can help. @param {{ version: string, why: string, said?: string, again: boolean }} it @param {string} own @param {() => void} go */
export function updateFailed({ version, why, said, again }, own, go) {
  const retry = () => {
    dlg.close();
    go();
  };
  const dlg = openDialog({
    title: 'Update failed',
    body: [
      h('p', { style: { margin: 0 } }, happened(why, version, own)),
      said ? h('p.small', { style: { margin: 0, overflowWrap: 'anywhere' } }, said) : null,
      h('p.small.dim', { style: { margin: 0 } }, 'Your conversations are as they were.', again ? '' : ' The next version is offered when it comes.'),
    ],
    foot: [
      h('button.btn', { type: 'button', onclick: () => dlg.close() }, 'Close'),
      again ? h('button.btn.primary', { type: 'button', onclick: retry }, 'Try again') : null,
    ],
  });
}

/** A release that couldn’t be verified. */
export function updateUnverified() {
  const dlg = openDialog({
    title: 'Check failed',
    body: [
      h('p', { style: { margin: 0 } }, 'GitHub has a release that Postbox couldn’t verify as its own, so it isn’t offered.'),
      h('p', { style: { margin: 0 } }, 'Either it’s signed in a way this version doesn’t know yet, or it isn’t genuine.'),
      link(BY_HAND, 'How to check it and update by hand'),
    ],
    foot: h('button.btn', { type: 'button', onclick: () => dlg.close() }, 'Close'),
  });
}
