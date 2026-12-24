# #1746: what a room shows while its work waits

For [#1746](https://github.com/HJeon139/postbox/issues/1746): twice on 25 November 2026 a room went idle while its work still waited, and a person found it by looking. This note lists every way an agent waits once #1975’s 2a and 2b land (`designs/architecture/background-processes.md`, “The first step”; `designs/508/1975-live-process.md`), says what the room shows for each, and checks it against designs/developing.md, “Design habits”, “No unactionable alarms”.

**Where it stands** (17 December 2026): the room line, the rail row’s word and the sidebar rows for a scheduled wake and a paused run clock are built (`shared/room-line.mjs`, `app/js/room-line-view.mjs`; a thread’s header lists its progress blocks with open steps, `shared/thread-header.mjs`). The one wake for stalled work is built too (`server/stall-wakes.mjs`, a look once a minute); it keeps which block versions it woke for in memory, so a restart can wake for a block once more. Not built yet: the sidebar row for why a queued message waits, and the line’s count of a chain the cap stopped and of an unreachable host. The issue’s second part, the UAT runner handing a held ask back to its tester (`tools/uat/turns.mjs`), is a tools fix of its own and isn’t covered here.

## What the room shows today

Each wait shows on one agent or one item, and nothing adds them up for the room (a read of the code on 10 December 2026):
- **The rail row** names one state, picked from needs, failed, working, stopping and idle (`app/js/thread-state.mjs`). A queued message, a scheduled wake, a paused run clock and an empty quota never decide it.
- **The tab title** counts only what needs you (`app/js/ui.mjs`).
- **The sidebar** shows each agent alone: “out of quota until 3:10 PM”, “retrying at T”, “waiting on a job: <label>”, a queued-message count (`app/js/agents.mjs`, `app/js/agent-queue.mjs`).
- **A scheduled wake** shows only as its line in the transcript, where it was set (`app/js/scheduled-wake-line.mjs`), and **a paused run clock** shows nowhere until a reply is stopped by it (`app/js/reply-stop.mjs`).
- **Progress blocks** show their steps one block at a time (`app/js/progress-clock.mjs`); nothing counts a room’s open steps.

So “every agent idle” reads the same whether the room is done or stalled, which is the issue.

## The waits, after 2a and 2b

| The agent waits on | Who can act | Shown on the agent today | Added by this note |
|---|---|---|---|
| The person: an asking block, a permission, a tool or view ask, a failed turn, an @-mention of them | The person | Needs you: the pulse, the top bar, the tab count | Nothing: it stays the one alarm |
| Another person (#1742) | That person | “Waits on another person” | Nothing |
| Its background work: jobs, a Monitor, a background subagent, a `/loop` wakeup | No one: the work ends by itself, or the limit ends it | Ring “Waiting on background work”; sidebar “waiting on a job: <label>” | The rail and room line name it. Its progress steps stay running under the background-work hold (`background-processes.md`, “Writes between turns”), and background work comes before open steps in the room line, so that room reads “Waiting”, not “Stalled” |
| A message queued behind its turn, or behind a process that can’t take it in 2b (a changed grant, an allow-once rule, a changed guide, another session) | No one; the person can Send now | The queue count in the sidebar | The sidebar row says why it waits: “1 message waits for its background work to end” |
| A scheduled wake | No one; the person can cancel it | The transcript line only | The sidebar row: “wakes itself at 3:10 PM” |
| A paused or spent run clock (`POSTBOX_RUN_CLOCK=1`) | The person | Nothing | The sidebar row: “run clock paused” |
| Its quota, a provider retry, or a scheduled wake’s retry after a network error | No one | “out of quota until T”, “retrying at T” | The room line counts it |
| A chain the cap stopped | The person’s next message restarts it | One transcript line | The room line counts it |
| A host that’s unreachable | The person | The host line in the sidebar | The room line counts it |
| Nothing: no turn, no background work, no wake, no queue | Someone in the room should, if work is left | “Idle” | The room line, and one wake to the agent whose work is open (below) |

## One line for the room

The conversation’s header shows one still line, worked out from the table, never an alarm:

```mermaid
flowchart TD
  A[Anything needs you?] -->|yes| N[unchanged: needs you]
  A -->|no| B[A turn running?]
  B -->|yes| W["Working: 2 agents"]
  B -->|no| C[Anything waiting, by the table?]
  C -->|yes| T["Waiting: @dev’s background work · @ci wakes at 3:10 PM"]
  C -->|no| D[Open progress steps in the room?]
  D -->|no| Q["Quiet"]
  D -->|yes| E[Nothing has run for 10 min?]
  E -->|no| Q
  E -->|yes| S["Stalled for 12 min: nothing is running or scheduled, and 3 steps are open in ‘Release plan’"]
```

- **Open work is measured, not guessed.** Postbox can’t tell a finished room from a stalled one by itself. The one sign it has is a progress block with a step still pending, running or stalled, which an agent posted to say what’s left. A room with none is “Quiet”, whatever its agents said in prose.
- **A stalled step counts as open,** since its agent left it unfinished. But the room reads “Stalled” only once nothing has run in it for 10 minutes, the issue’s definition of idle; until then it reads “Quiet”. So a step `stallSteps` marks at a turn’s end doesn’t turn the room “Stalled” at once.
- **It never alarms.** The line holds still, adds nothing to “needs you”, the tab count, notifications or focus, and appears where the conversation’s title is, so nothing moves under the pointer. The person can act on it (write in the room, or Stop) or leave it; it asks for nothing.
- **The rail row** uses the same function, so a waiting room reads “Waiting” there rather than “Idle”. Both repaint once a minute as well as on each change, since a room turns “Stalled” with time alone.
- **A side or topic thread’s work is its conversation’s.** Its open progress blocks and its replies count in the conversation’s line, and in the wake below, which goes to the agent in the thread where its block is.

## One wake for stalled work

When the room line turns “Stalled”, Postbox wakes the agent that posted the oldest block with open steps that it hasn’t woken anyone for, with a notice from Postbox (the inbox’s `check` entry, as #1975’s wakes use): “Nothing in this room has run for 10 minutes, and your progress block ‘Release plan’ still has open steps. Run the next one, close them, or say in the room who it waits on.”

- **It goes to an agent, not the person.** The agent can act; designs/intent.md, “Agents work together without waiting on you”, asks that work move without the person.
- **Once per block, until the block changes.** Postbox notes the block’s version when it wakes for it, and wakes for that block again only after the block is updated. A block left with a stalled step after its work was done elsewhere costs one turn, not one after every quiet spell: each wake is a paid turn while the person may be away. A room whose only open blocks were all woken for stays “Stalled” on its line and wakes no one.
- **A review that waits on its author too** (#2586). A review sent back to its author, by the person or an agent reviewer, is open work as an open step is: an author that ends its turn without revising (“I’ll revise next turn”) would otherwise never run again. When nothing has run for 10 minutes, Postbox wakes the review’s author with the same notice, naming the review and ending with how it stands ([`../review-state.md`](../review-state.md), “Who it waits on”). Open progress blocks come first. Every review stalled on one author goes in one wake, each with how it stands, since each wake is a paid turn. It wakes once per review until a new revision or review entry. The room line still reads “Quiet”: it counts only open steps.
- **Found from the mark indexes.** The open progress blocks and the reviews that wait on their authors are each kept in an index beside the thread’s list (`shared/marked-items.mjs`), so a look costs what is open, never the room’s history.
- **No setting and no coordinator role.** Postbox doesn’t know who coordinates a room; the agent that posted the open steps is the one that said the work is its own.

## Tests

- The room line’s function, over a store built for each row of the table: each picks its line, and needs-you wins over all of them.
- A room with an open progress step and nothing running reads “Stalled”; closing the step reads “Quiet”; a scheduled wake reads “Waiting”.
- The line adds nothing to `needs.mjs`’s count, the tab title or notifications: a test fails if it does.
- On a fake clock, a stall of 10 minutes wakes the open block’s owner once. Two stalls on an unchanged block, with another turn in the room between them, give one wake; an update to the block between them gives two. Waking again on an unchanged block fails the first.
- A review sent back by the person, and one sent back by an agent reviewer, wakes its author once after 10 minutes with nothing run, and not again while it’s unchanged, across a restart too; a request made again after a revision wakes it again; two reviews stalled on one author make one wake naming both; a revision, a confirm block that asks the person, or closing the review wakes no one (`tests/stall-wakes-review.test.mjs`, #2586).
- A room whose progress steps are held by background work reads “Waiting”, and a step marked stalled at a turn’s end reads “Quiet” until 10 minutes pass with nothing run.
- A browser spec in both runs shows the header line for “Waiting”, “Stalled” and “Quiet”, and the sidebar rows for a queued message, a scheduled wake and a paused run clock.

## Order

The room line and the sidebar rows can land before 2b: they read state that exists on `main`. The wake for stalled work lands after #1975’s wakes (#2166), whose `check` entry it reuses.
