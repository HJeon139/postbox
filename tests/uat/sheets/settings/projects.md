# Settings: Projects

![Settings: Projects](../../screenshots/settings-projects.png)

**Where:** Settings › Projects, or Manage projects… in the Postbox menu.

## Why it exists

Each project has one root folder, where agents start and the picker is bounded.

## Expected functionality

- Lists projects and folders, one picked, with the list’s bar at the right end of the “Projects” heading’s row, above the list (#1735): + (New project), − (Delete project…) and Edit, each naming the pick. + shows the New project form in the list’s place, with Create project pinned under it and “All projects” to go back; Edit shows the picked project’s form, where its repository is set. A fresh install, with no project yet, opens on the New project form with focus in Name.
- Create project takes only a full path to a folder that exists (#547). An empty or relative Root folder is refused with “Couldn’t create the project” and says to write the folder’s full path; nothing is made in the folder Postbox was started from.
- Delete project… (#119), the bar’s − and the button in a project’s form, asks once, listing the conversations, messages and apps that go and the folder that stays, then deletes the project and every conversation in it. While the delete is on its way, Delete project is dimmed with focus still on it, and a second press does nothing (#2808). The wait is the project’s, not the button’s: its confirm opened again meanwhile, after Escape or with Settings closed and opened again, shows Delete project dimmed too, sends nothing, and the answer closes it (#2835). Once the delete is done, the wait lasts until the page hears the project go, or 10 seconds at most, so its row, still there until then, opens a confirm that waits too and closes as the row goes, or at those 10 seconds, rather than a second delete that fails (#2843). Settings opened again before then draws the row, and drops it once the page hears the project go. Closed with Escape meanwhile, the answer leaves focus where you put it. Focus stays in Settings, and a page showing that project leaves it. With one project left, Delete project… is off, still takes focus, and says why. `npx playwright test tests/browser/project-delete-hold-2808.spec.mjs tests/browser/project-delete-one-step-2835.spec.mjs tests/browser/project-delete-heard-2843.spec.mjs` checks the delete on its way.
- Enter on a tab switches to it and keeps focus on the tab (#26).
- No idle archiving (#320): a conversation stays in the sidebar however long nothing happens in it. Its agents’ sessions are archived only with it, and deleted with it.
- A save answered after you’ve moved to another tab, or left this tab and come back, or closed Settings, doesn’t replace what you’re typing there. A project’s form opened again while its push URL’s save is on its way starts from the URL being saved (#2766). `npx playwright test tests/browser/settings-tab-answers.spec.mjs` checks moving to another tab; leaving the tab and coming back, and closing Settings, it checks only on Profile, and no spec checks the form opened again.
- Save sends the repository only if you changed it since the form opened; untouched, Save goes back to the list and sends nothing, so one another page saved meanwhile stays, with no notice. Where you changed it too, the line under the field names theirs, with Use theirs. A repository typed while a save is on its way stays, and the form stays open (#2794). `npx playwright test tests/browser/settings-kept-2794.spec.mjs tests/browser/settings-sent-2794.spec.mjs tests/browser/settings-other-page-2794.spec.mjs` checks it.
- One project’s late answer leaves another project’s form, opened since, open with what’s typed there (#2794). `npx playwright test tests/browser/settings-answers-2794.spec.mjs` checks it.

## Steps to reproduce

1. Run the demo (`node tools/demo.mjs --port 4180`) and open <http://127.0.0.1:4180/> while it plays; keep the tab open.
2. Press + in the bar. Choose Create project with Name and Root folder empty, then with `server` as the Root folder.
3. Add a project with a folder you own, by its full path.
4. With the project from step 3 open behind Settings, pick its row and press −, read the confirm, Cancel, then delete it.
5. Check there’s no Archive idle conversations setting, and that a conversation you haven’t touched for days is still in the sidebar.

**Pass if:** Both tries in step 2 are refused with a toast that says to write the folder’s full path, and no project is added; the project from step 3 appears in the Postbox menu; the confirm in step 4 names its conversations and its folder, and after the delete the project and its conversations are gone, its folder is still on disk, and the page has left it; and in step 5 nothing has archived itself.
