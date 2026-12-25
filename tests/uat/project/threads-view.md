# Threads view

![Threads view](../screenshots/threads-view.png)

**Where:** Threads in the rail (#/p/<project>/threads).

## Why it exists

Threads stay findable after you close the panel: topic threads, each a branch of an agent’s memory, and side threads, where agents talked to each other before #372 (#124). Since #372 a wake never makes a side thread: agents wake each other in the conversation, so only a conversation from before it has one.

## Expected functionality

- Lists the project’s topic threads and side threads together, newest activity first, and each says which kind it is.
- It opens at its top, on the newest thread, whatever the conversation you came from was scrolled to, each time you go to it by its row in the rail or its address (#2694). Back to it, as from a thread you opened there, returns to where you had scrolled the list, with that thread in view. A thread that starts while it’s open joins at the top, and a list you scrolled stays where you left it.
- A topic thread: “Topic thread · in <conversation> · n replies · <its agents, by bare name> · when”, such as “Topic thread · in Catalog tour · 2 replies · librarian · just now”.
- A side thread, from before #372: its title, then “Side thread · in <conversation> · n messages · <the agent at work there and what it’s doing, such as “b is calling tools”, “b needs you” or “b failed”, or idle> · when”, with that agent’s ring, or the pair’s.
- Each opens the thread in the panel beside its conversation.
- A press on a thread isn’t lost when the list redraws under it, as it does with each status change while an agent works (#1010): while the mouse or Space is down, the redraw waits until the press ends, after its click, or 3 s after it began.
- An empty state explains how to start one (Reply in thread under a message). It promises no side thread: agents wake each other in the conversation since #372.

## Steps to reproduce

1. Run the demo (`node tools/demo.mjs --port 4180`) and open <http://127.0.0.1:4180/> while it plays; keep the tab open.
2. After the demo, open Agent research › Threads, and open the thread.
3. In a conversation from before #372 where one agent woke another in a side thread, open the project’s Threads. The demo makes no side thread: its agents wake each other in the conversation. `npx playwright test side-threads` (`tests/browser/side-threads.spec.mjs`) builds one and checks it’s listed.
4. Run `npx playwright test work-threads-press` (`tests/browser/work-threads-press.spec.mjs`): a press held on a thread while the page redraws.
5. Run `npx playwright test threads-page-opens` (`tests/browser/threads-page-opens.spec.mjs`): more threads than fit, opened from a conversation read to its end, then Back from a thread down the list, at 1280 and 375 px.

**Pass if:** The thread opens in the panel with its replies, and its row names its agents without “@”. In step 3, the side thread is listed as a side thread with its state, message count and last activity. The specs pass: the held press opens its thread, and the page opens on its newest thread with the oldest out of view, and Back returns to the thread that was opened.

## Related

- [topic thread panel](../conversation/panels/topic-thread-panel.md)
- [side thread panel](../conversation/panels/side-thread-panel.md)
