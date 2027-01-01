# Settings: Backends

![Settings: Backends](../../screenshots/settings-connection.png)

**Where:** Settings › Backends.

## Why it exists

Shows which agent backends this Postbox can run, and how they reach Postbox’s UI tools.

## Expected functionality

- Lists the backends available here.
- Says that Postbox connects each backend it runs, with a token for each turn. There’s no endpoint to connect another agent with a session id alone: since #54, a tool call without the running turn’s token is refused, so a script that knows a session id can’t act as that agent.
- “Temporary agents at work at once” saves as you leave the field. A refused number shows under it as an alert, read out as it appears. The refusal stays until the saved number changes while the field isn’t focused, or a save of the field succeeds (#2766). `npx playwright test tests/browser/helpers-at-once-refusal.spec.mjs tests/browser/helpers-at-once-live.spec.mjs` checks it.

## Steps to reproduce

1. Run the demo (`node tools/demo.mjs --port 4180`) and open <http://127.0.0.1:4180/> while it plays; keep the tab open.
2. Open the tab and compare the backends with the server’s startup log.

**Pass if:** The list matches, and no session-id-only endpoint is offered.
