// Keyboard shortcuts: ⌃J to the next that needs you, ⌘\ for the sidebar, ⌘K for the palette, and Alt+↑/↓ and
// Alt+End to move through turns and blocks and back to the composer.

import { stepItem } from './item-steps.mjs';
import { nextNeedsYou } from './needs-nav.mjs';
import { openJumpTo, toggleRail } from './shell.mjs';
import { focusComposer } from './thread.mjs';
import { jumpTo } from './view-jump.mjs';

document.addEventListener('keydown', (e) => {
  const mod = e.metaKey || e.ctrlKey;
  if (e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'j') {
    e.preventDefault();
    nextNeedsYou();
    return;
  }
  // ⌘\ shows or hides the sidebar.
  if (mod && e.key === '\\') {
    e.preventDefault();
    toggleRail();
    return;
  }
  if (mod && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    openJumpTo();
    return;
  }
  // Alt+↑/↓ moves between turns and blocks; Alt+End returns to the composer. Not onto an item that draws nothing: it’s
  // hidden and can’t take focus, so the press would seem to do nothing (#1911).
  if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    // From an item of a room the window holds, by the conversation’s items, mounted or not (#866’s W5).
    const from = /** @type {HTMLElement | null} */ (document.activeElement?.closest('#main[data-window] > .item') ?? null);
    if (from) {
      e.preventDefault();
      void stepItem(from, e.key === 'ArrowDown');
      return;
    }
    const items = [.../** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('#main > .item:not([hidden])'))];
    if (!items.length) return;
    e.preventDefault();
    const at = items.findIndex((n) => n.contains(document.activeElement));
    const next = items[at < 0 ? items.length - 1 : Math.max(0, Math.min(items.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))];
    next.focus({ preventScroll: true });
    jumpTo(next, 'nearest');
  }
  if (e.altKey && e.key === 'End') {
    e.preventDefault();
    focusComposer();
  }
});
