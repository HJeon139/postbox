# Settings: Backends

![Settings: Backends](../../screenshots/settings-connection.png)

**Where:** Settings › Backends.

## Why it exists

Shows which agent backends this Postbox can run, and how they reach Postbox’s UI tools.

## Expected functionality

- Lists the backends available here.
- Says that Postbox connects each backend it runs, with a token for each turn. There’s no endpoint to connect another agent with a session id alone: since #54, a tool call without the running turn’s token is refused, so a script that knows a session id can’t act as that agent.
- “Temporary agents at work at once” saves as you leave the field. A refused number shows under it as an alert, read out as it appears. The refusal stays until the saved number changes while the field isn’t focused, or a save of the field succeeds (#2766). `npx playwright test tests/browser/helpers-at-once-refusal.spec.mjs tests/browser/helpers-at-once-live.spec.mjs` checks it.
- “Disk” says how much disk Postbox uses and how much is free, such as “Postbox uses 1.2 GB · 48.0 GB free”: what its data folder takes, worktrees included, and what the disk holding it has free. It says “over” when the count stopped at its 10-second limit. It’s a line, with no warning and no control (#2230). `npx playwright test tests/browser/settings-disk.spec.mjs` checks it at 1280 and 375 px.

## Steps to reproduce

1. Run the demo (`node tools/demo.mjs --port 4180`) and open <http://127.0.0.1:4180/> while it plays; keep the tab open.
2. Open the tab and compare the backends with the server’s startup log.
3. Compare “Disk” with `du -sxHk` of the demo’s data folder, times 1,024 bytes, and the “Avail” column of `df -H` for it. The line counts in decimal units (1 GB is 1,000,000,000 bytes), as `df -H` does; `du -h` and `df -h` count in binary ones (1 G is 1,073,741,824 bytes), about 7% more per G, so don’t compare with those.

**Pass if:** The list matches, no session-id-only endpoint is offered, and “Disk” is within a few percent of the bytes from `du -sxHk` and “Avail” from `df -H`.
