// A page that opens at its top (#2694). The window scrolls every page, and a conversation is read at its end, so a
// page gone to from one kept the window’s offset, clamped to its own height: the Threads page, which lists its newest
// thread first, opened at its end, on the oldest.

/**
 * Scrolls the window to its top as an address is first gone to, by a link or typed. Back and Forward return to where
 * the person was, which the browser restores: the history entry keeps that it was opened.
 */
export function openAtTop() {
  if (history.state?.opened) return;
  window.scrollTo({ top: 0, behavior: 'instant' });
  history.replaceState({ ...history.state, opened: true }, '');
}
