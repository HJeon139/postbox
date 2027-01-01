# Settings: Appearance

![Settings: Appearance](../../screenshots/settings-appearance.png)

**Where:** Settings › Appearance.

## Why it exists

Light and dark, following the system unless you choose.

## Expected functionality

- System, Light, Dark; saved in Postbox; agent apps switch live.
- In dark mode, the chosen mode is an amber outline with an amber label, not a solid amber fill (#181). Light mode keeps its fill.
- Settings closed and opened again on Appearance before a choice is answered shows the choice once its answer or its event lands, without leaving the tab, and a later choice from another page stays (#2766). `npx playwright test tests/browser/settings-tab-answers.spec.mjs` checks it.
- A mode or “Suggest my next reply” refused goes back to what’s stored, and a toast says why; its answer lost, it goes back too, the toast says the change may have been saved, and one that was saved shows once the page hears of it. An older choice’s answer that lands after a newer one’s doesn’t put the older choice back (#2794). Each moves only when what’s stored changes, so another setting saved, or the mode’s answer, while “Suggest my next reply” is on its way doesn’t show its old value; a host’s keep-up-to-date does the same (#2808). `npx playwright test tests/browser/settings-answers-2794.spec.mjs tests/browser/settings-switches-2794.spec.mjs tests/browser/settings-follow-stored-2808.spec.mjs` checks it.

## Steps to reproduce

1. Run the demo (`node tools/demo.mjs --port 4180`) and open <http://127.0.0.1:4180/> while it plays; keep the tab open.
2. Switch to Dark with an app on screen.

**Pass if:** Postbox and the app switch at once.
