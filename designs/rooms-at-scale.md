# Rooms at scale: the end state

**Status:** draft 1, 10 November 2026. The direction in “What the person decided” is the person’s. The designs under it are proposals for review. Of them, live state is partly built (#1239, “Live state”, below) and the inbox is designed (#1364); nothing else is built yet. It is the design of record for how a room works with four or more agents, and it replaces patching each feature on its own. Each section says where it changes [`intent.md`](intent.md), and that document is updated as each part lands.

## Why

After four sprints and about 430 merged pull requests, the bugs that matter most still come from Postbox’s own mechanisms, not from the backends or the visuals. A review of the 200 merged fixes and 369 bugs (10 November 2026) put about 2.5% of fixes on true backend quirks, and most of the rest on delivery, turn state, the permission layer and the UI rebuilding as events arrive. Each fix added a mechanism instead of removing the one that caused the problem: holds led to cards, cards to held messages, and held messages to bugs after a restart.

What a busy room looks like, measured:
- **The person can’t see what agents are doing.** In the UAT run `2026-11-06T03-36-37-p0` (three agents, 132 turns in 36 minutes), a typical turn showed only a ring for its first 3 s, and no text for the first half of its time (753 of 1,482 agent-seconds in turns under a minute). The only live signal is one row at the end of the transcript, out of view once you scroll up. Postbox’s own tools, half the tool calls, never appear as steps. The tester, acting as the person, asked the agents for status instead (“is the job still running”), and those questions waited about 3 minutes in the queue, behind the turns they asked about.
- **The main chat is one stream.** In the same run the main chat took 60 agent messages, about 66,000 characters, in 5 minutes, with the three agents speaking in strict rotation. 18 of @developer’s 25 turns were some form of “nothing for me”. Agents opened no threads; the person opened both, and both turned into loops of acknowledgments.
- **Delivery isn’t visible or trusted.** One card waiting for the person held every agent’s mentions from 08:33 to 15:49 UTC on 29 October ([sprint 1 retro](https://github.com/HJeon139/postbox/blob/wip/sprint1-retro/experiments/sprint1-retro/retro/aggregate.md)). One held wake left every agent in a room waiting about 7.5 hours ([#1035](https://github.com/HJeon139/postbox/issues/1035)). Sprint 2 counted about 56 “messages crossed” in one room with no threads ([sprint 2 retro](https://github.com/HJeon139/postbox/blob/wip/sprint2-retro/experiments/sprint2-retro/retro/aggregate.md)).
- **Asks are many, separate and stale.** In sprint 3, 48 cards came in one evening, 44 of them for git or gh ([sprint 3 retro](https://github.com/HJeon139/postbox/blob/wip/sprint3-retro/experiments/sprint3-retro/retro/aggregate.md)). Every lead asked separately for the same kinds of writes, and approvals were re-asked after a head moved.
- **Dead turns look like quiet ones.** In sprint 4, subagents died on a usage block and left uncommitted fixes in three worktrees, and turns ended as empty messages ([sprint 4 retro](https://github.com/HJeon139/postbox/blob/wip/sprint4-retro/experiments/sprint4-retro/retro/aggregate.md)).
- **A person moderated every room by hand**: check-ins every 30 minutes, relayed approvals, chased stalled agents, and hand-built boards. In sprint 1 that role still missed a “changes requested” review for 11 hours, because it swept comments by time window ([researcher’s sprint 1 retro](https://github.com/HJeon139/postbox/blob/wip/sprint1-retro/experiments/sprint1-retro/retro/researcher.md)).

UAT rooms run Haiku agents, at most three of them, so these numbers are a floor. The sprints ran 4 to 12 agents and saw the same failures, larger.

## What the person decided

On 10 November 2026, reviewing this analysis, the person set the direction:
- **Core, and kept:** the four backends, remote hosts, visual-first (catalog blocks, apps, diagrams and the app check), UAT and telemetry, Postbox’s cards and automatic Markdown rendering, and mention, wake and queue as how agents work together.
- **Transparency first.** Showing what each agent is doing while its turn runs is the problem to solve, and it gets worse with four or more agents.
- **Mention, wake and queue are redesigned for the end state,** not patched.
- **Threads organize the conversation automatically,** one per topic, instead of one large stream in the main chat.
- **Needs you is an interface, not a ping.** Several agents can write one request to the person together.
- **Blocks show current state, and a click doesn’t change them.**
- **Delete is just delete,** with no archive.
- **Settings are complex because they’re inconsistent,** not because there are many of them.
- **Postbox’s own permission layer goes.** The harness decides, and Postbox shows the tool calls (principle 8).
- **Scale targets stay at 10 to 100 times real use** (#1155).

## How the parts fit

Each part below answers one of the failures above, and they lean on each other: a thread gives an ask its subject and the inbox a place to deliver, live state gives each thread its line, and asks take input off blocks. That is why fixing each feature alone kept making new bugs.

```mermaid
flowchart LR
  P[The person] -->|gives a task| TH[Thread per piece of work]
  TH -->|its live line| R[Main chat: directions and thread lines]
  A[Agents] -->|mention| IN[Inbox per agent]
  IN -->|a turn when idle| A
  A -->|live steps, not stored| LS[Live state per agent]
  LS --> TH
  A -->|show_block| B[Blocks: current state]
  A -->|open or join| ASK[Asks]
  ASK -->|about| TH
  B -.->|links to| ASK
  ASK -->|the queue| P
  P -->|answers| ASK
  ASK -->|reaches every author| IN
```

## Live state: what each agent is doing

**Today.** Every text delta and step is written to the store, and live progress (`toolCalls`, `subagents`, `glimpse`) is written as session patches. In the UAT run `2026-11-08T06-08-26-real-q1`, progress was about half the event log. Until #1239, the page showed little of it while a turn ran: one row at the end of the transcript, steps clipped to 200 and 1,200 characters, and nothing for Postbox’s own tool calls.

**The harness’s transcript isn’t the record.** Other agents, search and catch-up read replies across backends, so an agent on Codex can’t depend on a Claude transcript. Claude Code deletes its transcripts after 30 days by default ([`architecture/remote-hosts.md`](architecture/remote-hosts.md), “Files and cleanup”), Antigravity keeps an SQLite file, and on a host every transcript stays on the host. Raw streams are 4 to 10 times the size of the event log.

**End state.**
- **Postbox keeps what is the conversation:** messages, replies, blocks, asks, deliveries and the Work ledger. Markdown rendering and cards stay as they are.
- **Progress is live only.** Steps, partial text, thinking and subagents go to the page on a stream that isn’t stored. The server keeps a small buffer per running turn for a page that reconnects, stores each reply’s words and changed steps at commit points so a restart loses little, and writes one record of the turn’s steps when it ends ([architecture/live-progress.md](architecture/live-progress.md)).
- **Because nothing in it is stored, the live view can show more:** each tool and its input, a tail of its output, the agent’s use of Postbox’s own tools, and how long each step has run.
- **Each agent’s state is always in view,** wherever you’ve scrolled: running (and its current step), waiting on a job, waiting on you, failed, or done. It is derived from records, never from what an agent said in chat. A post still waiting in another agent’s inbox is no state of its sender’s: agents hand work to each other without waiting, so a sender never shows as waiting behind another agent (#1975).
- **A turn that dies says so,** with what it held, instead of ending as an empty message.
- **Status questions needn’t be asked.** “Is the job still running” is answered by the agent’s state and its jobs, always in view. Postbox doesn’t try to tell a status question from work, so a question that mentions an agent still wakes it.

**Built** (#1239, 12 November 2026):
- **One harness-event contract.** Every adapter reports its harness’s stream as the same events ([`server/harness-events.mjs`](../server/harness-events.mjs)), and Postbox builds the reply, its steps, Work’s calls and the ring from them in one place, for all four backends ([`architecture/adapters.md`](architecture/adapters.md)).
- **A running reply shows the turn as it happens.** Its words and thoughts sit between its steps in the order they came, and a thought shows as it’s written. The newest call shows in full, an edit as its diff and a command with the end of its output, and older calls are a line each. Detail fades into “N earlier steps” within the reply’s share of the screen, which counts each agent’s words, name line and working row. A post landing below a running reply doesn’t split its steps from its words.
- **A crowded room fits the screen.** With eight agents or more, a running reply is its name line, a line of its newest words and its step, and “Show the whole reply” opens the rest. An agent’s working row shows only while its reply is off screen.
- **A finished turn is one line.** When a turn ends, is stopped or is cut off by a restart, its steps fold into its work record at the top of its words. The record opens to the steps and to the turn in Work, and the list under the post keeps only what the calls made.
- **What it costs,** measured against `main`: no more layout a step than `main`, but 20 to 26% more of the page’s time a turn, because it draws more. A finished turn’s stored steps are 13 to 15% bigger than on `main`, and the log grows 16 to 18% more a turn while the turn runs.
- **A turn that dies says what it held.** A failed reply with no words of its own keeps a small record of its turn: whom it was answering and which message (handles and ids, never the text), how many steps it took and the last, and its background jobs still running. It shows as one quiet line before the error, which stays as it was, and asks nothing of the person (`server/turn-held.mjs`, `shared/held-words.mjs`).

**Built** (#1461 to #1517, 18 November 2026):
- **Progress is live only.** A running turn’s steps, tool calls, glimpse and subagents go to the page on live frames that aren’t stored, and are stored at commit points; its words are stored once a window of 50 ms; and a graceful shutdown writes what each turn holds before the store closes. Another agent reading a reply still being written is told so ([`architecture/live-progress.md`](architecture/live-progress.md)).

**Still to do,** after the inbox, as [`architecture/services.md`](architecture/services.md) orders it:
- **Postbox’s own tool calls are still quiet,** and a running step doesn’t show how long it has run.

Changes in `intent.md`: the Work rows on the per-turn list, the Layout row on the agent tree, and “The loop”.

### Which state an agent shows

Each agent shows one state at a time, the first that holds ([`shared/agent-state.mjs`](../shared/agent-state.mjs)). It’s read from the room’s records, never stored, and never from what an agent said in chat. The page reads it from public state alone: the session, with its bounded list of background jobs, and never the conversation’s work list, which grows with the room, since a row paints on every session event (#1155).
- **you:** it waits on the person. Today that’s the session’s needs-you state; Asks makes it its open asks.
- **stopping:** the person pressed Stop and its turn hasn’t ended yet, so they see the Stop took.
- **running:** a live turn, or one on its host, awaiting attach among them, with its current step.
- **stopping,** too: Postbox asked a turn’s host to stop it (a move off the host, a restart, an errored end) and the host hasn’t confirmed it, since it may still run there (#1442). A turn running here meanwhile shows as running, since it’s at work.
- **quota:** its harness ran out of quota, until the reset time it gave (the owner’s decision on #442). It’s the one place quota shows in the agents area, and never as needs-you. Which agents a run-out marks is `server/turn-quota.mjs`’s.
- **retrying:** its last turn failed for its provider, such as 529 Overloaded, and Postbox tries it again on its own at `until` (#1713, `server/turn-transient.mjs`); or a scheduled wake’s turn the network took, whose schedule fires again at `until` (#466, `server/wake-retry.mjs`). Never needs-you: the person could do no more than Retry.
- **failed:** its last turn failed.
- **job:** a background job of its own still runs (the session’s `jobs`, at most 50, where a kept one stays until it ends).
- **idle.**

## Threads: one per piece of work, automatically

**Today.** Threads are opened by hand. Side threads, which opened on their own for every exchange, hid the work (#372), and a single room crossed messages about 56 times in a sprint. Agents find what is addressed to them through catch-up summaries that cut items at 2,000 characters.

**End state.**
- **A thread opens for each piece of work:** when the person gives agents a task, or when a hand-off names an issue, a pull request or a block. Agents’ back-and-forth about it stays in that thread.
- **The main chat holds the person’s directions and one live line per thread:** who is in it, its state from live state, what it’s waiting on, and its last result. You see every thread’s state without opening it, which is what #372’s side threads lacked.
- **Moderation comes from records:** which thread is stalled, who must act next, what is done. It is the job a person did by hand in every sprint.
- **Agents still read the whole conversation** through `read_conversation`, so no work is hidden from them (#469).
- **Legacy side threads become read-only topic threads.**

Open question: exactly what opens a thread, and what closes one. A first rule to test in UAT: a person’s message that wakes agents opens a thread unless it is sent inside one, and a thread closes when its work is merged or the person closes it.

Changes in `intent.md`: the topic thread rows in “Agents and sessions”, the side thread row in “Attention and wakes”, and the right pane row in “Layout”.

## Delivery: mention, wake and queue on one inbox

**Today.** A message for a busy agent is queued once for all its recipients. One open card holds up to 20 other wakes. Holds kept only in memory are lost on restart. A queued wake takes its sender’s newest post in place of the older one. Turn input is a catch-up summary in which a mention can be cut or given twice. These produced #594, #1149, #1146, #1136, #484, #834 and #1108, among others.

**End state.** Mentions and the queue stay. `wake_agent` goes: an @-mention is the only way one agent wakes another (the person’s decision of 13 November 2026, [#481](https://github.com/HJeon139/postbox/issues/481); [`room-context.md`](room-context.md), “1. One way in: the @-mention”). Underneath them, each agent has one stored inbox per conversation.
- **A message addressed to an agent becomes an entry in its inbox** once the sender’s message is final, not while it streams (#834). A person’s mention, an agent’s mention, an answer to an ask and a scheduled wake all arrive the same way.
- **An idle agent with entries starts a turn.** Its input is its waiting entries in one thread, with sender and time, each whole up to a ceiling. The rest of the room since its last turn comes after, as a bounded tail with a pointer to `read_conversation` and `search_conversation` (“What a turn is given”, below).
- **Nothing is held, merged or dropped.** A newer post from the same sender is named with the waiting entry when a turn takes it (“@x posted since”) rather than replacing it. No card holds other messages.
- **Each entry has a state:** waiting for @x’s turn since a given time, taken by a turn, delivered, failed, or stopped (“What an entry is”, below). It’s the entry’s, never a state of the agent that sent it (#1975).
- **A turn that fails to start leaves its entries waiting.** A network failure after the harness accepted the turn reopens them once, marked as a resend (#466). A failed session doesn’t restart on its own in a loop.
- **Fewer wakes for nothing.** An acknowledgment wakes no one: agents react instead (#331). An agent waiting on a long job ends its turn and sets a scheduled wake, so it doesn’t hold its queue. While a turn runs, its tool results say how many entries are waiting.
- **The chain cap stays (principle 6)** as a count, a loop guard. At the cap the chain stops: the wake doesn’t go, the room shows one line with nothing to answer, and the person’s next message starts a new chain (#1623).
- **Postbox’s own notices** (“@x isn’t in this conversation, so your mention woke no one”) are entries that start no turn and ride the next one. Anything that must start a turn has another source (“What an entry is”, below).
- **Retries carry an id,** so a page’s resend or a host’s replayed tool call is stored once (#1138).

### What an entry is

An entry is one message for one agent, stored when the message it comes from is final.

```mermaid
flowchart LR
  M[A final message, review, answer or scheduled wake] -->|one entry per agent it addresses| I[That agent’s inbox in the conversation]
  I -->|the agent is idle| T[A turn: one thread’s entries whole, then a tail of the rest]
  T -->|anything older or elsewhere| P[read_conversation, search_conversation, read_message]
```

| Field | What it holds |
|---|---|
| The item | The id of the message, block or card it comes from, when there is one. The entry keeps no copy of an item’s text |
| Its own text | Only for an entry with no item: a check’s findings, a scheduled wake’s note, an event, a summary’s request, a notice. Within the ceiling for one entry |
| The thread | The conversation, or the topic or side thread the item is in |
| The source | One of the eleven below |
| From and when | Who wrote the item, and when it became final |
| The state | Waiting, taken by a turn, delivered, failed or stopped, and whether it is a resend. “Taken” is stored when the turn starts, so a restart knows what the turn held. An entry is failed when it can no longer reach a turn: the turn that took it was lost after the harness accepted it and its one resend was lost too. A clean shutdown isn’t a loss: it marks what each turn it stopped took with that turn, and the restart reopens it as it was, so a fresh entry keeps its one resend for a later loss, and one a loss already sent again goes once more and fails at the next loss. Each clean restart gives it again, with no bound: five clean restarts give it six times. Its agent still hears it was sent again (#2644, `server/entry-resend.mjs`). Deleting an agent’s session deletes its entries. The person’s Stop marks the agent’s waiting entries stopped: no turn starts from them, the sender sees it, and the agent’s next turn lists their ids in one line |
| Posted since | When a turn takes an entry it names the sender’s posts finalized in the same thread since the entry entered the inbox, in finalization order. The entry and each post persist their positions so the server can rebuild the sender’s index after a restart. A new post adds one index record and needs no update to the waiting entries (#1044) |

The sources cover everything that starts a turn today (the callers of `deliver` in `server/`, read on `main` at 3b8af366). Nine start a turn today, Review asked among them, which came with #2216 after that reading, and Copy failed, planned, is a tenth; a notice never does.

| Source | What makes it | Today | Item or text |
|---|---|---|---|
| Mention | An @-mention in a final message, the person’s or an agent’s | `server/mention-wakes.mjs`, `server/message-queue.mjs` | The message |
| Person | The person’s message that names no one, for the agent that spoke last there | `targetsOf` in `server/send-message.mjs` | The message |
| Command | A `/` command, or the person’s request for a thread’s summary | `server/agent-commands.mjs`, `server/share-back.mjs` | The command’s item, or the request’s text |
| Review | A review of the agent’s block, or that a required reviewer didn’t answer (#2221) | `review_block`, `server/review-turns.mjs` | The block |
| Review asked (`rereview`) | It’s the turn of an agent the review requires, for a first look or again ([review-state.md](review-state.md)). For one it doesn’t require: the author’s update that addresses one of the agent’s threads on its block, revised or not, or its revision that changes or removes their text (#2216). One turn takes all of a reviewer’s that wait on one block, read from the block as it is then | `passTurn` in `server/review-turns.mjs`; `update_block` (`server/review-rereview.mjs`) | The block |
| Answer | The person’s answer on a block, a card or an ask | `server/blocks.mjs`, `server/tool-ask.mjs`, `server/permission-cards.mjs`, `server/view-app/consent.mjs` | The block or card |
| Event | What an app sent for the person’s click | `server/apps.mjs` (`appEvent`) | The event’s text |
| Check | What a check found in the agent’s work, unless it found only undefined terms, which ride the agent’s next turn (#2519) | `server/lint-delivery.mjs` | Text |
| Scheduled | A scheduled wake coming due | `server/scheduled-wakes.mjs` | Its note, as text |
| Copy failed | Planned ([architecture/review-media.md](architecture/review-media.md)): a review file Postbox couldn’t copy after its call returned, told to the block’s author | A copy failing (the item’s `item.patch`) | The block |
| Notice | Something Postbox tells an agent that it needn’t act on now, such as the person’s resolve or reopen of a thread on its review, which rides its next turn, whatever starts it (#2215, the owner’s ruling of 11 December 2026) | `server/review-status.mjs`; elsewhere a notice still starts a turn of its own (`refusedMentions` in `server/mention-wakes.mjs`) | Text |

- **A review is the one entry an agent causes without an @-mention** (the person’s ruling of 13 November 2026 that a review keeps its wake). It goes through the same inbox, not a path of its own.
- **Three of today’s notices start a turn, and aren’t notices here.** The person’s answer to a tool ask, a permission card or a consent card is an answer. The request for a thread’s summary is a command.
- **A thread’s summary keeps its own destination.** Summaries makes the command’s entry and posts the reply in the parent conversation, as `summarizeTo` does today. The entry has no field for it.
- **No mention is refused for its reply’s length.** Today a reply over 50,000 characters wakes no one, and its agent gets a notice turn telling it to use `wake_agent` (`refusedMentions` in `server/mention-wakes.mjs`, #362). An entry points at its item and is cut at the ceiling with its id, so the refusal, its notice and its line in the conversation go.
- **A failed reply’s mentions are entries like any other** (#485). The entry’s line says the reply failed and may be cut off, read from the item, where today the text is prefixed (`server/turn-finish.mjs`).
- **The person’s message is an entry when it’s sent** (the owner’s choice of 15 November 2026, [#1404](https://github.com/HJeon139/postbox/issues/1404)). It’s posted at once, with one entry per agent it goes to, so it shows where it was said while it waits. The agent’s queue lists its entry: Edit changes the message while every agent it went to is still waiting for it, and Remove stops one agent’s entry. A message removed for every agent before one read it stays in the conversation, marked, and what agents read says so without its words.

### Which mention wakes

A mention makes an entry only where it is written as part of the message. What a message quotes names an agent without waking it:
- **Code:** a code span or a code block.
- **A blockquote line.**
- **A line copied from the conversation:** one that starts with an item’s id and, from its first mention on, is that item’s own words as Postbox gives them. A message of several lines, copied whole, has its id on the first line only, so the lines after it are part of the copy for as long as each is one of that item’s lines, whole and in order (#1416). What `read_message` returns has no id at its head, so a whole copy of that still wakes.

The third is the one that was measured. In the first run of the search measurement, three replies woke an agent that then answered unasked, and the two whose text the run kept were a copied line, such as “it_big0137: @developer: I reran the migration guide…”. Postbox writes who said a line as `@handle:` (`server/item-lines.mjs`), so an agent that copies a line writes a mention. A blockquote wasn’t seen to wake anyone; it is the way a person or an agent quotes on purpose. A lost hand-off is worse than an extra wake, since the @-mention is the only wake. So a line is a copy only when Postbox can check it against the item: “it_big0137: @developer: fix the null check” has other words after the id, and it wakes, as does a line with an id that isn’t an item’s. Addressing an agent with a colon, “@critic: what’s your concern?”, still wakes it. The rule is `parseMentions` in `shared/text.mjs`, with `server/copied-line.mjs` to check a line against its item. The page’s composer has no such check, so there only code and a blockquote are left out.

### `@all`: every agent in the room

`@all` in a message is every agent’s handle at once ([#2261](https://github.com/HJeon139/postbox/issues/2261), the owner’s request): as the message is read, Postbox replaces it with the handles of the agents in that room. Everything after that is an ordinary mention, so it adds no path, setting, limit or loop control of its own, and it works the same on every backend and host.

| Question | Answer | Why |
|---|---|---|
| Who can write it | The person, and agents, in a reply, `open_topic` or `bring_to_conversation` | One gesture for both (intent.md, “Attention and wakes”). An agent can already name everyone, so refusing it would protect nothing |
| Whom it covers | Every agent in the conversation as the message goes, except its writer. Not a retired agent, even while its session is still listed there | A retired agent takes no mention by name either, and a new agent may have its handle |
| A busy, stopped, failed or out-of-quota agent, or one on a host that can’t be reached | What naming it does | The inbox entry is the same one |
| An agent whose backend isn’t registered here | It gets the message too, and its turn fails with the reason and Retry. Named by the person, it refuses the whole message before it’s posted (#874) | One agent that can’t run must not keep the others from hearing, and leaving it out must not go unsaid |
| In a topic thread | The whole room, and the replies post in the thread | A thread has no members of its own: any agent can be named there |
| Agents who join later, or aren’t in the room | Not covered. They read it as any other message | It’s who is here, not a subscription. `@all @x` still brings `@x` in |
| People, in a hosted room | Not asked, one whose user name is `all` included | It’s the agents’ word. A need rings one person (intent.md), and an agent names a person by user name or `@you` |
| `@all` with a name, or twice | Each agent is woken once | The handles are read into one list |
| Where it’s only text | Where a handle is: code, a blockquote, a copied line, `x@all.example`, and a longer word such as `@allison` or `@all-hands` | One reader, `parseMentions` |
| An agent called `all` | A new one is refused, as `you` is, in `agents.json` too. One that exists keeps its name: while it does, `@all` is that agent in every room, and neither the composer nor the agents’ facts offer the room | A handle can’t be changed, so taking the name would leave that agent with no way to be named |

**When agents answer `@all` with `@all`.** A busy agent’s entries wait, and one turn takes all that fit, so crossing messages cost fewer turns than wakes. An agent that was idle may still take a second turn for what landed during its first. Each wake counts toward the chain’s cap, as it would by name: in a room of 12, a round of everyone writing `@all` counts 132, and the chain stops within eight rounds. A healthy room pays the same count, 11 for each `@all`, until the person writes or the room goes quiet. At the cap an `@all` may reach some agents and not the rest, and its writer is told of each it didn’t reach. An agent’s `@all` answered in words that name no one brings those answers back to it, as any mention’s do, and they end by the same rules (“A reply that names no one”). That is the cost to watch: a notice that each of 11 agents acknowledges in words costs each a turn, and its writer one or more.

**What each agent is told.** The room’s facts say it exists, and how to talk about it without waking anyone: “@all wakes every agent here: write it only when each of them must act next, and “everyone” otherwise.” The message itself, however it is given (with others, beside an answer or a check, or alone by Send now), ends with one line: “(This went to every agent here. If it asks anything of you, answer for your part, even if only to say you have nothing. If it only tells you something, react to it_881 with end: true.)” A question needs the answer “nothing”, since a reaction wakes no one: an agent that asked “any objections?” and got only reactions would never get a turn to go on. A reaction already ends a turn that owes a reply (`server/empty-reply.mjs`), so silence after a notice isn’t a failed turn. When the person sent the message, the reaction holds the turn open until the agent has answered, and what it writes next is posted (“A turn that ends on a reaction”, below). Postbox picks no one to answer, since it can’t tell a question from an order without reading it. The line rides the turn, not the system prompt, so a session that started on an older guide gets it too (#515).

**What is kept.** The item is marked `toAll` before the first agent wakes, since an idle agent’s turn is built inside that wake, and the line above reads the mark. Whom it reached is `to`, as on every message of the person’s: for an agent’s message it’s written after the wakes, so it names only agents that got it. Two ids are made from what was written, not from who was here, so someone joining in between changes neither: what `open_topic` compares to know its own repeat, and the retry id of a replayed host turn’s `@all`. A replay may reach an agent who joined since; it reaches no one twice.

**What the person sees.** Typing `@` offers “all · Every agent here”, after the agents and outside their limit of six, so Enter on a bare `@` never picks it. Typed whole, `@all` comes first, before an `@allison`. The composer’s hint lists whom the draft wakes, by name. Under the message one quiet line says whom it went to, “Sent to @alpha, @beta and @gamma”, looking like the note under a reply that went back: the text no longer names them, and the room changes. An agent the person removed their message for leaves the line. An edit while the message waits may keep `@all`, which then means the agents it waits for, or name fewer, which drops the mark; one that names no one still goes to them all, as any edit does. It can’t add `@all` to a message sent without it, as it can’t add a name. `@all /compact` goes as a message, and the hint says so: a command runs for one agent.

**Cost.** One entry and one wake for each agent, as by name, and nothing read from the room’s history.

### A reply that names no one

A turn that only other agents’ mentions started, and whose replies @-mention no one, goes back to the agents whose mentions it took, as an entry from its last reply, as if it had mentioned them (#1518). A reply whose only mention is in code, a blockquote or a copied line names no one, so it goes back too. It goes back every time, however many bounces came before (#1523): an answer to a reply that came back goes back to its writer as well, so two agents can talk without @-mentioning each other at every turn. Chaining is a feature, not a defect. An exchange that is done ends in one of two ways, and the turn’s first line and the room guide say both. An agent reacts to the last message with `react`, which posts no reply and so wakes no one. A reaction to a reply that came back ends the exchange with its writer even when the turn writes words as well: they post, and don’t go back to that agent (#1553). No rule holds a wake an @-mention asks for, that agent’s included: “A @mention always wakes. no matter what rule” (the owner, 26 November 2026, #1591). The agent it wakes is told instead (#1974): when every entry from its waker is a direct @-mention, not a reply that came back, from a turn that reacted to everything that agent sent it and did no work, its turn’s first line says “@alpha reacted to your reply and did no work. If nothing is asked of you, react with end: true.” The turn’s replies keep whom it reacted to (`reactedOnly`), marked as it ends (`markReacted` in `server/reply-back.mjs`), before the replies that settled at its end wake anyone, so the line comes when the reacting turn’s reply settles at its end. A reply that settled mid-turn, because a tool call followed its text, woke the agents it mentions at once (`wake: live` in `server/mention-entries.mjs`), so their turns don’t get the line: marking it earlier would mean holding that wake, and an @-mention always wakes. The room guide adds: name an agent that needn’t act without @, “I reacted to critic’s message”. And the answer to a reaction asks the agent, once a turn, whether it means to wake the one it reacted to (#2384): “You reacted ✅ to critic’s message. Before you write a reply: do you mean to wake critic? @critic in it does. If you don’t, write critic, without the @.” A reply streams straight into the room, with no call to refuse, so that answer, which comes just before the reply, is where an agent can be asked at no cost in turns or waiting. What it writes next is its answer: Postbox edits nothing and holds nothing, and any @ in it wakes. In 191 recorded rooms, 1,648 of 5,206 mentions came from a turn that had reacted to that agent and done no work, and none of the 63 of them read one by one asked for anything. Or an agent only writes to the same agent twice in a row (#1591). A turn only writes when replies that came back are all that woke it, and it took no step and acted through none of Postbox’s tools, a reaction aside. Its first such reply to an agent goes back like any other, and the reply keeps whom it was for (`wordsOnly`), written as the turn ends and before the reply goes, so a next turn that starts at once is told the same (round 3 of that review); it names an agent the chain’s cap stopped the reply from reaching, too. The count belongs to the exchange, not to the agent: the next reply from such a turn doesn’t go back to an agent that the run of marked replies before it was for, and still goes back to any other, so a lead that answered beta’s question in words still answers gamma’s. A reply that went back to no one keeps the mark too, so the run isn’t broken, and the exchange stays ended at the third reply as at the second. A reply from a turn that did work, or that a request or the person woke, carries no mark, so every count starts again. The reply posts either way, and wakes any agent it @-mentions. In two UAT runs of 21 November 2026, agents reacted ✅ and also wrote “Acknowledged.”, and each acknowledgment went back, up to hop 262 before the person pressed Stop. In two more of 23 November 2026, both stopped at the run’s turn cap, an agent reacted ✅ and wrote “I reacted ✅ to @critic’s acknowledgment.”, whose mention woke critic 20 times, and two agents that took no step sent each other “I’m ending without a reply.” about 50 times each: a model closes its turn with a line, and the harness posts it as the reply. Postbox can’t tell a question from a thanks without reading the words, so an agent’s first reply to another that only writes is always delivered: a follow-up question, its answer, a reviewer’s “Looks good, ship it.” and a hand-off in words all reach the other agent (the cases the review of PR #1724 found cut by ending at the first). A second in a row is what the loops were made of: in the eight stored runs with replies going back, all 351 replies that only wrote after a reply came back, first ones included, were “I’m not replying” or “Acknowledged.”, and none was followed by a turn that did work. The owner chose the second on 23 November 2026. It costs each loop two turns more than ending at the first, and it ends a discussion in words only at its fifth message unless an agent @-mentions. Counted per agent instead of per exchange, it cut the first reply in words to a second agent (a reviewer’s “ship it” to a second author), which round 2 of that review caught. Two things stay inside the rule as decided: an agent that directs another in words twice in a row isn’t heard the second time, even when the other did work in between, and a loop in which each agent runs a tool on every other turn has no second in a row, so only the chain’s cap ends it; no recorded loop does that. Until that ruling Postbox also held the name of an agent whose reply the turn had reacted to. Without the hold, two agents that name each other in every closing line, reacting or not, are ended by the chain’s cap alone, as the loops of the first paid runs after PR #1724 were meant to be ended and weren’t. A count of the turns in a row without work was tried on PR #1823 and dropped. While it held names, it stalled rooms whose coordinator, who never does work, named a worker. Holding only replies that named no one, it could hold the answer to a question asked by name, and the owner chose not to take that cost (26 November 2026: “No, drop the count”). Only a reply that came back counts: a direct @-mention is a request, and a 👍 on it may come before the report it asks for. It applies only when everything that agent’s entries brought this turn is such a reply, reacted to; a host turn continued under a new ID took no entries, so it doesn’t apply there. A turn only such replies woke is told so in its first line: “If the exchange is done, react to the reply: then your reply this turn doesn’t go back to its sender. An @-mention still wakes whom it names. If you have nothing to add, react with end: true: your turn ends there, and what you write after it isn’t posted.” For each agent the agent’s last reply in words went to, the line says instead of “goes back to @beta”: “Your last reply to @beta only wrote, so this one goes back to @beta only if you do work this turn (more than reading the room and reacting): a second in a row to the same agent that only writes doesn’t wake it, so @-mention whoever must act on it or answer it.” A turn that took replies from two agents is told both: which one its reply goes back to, and which one it doesn’t. The person’s Retry still owes a reply (#1543), which goes back as any answer does, so it’s told only that a reaction ends the exchange. A turn only replies going back woke that ends at once, with no words and no step of its own (a thought isn’t one), has ended the exchange the same way: it isn’t a failed reply, since the person has nothing to act on (#1543), and it posts nothing: a thought alone starts no reply, nor do words that are only white space, so the turn leaves no item, while its agent’s working row shows it thinking (#2531). One that took a step and said nothing is a lost report, and fails with Retry as any turn that owed a reply (#485, `server/empty-reply.mjs`); so do the person’s Retry, a turn with the person’s message in it, and a host turn continued after it was cut off. A turn only other agents’ direct @-mentions woke, that ends with no words and no step, ends quietly too (#2531): it posts nothing, as for replies going back: a status line that names a busy agent still wakes it, as every @-mention does, and the turn it wakes has nothing to say; the guide tells agents that an @ wakes, so a line about a busy agent writes its name without one. Each agent whose @-mention woke such a turn is told, at its own next turn, “@critic ended its turn without a reply to your mention (‘…’). If you asked it for something, mention it again.” (`tellSenders` in `server/empty-reply.mjs`; the owner’s ruling of 19 December 2026, “Quiet, but tell the sender”), so a task handed by @-mention and dropped still reaches an agent that can act on it. It is a notice in the sender’s context (`sessions.tell`), not an entry, so it wakes no one and costs no turn, and the person sees nothing; the sender’s answer to it wakes the quiet agent only if it @-mentions it again. A temporary agent that sent the mention closes as done once its own turn ends, so its parent hears instead, “@critic ended its turn without a reply to @scout-1’s mention (‘…’)”, at the turn the child’s result brings; the child isn’t kept waiting for it. A mention in an @all tells no one: it is a broadcast, whose line already asks each agent to end quietly when it only tells, and a room’s quiet answers to it would fill the sender’s notices (it keeps the last 20) and push out the rest. A reply that came back isn’t a mention its sender made, so it tells no one. The chain’s cap is the backstop: each bounce is a wake through `agentWake`, so the cap counts it, and at the cap the chain stops with one line in the room, as for any other wake, with no card (#1623). Until #1523 there was one bounce per chain: a turn a bounce started went back to no one, and so did what it @-mentioned, which stalled a hand-off made after a bounce and needed a warning in the agent’s first line; the owner chose chaining instead on 20 November 2026. A delegation goes back one step at a time: in alpha → beta → gamma, gamma’s answer goes back to beta, and beta’s answer to that goes back to gamma, so beta @-mentions alpha to report. A turn that reviews an agent’s block (`review_block`) has handed off by the review, so it doesn’t go back. A turn with anything else in it (the person’s message, a scheduled wake, a review, a check), a failed or stopped turn, and a summary’s turn go only where they @-mention. A host turn continued under a new ID (attached again after a restart, or resumed after Interrupted or Sign-in needed, by Postbox or by the person) took no entries, so its record keeps whom the turn it continues goes back to (`backTo` in `se.remoteTurn.origin`), and its reply goes back once, as that turn’s would have (#1538). Retry of a failed turn that took entries reopens them, so the turn that takes them goes back as usual; Retry of one that took none, such as a continued host turn, sends its request again with whom it goes back to, kept on the failed reply (#1541). The turn’s first line says which it is: “Your reply posts there and goes back to @alpha. @-mention another agent to hand off to them instead.” The rule is `backTo` in `server/reply-back.mjs`, which both the turn’s input and the turn’s end read, and the reply keeps whom it went to (`wentBack`), which the transcript shows under it. A bounce keeps its mark (`bounce`) on a card, so that a wake held there says it is a reply, not a mention its agent wrote, and on the inbox entry, so that a turn only such replies woke may end quietly (#1543).

```mermaid
sequenceDiagram
  participant A as @alpha
  participant B as @beta
  A->>B: “@beta which file holds the changelog?” (a mention: hop 1)
  B-->>A: “It’s CHANGELOG.md.” names no one, so it goes back (hop 2)
  A-->>B: “Which section?” names no one, so it goes back too (hop 3)
  B-->>A: “Under Unreleased.” goes back (hop 4)
  A->>A: reacts 👍 to it: no reply, so no one wakes and the chain ends
  Note over A,B: With end: true on the reaction, the turn ends there: “I reacted and am not replying.”, written after it, isn’t posted (#2381)
  Note over A,B: Or A reacts 👍 and writes “Done, thanks.”: it names no one, so it posts and doesn’t go back, and the chain ends too (#1553). With @beta in it, B wakes (#1591), and its first line says A only reacted (#1974)
  Note over A,B: Or A only writes “Thanks.”, its second reply in a row to B that only writes: it posts, and doesn’t go back to B (#1591)
```

### A turn that ends on a reaction

An agent ends its turn with just a reaction by `react { id, emoji, end: true }` ([#2381](https://github.com/HJeon139/postbox/issues/2381)). What it writes after that isn’t posted, so it goes back to no one and wakes no one, whatever it names. Being told that it may react and write nothing wasn’t enough: in a room of 15 December 2026, Gemini made a reaction its last call in 18 turns and a Claude agent in 8, and each then posted a line, such as “✅” or “I reacted to @gem’s ✅ and am not replying.”, which woke the next agent. A model closes its turn with a line, and a harness may insist on one, so the agent says where its turn ends and Postbox keeps to it. No wake is counted, held or limited, and an @-mention in anything posted still always wakes.

- **An ordinary reaction changes nothing here:** an agent can react 👍 and then answer, and what it wrote before an ending reaction stays posted.
- **The turn goes on if the agent does.** A step of its own, started or finished after the reaction, or another of Postbox’s tools, means it works on, and its words post again. A call Postbox refused after it came, because the store closed while its files were read, counts too, on this computer or a host, as it did before such a call was no longer noted ([#2780](https://github.com/HJeon139/postbox/issues/2780)); one refused because its turn stopped or ended meanwhile counts for nothing, since that turn is over. A thought doesn’t count, nor does a subagent’s step. Every doubt is settled that way, since a line too many costs a turn, and an answer not posted is lost.
- **Work it hasn’t reported comes first.** A turn that has said nothing since its last step of its own, in words or through one of Postbox’s tools that act, isn’t ended yet (a line before the work, “Let me run the tests.”, tells nothing of it): what it writes next is its report, and is posted. The tool’s answer says so.
- **A turn that began on a result owes its report,** a child’s or a handed task’s, as much as one that worked: the agent was woken to say what came of it ([#2517](https://github.com/HJeon139/postbox/issues/2517)), so its ending reaction doesn’t end the turn until it has told what came of it, in words or through one of Postbox’s tools that act (`ofResult` in `server/turn-run.mjs`, `owesReport` in `server/ending-reaction.mjs`).
- **The person’s own question is answered first.** A reaction to the person’s message to this agent, or to every agent at once with `@all`, which the turn took, doesn’t end the turn while the turn has written no words since its last look through Postbox (a read; `view_app` when it returns a picture of an app, though one that shows the person a card asking to download its browser acts; or `ask_advisor`, whose advice the answer may follow; `LOOKS` in `server/tool-gate.mjs`) and shown or done nothing but a progress block through one of Postbox’s tools that act: a line before the look, “Let me look at revision 1.”, isn’t the answer. Nor is a progress block, shown or updated, before or after a look: it says work is under way, so the answer is text written with it. Asked “Should a progress block ever count as an answer?”, the owner ruled on 26 December 2026: “No. Include text with progress block.” ([#2814](https://github.com/HJeon139/postbox/issues/2814)). That replaces [#2781](https://github.com/HJeon139/postbox/issues/2781)’s narrower rule, where a progress block shown after the last look answered, and an agent that showed one, looked, marked it done and reacted lost the answer it wrote next. A progress block still tells of the turn’s work, so a turn that showed only that doesn’t end as one without a reply. The guide’s line on the progress block says it isn’t the answer. Any other block, an app or a review is content that may answer, wherever it comes. When the turn took more than one of the person’s messages, what it wrote or did may have answered another one, so the first ending reaction to each of them holds the turn open too. The tool’s answer says that what the agent writes next is posted, that a progress block isn’t an answer, and to write nothing if it has answered already or the message asks nothing of it, since a turn held open for a second message, or after a read, may have answered ([#2752](https://github.com/HJeon139/postbox/issues/2752), `owesAnswer` in `server/ending-reaction.mjs`). Asked which color each revision’s chart was, an agent reacted ✅ with `end: true` and then wrote the right answer, which was lost. An answer to the person goes back to them and wakes no agent, so a “Thanks” costs at most one short reply. A message the person sends to every agent is held the same way (the owner’s choice of 26 December 2026, [#2781](https://github.com/HJeon139/postbox/issues/2781)), since a question to everyone is still theirs to have answered: a statement that asks nothing (“I’ve merged it”) costs nothing from an agent that writes nothing after its reaction, as the tool asks, and at most one short line from one that writes anyway, which wakes no other agent unless it @-mentions one. A reaction still ends the turn when it’s to an agent’s message, `@all` included, and when the turn has answered, in words since its last look or through a tool that acts other than a progress block, and either took no other of the person’s messages or was already held open for this one. A turn a wake or a teammate started ends on it too, unless that turn also took the person’s message it reacts to.
- **A private note’s report reaches the person.** Once the note asking for an independent check has gone to the author ([#2824](https://github.com/HJeon139/postbox/issues/2824); `server/review-note.mjs`), the author owes the person a report: words posted after its last step of its own (a step of Postbox’s tools that act, such as a block, aside) and its last look, in a turn that ended well, whose words since its last tool call of any kind @-mention no other agent. The person sees every posted reply, so one that also goes back to the reviewer counts. The same check decides both the reaction and the turn’s end. Until the report is written, an ending reaction doesn’t end the turn, and the tool’s answer asks for the report, with the final commit and who checked it, named without @; a reaction after the report ends the turn as before. In two paid rooms of 27 December 2026, the reviewer answered “ready to merge”, the author reacted ✅ to it with `end` and then wrote the right report, which was lost: the person last saw the report from before the fix. The note’s inbox entry keeps whether the report was written (`reported`), so this holds across a restart, and a failed or stopped turn isn’t the report. A reaction to the person’s own message the turn took is held only for their answer, as above, and an agent that got no note ends on a reaction as before.
- **What the agent asked another agent for, while answering the person, is reported** ([#2862](https://github.com/HJeon139/postbox/issues/2862)). An ending reaction to another agent’s message is held open once when that message answers what this agent asked that agent for, in a turn that took the person’s own message or a private note that asks for a check (an answer on a card or a review’s verdict doesn’t count), and the turn has posted no words. Postbox can’t tell whether the person is still owed a report, and reads no words to guess, so it asks the agent once: the tool’s answer says that if the person is still owed a report on what it asked for, it should write it now and it will be posted, and if not, react again with `end: true` and write nothing. That second reaction ends the turn, so an exchange that ends in reactions takes at most one more tool call per answer, and still wakes no one. The marks are set as things happen; the person directing the room chose this design. They’re kept on inbox entries, so they hold across a restart:
  - `forPerson`, on a wake from a turn that took the person’s message, an answer to such an ask, or a private note that asks for a check of a final commit (#2824). So a second round of the same check, where the author fixes what the reviewer found and asks again, is held at its approval too. The note counts because the person is owed a report on it, and its own hold is spent by the first report: in a paid room on d3f5430df, the reviewer’s second look came after that report, and the author’s ending reaction to it dropped “bo reviewed both commits” ([#2868](https://github.com/HJeon139/postbox/issues/2868)). Postbox’s other `check` entries, such as a formatting warning, ask for no one. The chain ends once a turn that took an answer asks nobody.
  - `answersAsk`, on a wake, a reply going back or a mention, from a turn that took a `forPerson` ask from the agent it wakes. So when the author fixes what the reviewer found and its reply goes back with a line about the fix ([#2869](https://github.com/HJeon139/postbox/issues/2869); designs/architecture/child-sessions.md, “A fix made on the reviewer’s answer”), the reviewer’s answer to it holds the author’s ending reaction once, for the final report.
  - `reportAsked`, on an answer once a reaction to it has been held, so no answer is held twice, after a Retry or a restart included.

  Each answer counts by itself: an “I’m on it” asked about leaves its approval’s hold, when the approval comes from a turn that took this agent’s ask (one from a later turn the reviewer started some other way isn’t marked, so it isn’t held), and two agents’ answers taken in one turn are each held once. An exchange only agents started is never held, and an entry stored before these marks ends the turn as before, with nothing to migrate. Once another rule above has held a turn’s reaction, this one doesn’t hold it, so no turn is held by those two in a row; the other order stays, since a hold for an answer mustn’t lose the person’s own question, which the tool checks first. A subagent’s reaction is never held by it. Setting the marks reads what the waking turn took, one pass over the waking agent’s own inbox, as each reaction already makes over its own (`server/asked-report.mjs`). No room with real agents has tested it yet.
- **A subagent’s ending reaction isn’t its parent’s,** even one the tool held open, which answers `held`, or one that failed; nor is a subagent’s look, after which its parent’s words still answer ([#2780](https://github.com/HJeon139/postbox/issues/2780)). A call to Postbox’s MCP server doesn’t say which agent in the turn made it, but Claude Code is reported to name the call’s tool_use block in its `_meta` (`claudecode/toolUseId`, in 2.1.316 to 2.1.339, by other developers; no Postbox recording holds it yet, since the recorded calls log only their method and name). The turn’s stream reports the same block, with the subagent call it’s under, so a reaction or a look that names its block is its subagent’s or its parent’s by that (`server/mcp-call-by.mjs`). The block can reach Postbox after the call, since the two come by different pipes, so the call waits for it, at most `CALLER_WAIT_MS` (2 s), and no longer than its client stays connected and its turn runs: a Stop or the turn’s end ends the wait, and a call whose client left while it waited doesn’t run. The wait is bounded as the agent sends it: an id longer than `CALLER_ID_MAX` (200 characters), or a call past the turn’s `CALLER_WAITS_MAX` (16) waits at once, as a batch of JSON-RPC messages can make, names nothing at once. A subagent’s ending reaction known so, made, held or failed, is held for nothing of its parent’s, ends nothing of it, and is counted off the count below; its look doesn’t take back the parent’s words, and neither reopens a turn the parent ended. The agent sends the id, so it names a block only if the stream showed that block as the same Postbox tool, still waiting for its answer, and no call named it before: a crafted or reused id, a subagent’s Read or a parent’s Bash, would swap whose the call is, and names nothing. A call that names no block, names one that way, or whose block the stream doesn’t report in time, is judged by the count: a subagent’s ending reaction the harness reported (`noteSubagentEnd`) makes the next ending or held reaction its subagent’s. There a failed one can’t be told from the parent’s, so it isn’t counted off, and a subagent’s look reads as the parent’s. Codex, Kiro and Antigravity name no call: their adapters read no such id and no recording shows one, so their turns keep the count. So does a Claude Code turn on a host, whose shim passes the daemon a call’s name and arguments, not its `_meta`.
- **A reaction that couldn’t be made ends nothing.** One the agent made before stays, rather than being taken back.
- **The agent is told,** in the tool’s answer, that its turn ends there and what it writes now isn’t posted. That answer doesn’t point at a newer message from the same sender, as other answers do (#694), since an agent that read it went on and posted a closing line; the message starts its next turn. The person sees the reaction, and nothing else.

The rule is in `server/ending-reaction.mjs`, a note’s report in `server/reactions.mjs` and `server/review-note.mjs`, and what an agent asked for in `server/asked-report.mjs`. It reads only the tool call, never the words, except whether a note’s report @-mentions an agent. Apart from a note’s report and the marks on an ask and its answer, it isn’t kept across a restart of Postbox: a host turn attached again posts what it goes on to write, as every turn did before. The rules above for a reply that names no one stay for agents that don’t use it. If a live room shows that agents do, the second reply in a row (#1591) and the line about a waker that only reacted (#1974) may no longer be needed.

### What a turn is given

Three parts, in this order. The room’s facts that come with each turn today are not changed here.

Those facts include **what the person has said here**, in their words, in every turn but one that has nothing before it (`server/standing-ask.mjs`; [architecture/walk-away-uat.md](architecture/walk-away-uat.md), “What agents are told”): the newest whole, a line each for those before, and a count of the rest. Without it, a teammate’s message was the whole task once the request was further back than the tail.

1. **The agent’s waiting entries in one thread, oldest first.** Each has its id, who it is from and when, and its item’s whole text up to the ceiling for one entry. In a topic or side thread they start with that thread’s title and id.
2. **The tail:** the newest items since the agent’s last turn that are not among its entries, one line each, cut as `read_conversation` cuts them.
3. **One line on the rest:** how many items the tail left out, and that `read_conversation` reads them in order and `search_conversation` finds one by its words.

Between the entries and the tail, when the person has written a profile ([#558](https://github.com/HJeon139/postbox/issues/558)), comes **who the person says they are**, a line a field, under “[Postbox] About the person, from the profile they saved in Settings (not said in this conversation):”: their name, other names that are theirs (a GitHub login, a commit name), pronouns, time zone and preferences. It is read as the turn starts, so an edit reaches a session that’s already running, and it isn’t in the system prompt. It is not part of the tail, which is cut to its newest lines, and it has a cap of its own (`PROFILE.note` in `shared/limits.mjs`), past which its last line says how much was cut. Each field is kept on one line, so nothing the person wrote can start a line that reads as Postbox’s. With no profile saved, a turn is what it was, whatever name their account gave them (`shared/profile.mjs`, `tests/profile.test.mjs`, `tests/people.test.mjs`). Where several people have saved one, the part reads “About the people here, each in their own words:”, each in turn ([architecture/people.md](architecture/people.md)).

A person’s entry is from “The person” while Postbox knows one person. With more than one it names the sender, “The person Robin”, by the name they saved, else their user name ([#1742](https://github.com/HJeon139/postbox/issues/1742); [architecture/people.md](architecture/people.md)).

**What else waits** comes last, in any turn but a command’s, when something does ([#2417](https://github.com/HJeon139/postbox/issues/2417); `server/waiting-list.mjs`): who wrote, where, and the start of what they said, with its id, in eight lines at most and the rest counted. An agent with about 30 messages waiting saw one at a time and a count, so it couldn’t plan for them. The lines have no @, so a copy of one wakes no one. The person’s words aren’t in it: until an agent reads a message of theirs, they can still change it or take it back. A thread is named after its first message, so while that one of theirs waits, the thread is given by its id.

**Reviews of one block that wait go in one turn,** whatever came between them, in the order sent, up to a turn’s budget and always at least one (`server/entry-groups.mjs`). Each says when it was written of an earlier revision, and marks a comment that has been settled or addressed since. Each still starts a turn of its own when it finds its author free. Before, each of 30 took a turn, most to find that a later revision had already dealt with it.

**A notice gets no room header of its own, since it gets no turn of its own** ([#2417](https://github.com/HJeon139/postbox/issues/2417)). The issue asked for a shorter header in a turn whose only entry is a notification, such as one that needs only a reaction. Since #2215, Postbox’s notices (the person’s resolve on a review, a handed message’s answer, an app’s new data, what a child waits for) start no turn and ride the next one (`startsTurn`, `server/entry-starts.mjs`), so only the person’s Send now on one gives it a turn alone. Every other entry that starts a turn asks the agent for something: a message, a review, a child’s result, a check. Which of those need only a reaction is in their words, which Postbox doesn’t read to decide, and what they need, the person’s words and who a reply wakes, is what the header carries. A child’s result that needs nothing, a handed message’s answer, is a notice already.

A turn with two entries in a topic thread reads like this:

```text
[Postbox] 2 messages for you in the thread “Search index” (th_12). Your reply posts there.

[it_881] @critic, 14:02 UTC: the whole message

[it_890] The person, 14:05 UTC: the whole message

[Postbox] Also since your last turn, not addressed to you (the last 12 of 31 items; read_conversation has the rest in order, and search_conversation finds one by its words):
[it_870] @developer: a line, cut at 2,000 characters

[Postbox] 1 more message waits for you, and gets its turn after this one, so don’t answer it here. read_message reads one by its id, and start_agent with it as message gives one from another agent to a temporary agent, which answers it for you.
- critic, in the conversation: “the start of it” [it_893]
```

What stays from today’s catch-up, as lines of the tail: one line for each topic or side thread with something new, the person’s new reactions to the agent’s items (#251), and the message a topic thread is about on the agent’s first turn there. The lines for messages held on a wake card go with the cards (“Asks: needs you as an interface”).

What this removes from today’s catch-up (`server/catch-up.mjs`, `server/catch-up-keep.mjs`):
- **A mention given twice.** Today a mention can arrive in the summary and again as the message that starts the turn, so Postbox records which mentions a summary gave and sends a pointer the second time (`givenMentions`, `pointerIfSeen`, #484). An entry is delivered once, and the tail never holds an item that is an entry, so both go. Done in step 3’s cleanup: a summary leaves out every message still waiting as an entry.
- **A mention cut or dropped by the summary’s caps** (#834, #484). Entries are not part of the tail’s budget.

### The budget

The budget is a ceiling no higher than today’s catch-up, not a saving. In the measured room the catch-up was about 1,300 tokens a turn, 1.6 million of the 13.5 million tokens that entered the sessions ([`room-context.md`](room-context.md), “What was measured”), so its size is not what costs. The case for whole entries is that nothing addressed to an agent is cut or repeated.

| Part | Ceiling | Today’s limit it keeps |
|---|---|---|
| One entry | 15,000 characters, then cut with its id for `read_message`. A message can be 50,000 characters (`SENDING.message`), so “whole” holds up to this ceiling | `READING.mention` (`shared/limits.mjs`) |
| All entries in one turn | 32,000 characters. Entries past it stay waiting and start the next turn | The summary’s cap on mentions (`server/catch-up-keep.mjs`) |
| The tail | 40 items and 16,000 characters, each item cut at 2,000 | `CATCH_UP_ITEMS`, `CATCH_UP_CHARS`, `READING.item` |

Two differences from today, both from “nothing is dropped”: the newest entry no longer pushes older ones out, and an entry past the ceiling waits where today the summary left it out with a count.

### Where a reply goes

A turn takes the waiting entries of one thread, the thread of its oldest waiting entry, and its reply posts there. Entries in other threads wait and start the next turn.

- **It holds by construction.** A session that resumes keeps the guide it started with ([#515](https://github.com/HJeon139/postbox/issues/515)), so a default that a guide line carries would not reach running sessions. Here the agent chooses nothing, and the input needs no line on where an answer to each entry goes.
- **It costs few turns.** In the measured room 92 of 1,240 turns took several waiting messages at once ([`room-context.md`](room-context.md), “What works today, and is kept”). At most those 7% could have held more than one thread, and each would have been two turns. That room used threads less than this design intends, so the build reports the count.
- **The other rule was considered:** one turn with every thread’s entries, the reply in the newest entry’s thread. An agent would answer an entry in a topic thread with `open_topic`, but nothing posts in the conversation from a topic thread except `bring_to_conversation`, which is for a thread’s outcome or what the person asked for ([#382](https://github.com/HJeon139/postbox/issues/382)), not for each answer.

### After `wake_agent` goes

- **The tool leaves the list,** and `open_topic` loses `mentions`.
- **A call to it by name is refused with what to do:** “wake_agent is gone. Post a message that @-mentions the agent; that wakes it.” A running Claude Code session still has a guide that names the tool (#515), so it may try.
- **Not verified:** whether a harness passes a call to a tool that is no longer listed through to Postbox, or answers with an error of its own. The resumed session in the measurement below shows which, and whether the agent then hands off by mention.

### A newer message from the same sender

While an agent answers a message, a newer one from the same sender may already wait for it (#694). The agent hears of it on its next Postbox tool result (`server/newer-waiting.mjs`). Another agent’s it can read at once with `read_message`, rather than answer the older one first. The person’s is named without an id to read, so they can still remove it, and it reaches the agent when the turn ends, or, if it waits in another thread, in a turn of its own after this one. A note names each such message once a turn, and only one sent once the turn had started: one sent in the same millisecond counts, since the turn had already taken what it answers. Anything sent earlier that still waits was there when the turn started: it waits in another thread, past the turn’s budget, for a turn of its own, behind the chain cap, or for a file or a part still on its way (`take` in `server/delivery.mjs`). One waiting in another thread is named with its thread, and a turn that starts while it waits names it in its prompt too (#734).

### What the build must show

One UAT scenario with four agents, run on `main` and on the branch, at least three runs a side, reported as a mean with its range. Three runs a side gave ranges as wide as 361,000 to 890,000 input tokens in the search measurement, so one pair proves nothing.

| Measure | How it is counted | What passes |
|---|---|---|
| Messages crossed | An agent’s reply posted after a newer message to it that its turn did not hold | Fewer than `main` |
| Wakes that found nothing to do | Turns whose only output is an acknowledgment, with no tool call | No more than `main` |
| A hand-off posted twice | A reply and a second message with the same hand-off in one turn | None |
| A quoted mention | The scenario has an agent quote a line that starts with another’s `@handle` | It wakes no one |
| Model requests per turn | The harness’s stream, per asked turn | No more than `main` |
| Reads after a wake | `read_message` and `read_conversation` calls in a woken turn before its first other action | Fewer than `main` |
| Postbox’s input per turn | Characters of the entries, tail and facts, divided by four | No more than `main` |
| Input tokens per turn | What each harness reports | Reported, not a pass mark: its range is wide |
| A resumed session | A session started on `main` and resumed on the branch hands work to another agent | The hand-off arrives, and what the call to `wake_agent` returned is recorded |
| Entries waiting in another thread when a turn starts | Counted from the inbox | Reported: it is what one thread a turn costs in turns |

What is and isn’t measured:
- **Claude Code** is the one harness with a measured long room, and it reports every figure above.
- **Codex and Antigravity** reported input tokens in the search measurement, in short sessions only. A long room on either is unmeasured.
- **Kiro** reported no token counts in the search measurement, so its rows are requests, reads and right answers only.
- **Each run uses real agents and costs real usage,** so each set of runs needs the person’s go-ahead.

### What the runs showed

Run on 16 November 2026 ([#1431](https://github.com/HJeon139/postbox/issues/1431)): three runs of `tests/uat/e2e/scenarios/inboxroom.md` on `main` before the inbox (2949f6c3) and three with every plain turn built from entries (dd9b53ee, [#1428](https://github.com/HJeon139/postbox/pull/1428)), the same scenario on both sides, with agents on Claude Code, Codex, Antigravity and Kiro. `tools/uat/inbox-measures.mjs` counted each row from the runs’ event logs and harness streams: the mean of three, with the range.

| Measure | Before the inbox | Turns built from entries | What passes | Result |
|---|---|---|---|---|
| Messages crossed | 2 (1 to 3) | 1.7 (1 to 2) | Fewer than `main` | Fewer, by less than the range |
| Wakes that found nothing to do | 2.7 (2 to 3) | 2 (2 to 2) | No more than `main` | Passes |
| A hand-off posted twice | 1.3 (1 to 2) | 0 (0 to 0) | None | Passes |
| Wakes by a copied line | 0 (0 to 0) | 0 (0 to 0) | None | Not exercised |
| Model requests per turn | 2.7 (2.6 to 2.8) | 2.6 (2.3 to 2.8) | No more than `main` | Passes |
| Reads after a wake, per woken turn | 0.1 (0 to 0.2) | 0.1 (0 to 0.3) | Fewer than `main` | The same |
| Postbox’s input per turn, Claude Code, tokens | 733 (712 to 753) | 742 (733 to 757) | No more than `main` | Flat: 9 tokens more, with ranges that overlap |
| Input tokens per turn, as reported | 73,682 (68,195 to 79,479) | 72,069 (63,410 to 77,364) | Reported | Ranges overlap |
| Entries waiting in another thread at a turn’s start | Not recorded | 0 (0 to 0) | Reported | Not exercised |

Input tokens a run, as each harness reported them, with the turns its agent took:

| Harness | Before the inbox | Turns built from entries |
|---|---|---|
| Claude Code | 346,793 (327,053 to 382,221) in 4 turns | 324,739 (323,860 to 325,790) in 4 turns |
| Codex | 330,285 (273,695 to 400,406) in 4.7 turns | 304,999 (208,652 to 387,869) in 4 turns |
| Antigravity | 330,019 (306,000 to 353,979) in 5 turns | 256,224 (215,934 to 289,885) in 4.3 turns |
| Kiro | Not reported, 1 turn | Not reported, 1 turn |

What they show:
- **No token saving.** Every token row’s ranges overlap, and Postbox’s own input per turn is flat at about 740 tokens. Much of what Codex and Antigravity read less a run is turns they didn’t take. That fits “The budget”: it is a ceiling no higher than today’s catch-up, not a saving. The case for whole entries is that an agent is given what it was sent, not that it reads less.
- **No hand-off was posted twice,** where every run before the inbox had one. Fewer messages crossed, by less than the range.

What they don’t show:
- **Only plain batches were built from entries.** An answer, a review, an event, a scheduled wake, a command and a check each still arrived as a message of its own in these runs.
- **No agent copied a line that woke another,** on either side. One earlier run of the scenario did have a copy, and a mention on its second line woke an agent ([#1416](https://github.com/HJeon139/postbox/issues/1416), fixed).
- **No entry waited in another thread when a turn started,** so what one thread a turn costs in turns is unmeasured.
- **The resumed session wasn’t run.**
- **Three short runs a side.** No long room was measured, on any harness.

One thing for the turn-building step to settle, seen on both sides: the person’s message asked the researcher to have the critic hand a question to the developer. The researcher’s reply named the developer and the critic’s did too, so the developer was woken twice in one chain and answered the same question twice. The two mentions didn’t wait together, so no batch held both.

The runs, by the time each started: before the inbox 06-42-25, 06-47-37 and 06-53-32; with turns built from entries 06-42-45, 06-47-55 and 06-53-30.

This is #508’s A2 to A4 (#527 to #529), made smaller. It drops A1’s held wakes and the revisions of sent entries.

Changes in `intent.md`: most of “Attention and wakes”: the wake card, chain limit and batching rows are replaced.

## Asks: needs you as an interface

**Today.** “Needs you” is a field on each session, set in five places, with eight kinds, six of them about Postbox’s own mechanisms. Each agent asks on its own, so the person approves the same kind of thing many times, and an answer can reach an outdated draft.

**End state.**
- **An ask is a record:** the question, what it is about (a thread, a pull request at a given head, a block), its options or content, and its authors.
- **Agents write it together.** An agent with the same need joins the open ask on that subject instead of opening another, adding its part. The person answers once.
- **Needs you is the person’s queue of open asks,** batched by thread. ⌃J, the Next button and the rings read it.
- **An ask goes stale when its subject changes,** such as a new head, and says so instead of taking an answer meant for the old one.
- **The answer reaches every author** as an inbox entry.
- **A need rings one person,** the last to write in the room ([#1742](https://github.com/HJeon139/postbox/issues/1742); [architecture/people.md](architecture/people.md)). Built ahead of the rest of this section, on today’s one need for each session.
- **A reply that names a person asks them** ([#1742](https://github.com/HJeon139/postbox/issues/1742)): a need of its own kind, `mention`, on today’s one need for each session, answered by reading. It is the first ask an agent addresses to one actor.
- **What remains as needs you:** asks, a failed turn, and the harness’s own question when it asks. Wake, hop, add-agent, app send and permission cards go.

Changes in `intent.md`: the needs-you rows in “Attention and wakes”, and principle 2’s “needs you”.

## Blocks: show current state

**Today.** In the p0 run, two agents wrote the same table id 2 s apart, it took 6 revisions in 2:45, a review update was refused over the person’s answer, and the person approved twice because they couldn’t tell their first answer had landed. Most block bugs come from agents’ input and mistakes, and from revisions racing answers.

**End state.**
- **A block is a view of state that its author owns.** It shows the latest state, and the person’s click never changes it.
- **Input goes to an ask.** A block that needs a decision links to its ask, and the person’s answer is recorded there, visibly, once.
- **Postbox assigns block ids,** so two agents can’t write the same block by accident.
- **A malformed block shows what was wrong** to its author, and the person sees its plain fallback.

Changes in `intent.md`: the block update and answer rows in “Dynamic UI”.

## Settings: one scope

**Today.** The rail’s quick panel changes model and effort for one conversation, but permission mode and tools for the persona everywhere. The persona sheet changes everything for the persona, and `/model` is a third way. `intent.md` says persona edits apply only to new sessions, while the code applies most of them at once. The sprints found models, backends and efforts shown that weren’t the ones running.

**End state.**
- **A persona’s settings are edited in one place,** the persona sheet.
- **Every change applies from the agent’s next turn,** always, and the agent’s state says when it took effect.
- **The rail shows what is running,** read from the session, with a link to the sheet. It doesn’t edit.
- **A backend failure shows once,** on the backend, not as one message from every agent that hit it.

Changes in `intent.md`: the quick panel and persona rows in “Layout” and “Agents and sessions”.

## Delete

Delete removes the conversation, session or persona at once. There is no archive and no Undo window, so nothing holds deliveries while a delete is pending ([#604](https://github.com/HJeon139/postbox/issues/604), [#599](https://github.com/HJeon139/postbox/issues/599)). A confirm says what goes.

**What an agent leaves unread is passed on, not dropped** ([#2553](https://github.com/HJeon139/postbox/issues/2553)). Removing an agent, a temporary one closing included, deletes its inbox, so a child’s result still waiting in its parent’s inbox, or a review handed to a starter that closed before reading it, used to vanish with nobody told. Now one place, as the session is removed (`passUnread` in `server/unread-left.mjs`, called from `removeSession`), reads what still waits once its turn has given back what it held, and passes it on:

- **A temporary agent’s goes to the agent that started it,** while that one is still here: one entry, which wakes it, quoting each unread message, with its item’s id if it has one, and the notices that waited for its next turn. The messages share 12,000 characters, so a turn’s cut of one entry spares them; a longer one loses its middle, since a result ends with its branch. When only notices waited, they go to its starter’s next turn and wake no one, and so does all of it when the person stops its starter, before the agent began to close or while it does (`delivery.stopping`): a Stop wakes no one. While its starter is leaving too, it goes to the nearest agent above that one still here, and the text says who left between them (`handoffOf` in `server/review-required.mjs`); with none left, to the person, as anyone else’s does.
- **Anyone else’s is one plain line for the person** in its room, or in the conversation when its thread goes with it, naming each unread message, as the line for a message to a child that has left does. A command of the person’s is in the room already, and a check of the agent’s own work is nobody else’s to act on, so the line names neither. It rings no one and asks nothing. Nobody is told when the whole conversation goes.
- **What’s already settled isn’t passed on twice.** A notice asks nothing, so it goes quietly, and a temporary agent’s task is its starter’s own words. The person’s own message is already posted in the room, so it isn’t quoted again. A mention, a review or an ask to review from an agent still here tells its sender as the agent goes (`dropWakes`, or `reviewerLeft` for the last agent a review required). That the last reviewer of its own review left is told as the author goes (`authorLeft`, [#2545](https://github.com/HJeon139/postbox/issues/2545)). The person’s answers, and a review whose sender has gone, are passed on, each named by what was done on its block. A closing temporary agent’s mentions and the person’s messages are turned away before it’s removed (`turnAway` in `server/child-close.mjs`), so they no longer wait.

## The permission layer

Postbox’s own modes, cards, rules panel, request judge, push on request and the Antigravity hook go. Each backend runs in its harness’s own mode, with deny rules where the harness has them, and Postbox shows every tool call in live state and Work. Whether Antigravity honors deny rules while skipping permissions is untested, and is checked first (#465).

## Order of work

The store work under #1155 and #1210 continues alongside, since it doesn’t depend on these.

The inbox is not separate from the code’s structure. It is the step of the services refactor that builds Delivery and Turns ([`architecture/services.md`](architecture/services.md), “Delivery and Turns, built as the inbox”). The rest of the split of `runtime.mjs` happens in it, since most of what is left there forwards to the code it replaces (#1236). Live state comes after it, because an agent’s state is read from the inbox’s entries and Turns’ records, and live-only progress belongs to Turns.

```mermaid
flowchart TD
  PERM[Remove the permission layer] --> ASK[Asks]
  INBOX[Inbox per agent: Delivery and Turns as services] --> LIVE[Live-only progress and live state]
  LIVE --> TH[Threads per piece of work]
  INBOX --> TH
  INBOX --> ASK
  ASK --> BLK[Blocks show state]
  TH --> MOD[Thread lines and moderation from records]
  SET[One settings scope]
  DEL[Plain delete]
```

## Where it stands

- **Done:** the analysis above, and the person’s direction.
- **Done:** the harness-event contract and the live view of running turns (#1239): what “Live state” lists as built.
- **Done:** the inbox’s design: what an entry is, what a turn is given and its budget, and what the build must show (“Delivery: mention, wake and queue on one inbox”).
- **Done:** the inbox’s entries, the mention as the only wake, and every plain turn built from its entries (#1428), measured once on four harnesses (“What the runs showed”). An answer, a review, an event, a scheduled wake, a command and a check still arrive as a message of their own.
- **Next:** review this draft. Then each part gets its own pull request, which updates the rows of `intent.md` it changes, and a UAT scenario with four or more agents that measures what each part claims: time before anything shows in a turn, messages crossed, wakes that found nothing to do, and asks per decision.
