# Rail row

![Rail row](../../screenshots/rail-row.png)

**Where:** Each conversation in the rail.

## Why it exists

One glance tells you who is in a conversation and what they are doing.

## Expected functionality

- Shows the agent ring(s), the conversation’s name, its agents’ names without “@” and the most urgent status word on one line. When that is “needs you”, it’s a glyph at the row’s end instead, before the unread badge, with the words as its tooltip and its name for a screen reader (#2964).
- A mock agent says “mock” after its name, in a room too (“librarian mock, indexer”). Moving its persona to Claude Code drops the marker without a reload (#12).
- An unread badge appears when an agent finishes while you’re elsewhere.
- The open conversation is marked (aria-current).
- The row opens the conversation, whoever needs you. While one of its agents needs you, its ring goes to that agent’s ask: it opens the ask’s thread (the side panel for a topic thread, or a side thread from before #372), scrolls the ask into view, focuses its first control and outlines it for a moment (#285). Only the ring does (#320): in a room, each agent’s ring goes to its own ask.

## Steps to reproduce

1. Run the demo (`node tools/demo.mjs --port 4180`) and open <http://127.0.0.1:4180/> while it plays; keep the tab open.
2. Watch the “Index planning” row while @indexer works in it.
3. Leave the conversation and let an agent finish; check the unread badge.
4. Get two agents in a room to ask you something, then open another conversation. Click one agent’s ring in the room’s row, then come back and click the row’s name.

**Pass if:** The ring and status word follow the agent’s state, and the badge clears when you open the conversation. In step 4, the ring lands on that agent’s ask, focused and outlined, and the name opens the conversation without moving to either ask. In a room, the names end in “…” before the status word, which is whole; work in a side thread has the Threads arrow before the word, with “calling tools in a side thread” as its tooltip. `npx playwright test needs-nav rail-row-status` passes.

## Related

- [rail](rail.md)
