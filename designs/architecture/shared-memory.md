# A conversation is shared memory

Part of [the architecture](../architecture.md). What each agent in a conversation reads of it, and how a topic thread’s agent answers.

**Decision.** Every agent in a conversation can read all of it.
- **A marker per session:** each session records the last item it was given (`seenItem`).
- **Catch-up:** each delivery starts with the items after that marker, written as plain lines (“The person, to @critic: …”, “@indexer: …”, “@critic showed a review block …”), leaving out the agent’s own messages and the message being delivered.
- **Caps:** at most 40 items or about 16,000 characters. Messages that @-mention the agent come first, within a cap of their own of about 32,000 characters (`MENTION_CHARS`), so the rest’s caps can’t push one out ([#484](https://github.com/HJeon139/postbox/issues/484)). When items are left out, the catch-up says how many, of what kinds (“10 messages from other agents”, “2 mentions of you”), and which `read_conversation` `skip` reaches them.
- **A mention given once:** a message still waiting for the agent as an entry is left out of the catch-up, so it reaches the agent once, whole, in the turn that takes it, not first in a summary and again as new ([#484](https://github.com/HJeon139/postbox/issues/484)).
- **Joining:** a new session starts with no marker, so an agent that joins a room gets its recent history.
- **Further back:** `read_conversation` returns older history on request, in order.
- **By words** ([#1340](https://github.com/HJeon139/postbox/issues/1340)): `search_conversation` finds items of the conversation and its topic and side threads that match a query, best first, each with its id, when it was posted, its topic or side thread, who wrote it and the words around the match. It reads the index the page’s search box reads (`server/thread-search.mjs`), and on a host it asks Postbox, which holds the index. The first search shares a build with other requests for that conversation, yielding between batches of 256 items. Later searches score only items that contain a query word. A common word can still match most of the room, and the first build still reads every item. The first search pays to record word-to-item matches once, in batches that let other rooms keep receiving events. Later rare-term searches can use those matches directly. See [#2115](https://github.com/HJeon139/postbox/issues/2115).

  Each word stores its matching document positions. Most words in a varied room need just one position. Words with more matches share a list of positions and record frequencies only where a document repeats that word. The index keeps the original text to remove its terms if the text changes. When the text is unchanged, an item update touches only its source and tie order.

  In the [benchmark for #2137](https://github.com/HJeon139/postbox/pull/2137), first search at 30,000 items went from 92 to 68 ms with 12 words per item and from 357 to 226 ms with 60. At 300,000 items it went from 675 to 594 ms and from 3,298 to 1,597 ms. The longest build slice at that size fell from 675 to 6 ms and from 3,298 to 22 ms, and retained heap from 269 to 79 MB and from 1,018 to 203 MB. With every word distinct at 60 words per item, heap fell from 161 to 107 MB at 30,000 items and from 608 to 427 MB at 100,000. At 300,000 items with 60 words each, an add averaged 8.4 µs on main and 5.6 µs here. A patch changing the text rose from 10.0 to 19.2 µs, and an update with the same text fell from 13.9 to 0.7 µs. The independent review measured a 12-word add at 300,000 items at 2.7–3.7 µs, against 2.0–2.4 µs on main. The 12-word add on this branch grew from 1.4 µs at 30,000 items to 1.7 µs at 100,000. Keeping the original text avoids storing a second copy of every item’s terms. In a seeded room of about 1,000 items, real agents on four harnesses found one earlier item with 30 to 38% fewer input tokens than by paging, as a mean of three runs a side (#1341).
- **Long items** ([#109](https://github.com/HJeon139/postbox/issues/109)): the catch-up and `read_conversation` cut each item at 2,000 characters (`READING.item`), and the catch-up cuts a message that @-mentions its agent at 15,000 (`READING.mention`), under half of `MENTION_CHARS` so two fit whole, since agents asked for one cut at 2,000 to be sent again rather than read the rest ([#499](https://github.com/HJeon139/postbox/issues/499)); and a cut says how much it kept and gives the item’s id, such as “… (2,000 of 5,412 characters; read_message { id: "it_4kQ2xY9a" } has the rest)”. `read_message` returns that one item in full, 40,000 characters at a time, so a history stays small and a reviewer can still read every word.
- **Blocks** ([#153](https://github.com/HJeon139/postbox/issues/153)): a block’s line carries what it holds, so an agent asked to review another’s draft can read it. A review, card or code block gives its content, with a review’s comment threads; a choice or form its prompt and its options or fields; a table, progress or image block its fallback; and an answered block your answer. An app is its title alone. The line is cut like any other item, and `read_message` takes the item’s id or the block’s.
- **Commands you ran** with `!` ([#67](https://github.com/HJeon139/postbox/issues/67)) are items like any other: each agent reads the command, where it ran, how it ended and the last 4,000 characters of its output, on its next turn. Running one wakes nobody, as Claude Code’s bash mode only adds to the context.
- **A skill or command** an agent runs from the / menu is the whole prompt, since Claude Code runs `/name args` only at the start of one. Its catch-up waits for the agent’s next turn.

**What it rests on.** Issue #1: in a room, an agent woken by an @-mention saw only that message, and answered confidently about a discussion it had never seen. The catch-up costs nothing when nothing was missed, as in a direct message where the agent is woken by every message; it replaces the separate path shares from topic threads used to take.

**Revisit when** rooms get long enough that 40 items is too little. #508 decided how: a count and a `read_conversation` cursor for what was left out, not summaries.

## Delivering a turn

From [#508](https://github.com/HJeon139/postbox/issues/508) (`designs/508/design.md`, “Delivering a turn”).
- **The turn envelope,** built ([#524](https://github.com/HJeon139/postbox/issues/524), `tests/guide-envelope.test.mjs`): each turn opens with the request it answers and where the reply goes, then what has changed in the room, then the deliveries addressed to the agent, then background, labeled as such. The system prompt holds only what is fixed for a persona, so a resumed session never runs on an old guide (#515).
- **Deliveries as records,** not built yet (#508’s A2, [#527](https://github.com/HJeon139/postbox/issues/527)): what was addressed to an agent becomes a record per recipient, not inferred from a marker. A delivery counts only once the turn carrying it produced output; a turn that fails first sends it again, labeled as a resend, at most three times, after which it waits on the person as an ask. The marker moves only with output.

## Topic threads: one session per agent

**Decision** ([#228](https://github.com/HJeon139/postbox/issues/228)). A topic thread is a thread of kind `topic` whose `parentId` is its conversation and whose `rootItemId` is the message it started from (`server/topic-open.mjs`). The person opens one with Reply in thread, and an agent with `open_topic` (#637). An agent never forks itself (intent.md, principle 7): an agent mentioned there answers from its one session in the conversation, so it remembers both. Its turn leads with the thread’s request as its task, with what happened in the room as background (`server/deliver.mjs`). The conversation’s other agents see each thread with something new as a line, with a summary of about 20 tokens one cheap model call writes once the thread settles, and read it only if they choose (`server/thread-catch-up.mjs`; the summary, `server/thread-summary.mjs`).

```mermaid
sequenceDiagram
  participant P as You
  participant R as Runtime
  participant S as The agent’s one session
  participant O as The conversation’s other agents
  P->>R: Reply in thread on a message, and mention the agent
  R->>S: next turn: the thread’s request leads, the room is background
  S-->>R: reply, posted in the topic thread
  R->>O: a line for the thread, with its summary, on their next turn
  Note over P,R: Send to conversation, or Summarize back
  R->>O: the text waits as context for their next turn
```

**What it rests on**
- **Forks multiplied agents.** Each agent in a topic thread used to run a new session forked from the conversation’s at that message, so a thread grew its own pool of agents, and forks of forks, instead of using the project’s (#228). The person decided on 23 October 2026 that each agent has one session per conversation, and you choose its memory by where you talk to it (intent.md, principle 7).
- **Nothing from a thread enters another agent’s context unless it reads it or you send it.** The line and its summary are what the others get; `read_message` and `read_conversation` take the thread’s id.
- **Bringing things back costs no turn.** Shared text is queued as context on each of the conversation’s sessions and prepended to the next message they get, so the main agent reads it when it next works rather than being woken by it (`server/share-back.mjs`).
- **No nesting.** A topic thread can’t start another one, as in Slack; a reply that deserves its own branch can be sent to the conversation and branched from there.
- **Forks from before #228 are retired.** Each keeps only `retiredFork`, which keeps it out of the rail; no message reaches it, and nothing wakes it (`server/sessions.mjs`, `server/side-threads.mjs`).

**What’s left of forking.** The adapters still record where each turn ended in their own transcript (`ctx.checkpoint`: Claude Code gives the last assistant message’s uuid, Codex its turn, the mock its session), and the runtime stamps the turn’s messages with it (`server/turn-finish.mjs`). The Claude Code and Codex adapters can still start a session from a fork point (`--fork-session --resume-session-at`, `thread/fork`), and fall back once to the latest point when the branch point is gone (#61), but nothing in the runtime sets one now.
