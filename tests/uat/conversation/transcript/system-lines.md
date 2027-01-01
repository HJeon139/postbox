# System lines

![System lines](../../screenshots/system-wake-line.png)

**Where:** Between messages.

## Why it exists

You can always see who started what: wakes, joins, compactions, side threads, attachments of terminal sessions.

## Expected functionality

- A scheduled wake: “a will wake itself at 14:30”, with Cancel, then “a woke itself, as scheduled”. If its turn hits a network failure before a tool starts, the same schedule returns to pending with exponential backoff capped at five minutes, for up to an hour. Retries update that line with the attempt instead of adding wake lines. If a tool started, its next turn names those tools and says to check their effects before continuing. Other failures stay failed (#458, #466). A `/command` you run in a room: “You woke x”.
- No line for a wake you or an agent made with an @-mention (#114): the mention is the record of it. Since #372 agents wake each other in the conversation, and the woken agent’s reply says so on its speaker line (“woken by indexer”). A reply that @-mentions no one and goes back to the agent that woke it says so under it (“Sent back to @indexer: this reply @-mentions no one.”). A wake past the limit is its card, with your answer under it.
- Compaction divider with Show summary ([screenshot](../../screenshots/compaction-divider.png)).
- In a conversation from before #372, when agents talked in side threads, a side-thread link “a asked b · n messages · Open” ([screenshot](../../screenshots/side-thread-link.png)). While an agent works or waits for you in it, the link carries that agent’s ring and state: “a asked b · b is calling tools · 3 messages · Open”, or “b needs you” (#121). The agents’ catch-up shows the line with a summary of a few words once the thread settles (#228). The count is every message there, from you or an agent, one per agent turn, and it updates as they come (#130), however many times the two wake each other: one line per side thread (#114). When a turn there failed, the link reads “b failed” and has Retry and Dismiss beside it, and Open goes to the failed card in the side thread (#151, #883). Once b has worked again, a failed turn that carried someone’s message still waits on you: the link reads “b needs you” and keeps Retry and Dismiss (#2646).

## Steps to reproduce

1. Run the demo (`node tools/demo.mjs --port 4180`) and open <http://127.0.0.1:4180/> while it plays; keep the tab open.
2. Open “Index planning”; expand the compaction summary. After scene 7, check the replies of the agents’ loop: each says “woken by” the agent that woke it, and there’s no side-thread link.
3. For the side-thread link, open a conversation from before #372 that has one (the demo makes none), and choose Open.

**Pass if:** Each line is present and its control works.
