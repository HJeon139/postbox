// Which visit of a Settings tab is open (app/js/sheets.mjs, openSettings). Each tab switch, and closing Settings,
// starts a new visit. A tab repaints after a save’s answer only in the visit that sent it, so a late answer never
// replaces a field being typed in on another tab, or on the same tab come back to (#2766).

export function tabVisits() {
  let visit = 0;
  return {
    /** Starts a new visit, then runs what goes with it. @param {() => void} then */
    next: (then) => {
      visit++;
      then();
    },
    /** A repaint that does nothing once another visit has started. @param {() => void} paint */
    guard: (paint) => {
      const sent = visit;
      return () => {
        if (sent === visit) paint();
      };
    },
  };
}
