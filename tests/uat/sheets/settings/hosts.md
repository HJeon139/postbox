# Settings: Hosts

**Where:** Settings › Hosts.

## Why it exists

Agents can run on another computer you reach with `ssh`. Its hosts are managed as every other kind of thing is (#1735): a list with one picked, and one bar of controls. A host’s state is what you came to see, so the pick’s card shows under the list. What a host does, and how to check it on a real one, is in [the remote hosts checklist](../../remote-hosts.md).

## Expected functionality

- **The list** has each host by name with its status in a line (“Not heard from yet” until its daemon answers), in the order they were added. The first is picked.
- A click or the arrow keys move the pick, and focus goes with it. One card shows, the pick’s, with its status, what its daemon found (each harness’s line ends “Signed in” or “Not signed in” once the host has said, #1608, with a warning and its login command to copy for each sign-out; a CLI found through the host’s login shell says so, since that’s the copy your terminal there runs, and a login shell that couldn’t be read has a plain line with the reason, #474), and Install….
- **The bar**, at the right end of the “Hosts” heading’s row above the list: + (Add a host), − (Remove, which asks first) and Edit, each naming the pick.
- The bar’s + shows the New host form in the list’s place, with focus in SSH destination, Add host pinned under it, and “All hosts” to go back with the pick kept. The host you add is picked.
- Edit, Enter or a double click opens the picked host’s settings in its card, with Save and Cancel pinned under the sheet, and the bar away until the edit ends. Cancel returns focus to Edit. Picking another host closes an editor left open, without saving.
- The list draws again when a host’s status changes; a control of the bar that had focus keeps it.
- A host’s Save answered after you’ve picked another host, opened the same host’s editor again or left the tab leaves what you’re typing alone. A refusal then shows in that host’s editor if it’s open again, where the values it sent go back to what’s stored now, the refusal names each one that wasn’t saved, as “12 wasn’t saved: …”, and what you typed there since stays; an editor with a save of its own on its way is left as it is, since that save sent the same values; otherwise it shows in a toast that names the host (#2794). One host’s save on its way doesn’t turn off another’s Save. That host’s editor opened again meanwhile shows the values being saved, its Save off until the host is stored, as its answer or its event says, whichever comes first, even while a project folder’s step is still on its way (#2808); the editor it was sent from waits for the whole save’s answer (#2766).
- Save sends only what you changed in that editor since it opened: the name, the short name, each setting and each project’s folder. With nothing changed it closes the editor and sends nothing, and a folder-only save sends the host nothing. A setting or folder another page saved meanwhile keeps what the editor shows and isn’t sent, with no notice. Where you changed it too, a line above the editor’s error has a row for each, naming their value, with Use theirs. What you type while a save is on its way stays, and the editor stays open (#2794). A field changed, saved and changed back is sent again, the short name too, whether the first save’s answer was slow or lost (#2807). An earlier save of the host sends none of its folders once a later save of it is saved. A late Add host answer leaves a host’s editor opened since alone, and its refusal then shows in a toast (#2766). Live events don’t repaint the New host form, and an editor open on a host another page removes closes.
- While a save of the host is on its way, its Save says “Saving…” and waits dimmed but stays in the tab order (`aria-disabled`, as a pressed control does), with no time limit: a save that never answers holds it until it does. When it turns on, focus on it stays. A refusal that lands after a later save of the host was sent shows in a toast that says it’s about the earlier save, and leaves the later one’s own refusal in the editor. An older save’s answer that lands after a newer one’s doesn’t put the older values back. A save’s answer moves focus, to Save when refused or to Edit when it closes the editor, only when focus is in that editor, never from another host’s editor in a second Settings sheet. A refusal shows its next step after its reason. Keep Postbox up to date refused goes back to what’s stored, with the reason under it while that host’s editor is open: under the toggle turned while its editor is still open, even after a second Settings sheet showed the host, else in Settings closed and opened again, else in a toast naming the host, never under another host’s toggle; turned with its answer lost, it goes back too, says there the change may have been saved, and shows as turned once the page hears it was (#2794). `npx playwright test tests/browser/hosts-answers-2794.spec.mjs tests/browser/hosts-focus-2794.spec.mjs tests/browser/hosts-save-refusals.spec.mjs tests/browser/settings-switches-2794.spec.mjs` checks it.

## Steps to reproduce

1. Run Postbox on a data folder of its own (`node server/index.mjs --port 4181 --data /tmp/pb-uat-hosts --fresh`) and open <http://127.0.0.1:4181/>.
2. Open Settings › Hosts. Press +, type `build.example.com` and press Add host. Do the same for `gpu.example.com`.
3. Focus the first row and press ArrowDown, then ArrowUp.
4. Press Edit, change nothing, pick the other host, then pick this one again.
5. Press − and Cancel, then − and remove the host.
6. On a Mac whose `/usr/bin/git --version` is older than 2.48, or with a `git` older than 2.48 first on Postbox’s PATH, start Postbox again and open Settings › Hosts.

**Pass if:** After step 2 both hosts are listed and the one added last is picked. In step 3 the pick, the card and focus move together, twice. In step 4 the editor is closed when you come back. In step 5 Cancel returns to the list, and the removed host is gone from it. In step 6 the host’s card says “This computer’s git is …; a temporary agent can move between this computer and another only with git 2.48 or newer”, names only the version, and has `brew install git` with Copy (#2689).

## How to check

`npx playwright test tests/browser/main-menu-lists.spec.mjs tests/browser/hosts.spec.mjs tests/browser/hosts-add.spec.mjs tests/browser/hosts-status.spec.mjs tests/browser/hosts-late-answers.spec.mjs tests/browser/hosts-live-edits.spec.mjs tests/browser/hosts-save-answers.spec.mjs tests/browser/hosts-save-refusals.spec.mjs tests/browser/hosts-save-holds.spec.mjs tests/browser/settings-saves-kept.spec.mjs`
