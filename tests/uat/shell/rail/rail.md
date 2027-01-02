# Rail (sidebar)

![Rail (sidebar)](../../screenshots/rail.png)

**Where:** Left side, in a project.

## Why it exists

You switch between a project’s conversations constantly and need to spot a blocked agent from anywhere.

## Expected functionality

- Shows Threads (topic threads, with how many have new replies), the open conversation’s [Agents](agents-section.md) (#105), then Direct messages and Rooms, each with a “+”.
- Another project with agents that need you has a line at the top, which opens it. Two or more share one line, “Other projects”, with a count of the agents that need you; it opens the [Postbox menu](../top-bar/postbox-menu.md), which counts them by project (#2964).
- Direct messages is a button that folds its list. It starts open, only your click folds or opens it, and a reload keeps your choice. Folded, it has the count of direct messages, the needs-you glyph if one out of sight needs you, or else the unread badge of those out of sight, and the open conversation’s row stays (#2964).
- Personas at the bottom, with the build under it in tiny text: `vX.Y.Z · commit`, the version from package.json and the commit Postbox runs from (`POSTBOX_COMMIT`, or the git checkout).
- When GitHub has a newer release, an arrow and its version show beside the build (#2964). A click opens a card over the foot with who finishes first, which jobs stop and the changelog, and Upgrade and Cancel. Nothing else starts an update. While agents finish, the card has the ones left and an ✕ that cancels. “Update failed” and “Check failed” show in the same spot, and each opens what happened. The demo doesn’t look for a release.
- Hidden and shown with the sidebar toggle or ⌘\.

## Steps to reproduce

1. Run the demo (`node tools/demo.mjs --port 4180`) and open <http://127.0.0.1:4180/> while it plays; keep the tab open.
2. Open a project and check the sections. In a conversation, Agents lists its agents, above Direct messages.
3. Use “+” beside Direct messages and beside Rooms (cancel each).
4. Open Threads.
5. Fold Direct messages from one of them, and reload: it’s still folded, with that row in view.

**Pass if:** All sections are present, each “+” opens the right sheet, and Threads lists the project’s topic threads.

`npx playwright test rail-marks rail-foot update-button` passes.

## Related

- [rail row](rail-row.md)
- [agents section](agents-section.md)
