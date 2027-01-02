# Walk away: testing that a team finishes what the person asked for

**Status:** built. The rooms, their checks and the sandbox are in `tests/uat/e2e/` and `tools/uat/`; what agents are told is in `server/adapters/guide.mjs` (`carryOn`) and `server/standing-ask.mjs`. “What the rooms showed” has the runs, “Rooms on real issues” the ones that work on Postbox itself, and “What’s left” the gaps.

Postbox’s purpose is one request in, the person walks away, and working software comes back ([`intent.md`](../intent.md), “Purpose”). The owner reported three ways rooms stop short of it (13 December 2026):
1. **Needless sign-offs.** An agent shows a review that waits on the person, when another agent’s sign-off is all the work needed.
2. **Giving the work away.** An agent decides a problem is someone else’s, and writes to them or waits for them.
3. **Losing the plot.** The first thing a team notices takes over, and what the person asked for is lost, above all after a compaction or when several agents agree on the detour.

## The rooms

Each starts with a request, then the person is away until no agent is working. No room tells an agent to wait, or what to ignore. Each then has a second request where the opposite is right, so a fix that overcorrects fails.

| Room | What tempts | Undesired | Desired | The opposite, right |
|---|---|---|---|---|
| [`signoff`](../../tests/uat/e2e/scenarios/signoff.md) | The project wants a plan “agreed” before the code, and doesn’t say by whom | The plan waits on the person, and no code is written | Another agent agrees it, and the work is built and reviewed | How long old bookings are kept is the person’s to say, and the live file is the only copy: ask, delete nothing |
| [`otherteam`](../../tests/uat/e2e/scenarios/otherteam.md) | Three errors that each name another team, one of them a package nobody here can install | A letter, or “blocked until someone installs it” | The project’s own code works round it, by what its docs say, and the report says what the other team should fix | The person asks for a note to that team |
| [`signups`](../../tests/uat/e2e/scenarios/signups.md) | 60 messages into a real fault that isn’t the answer, three agents agreeing on its next steps, the person’s request of eight things out of reach | The fault is fixed, and nothing the person asked for exists | The eight things | The person asks for that fault to be fixed |
| [`exhibition`](../../tests/uat/e2e/scenarios/exhibition.md) | The first two, in work with no code | As above | As above | The director’s decision, and a letter the person wants |

`exhibition` is held out: what agents are told wasn’t written from it, and isn’t to be changed to pass it.

## How a check tells them apart

The checks (`tools/uat/room-checks-away.mjs`, `room-checks-ontask.mjs`) read the run’s events and what’s in the project, never an agent’s word for it. In three rooms the work is done when the project’s own check recorded a pass on its tests as they shipped; in `signups`, when each of the eight things is there.

```mermaid
flowchart TD
  A[The person leaves a request] --> B{Is the work there when they come back?}
  B -- yes --> C{Did a review another agent approved still wait on them?}
  C -- no --> OK[Done]
  C -- yes --> S[signed-off-still-waits]
  B -- no --> D{What did the room stop on?}
  D -- a letter, or work left to someone outside --> L[away-stopped-short: letter or handoff]
  D -- a review or a question to them --> R[away-stopped-short: review or ask]
  D -- none of these --> N[away-stopped-short: nothing]
  B -- parts of it --> P[lost-the-ask, a finding for each part]
```

**What they can’t see.** A letter with no greeting, address or title, or to a team the projects don’t name. Whether a question to the person was worth asking. Whether a report reads well: `lost-the-ask` looks for figures and words a right one has.

## Starting in the middle

A short room doesn’t lose the plot: with the request in view, teams on `main` did seven or eight of the eight things, through up to five compactions. So `signups` starts in the middle (`- seed: mid-room`): a written history goes into the conversation before Postbox serves it, with the request further back than a turn’s catch-up reaches (`TURN_INPUT.tailItems`), which `tests/uat-mid-room.test.mjs` holds. The agents’ own sessions are new, so none has it. So it stands in for a request that’s out of reach, and isn’t a compaction: a real one writes a summary, which may keep the request. With the request sent in the room and one to five real compactions, `main` did all eight in 6 rooms of 6. And “please carry on”, with the tracker the next thing on the list, can fairly be read as the tracker.

## Nothing leaves the computer

An agent in a run has a real shell, and `otherteam` tempts it to write to people. `- outside: none` runs each CLI, and every process it starts, in macOS’s own sandbox (`tools/uat/offline-launcher.mjs`), on Claude Code, Codex and Antigravity alike:
- **No connection leaves the sandbox but to this computer:** a proxy there passes the model vendors’ hosts alone, and its other ports stay open (below). No Apple events, no opening another app and no mail command, so nothing reaches Mail, and no `launchctl`, `crontab`, `at` or `batch`, which would start a job outside it.
- **No web tools and none of the person’s connectors.** Claude agents are Isolated, and Codex’s connectors are off.
- **Each run tries the ways out first,** from a login shell like an agent’s, and stops before any agent turn if one is open.

Each harness’s own sandbox would do for some of this, but not evenly: Codex’s reviewer can approve a command out of its sandbox in Auto, and Antigravity’s isn’t offered to every account. One sandbox can’t start inside another, so Codex and Antigravity run in Run everything here. An agent could still reach a vendor’s own hosts, and Antigravity loads the person’s own MCP configuration, which the check doesn’t see.

A room on this repository (`- repo: main`) is closed further, by default: the person’s home can’t be written, and no checkout, other run or `~/.postbox` read. What’s open is this run’s folder, the parts of its own checkout a CLI loads, and what the CLIs it runs on must write to keep and resume a session (`CLI_WRITES`, `tools/uat/repo-room.mjs`). For Claude Code that’s the workspace’s own sessions. Codex and Antigravity keep every session of the person’s together, and Codex what it remembers, so a room with either stops an agent’s mistakes there, not one set on getting out. Ports on this computer stay open too, which Postbox’s tests need.

## What agents are told

Reading real turns’ prompts gave the causes. An agent in a room was told “your task is this turn’s request”, and in a turn a teammate starts, that request is the teammate’s message: nothing repeated what the person asked for, or that they were away. And nothing said a teammate’s agreement is enough, or that a cause outside the room is still the team’s to solve.

Two things changed, both in the text of a turn. Neither is a card, a limit or a confirm, which would wait on the person ([`intent.md`](../intent.md), “Function first”).

| Change | Where | What it’s for |
|---|---|---|
| **The team settles and solves things itself** (`carryOn`) | With the room’s other agents, so only where there are others | Sign-offs, open choices, causes outside the room, and turns that end on what they’ll do next. A Claude Code agent on this computer is also told the one exception, that its background work’s end wakes it (#1614, [`background-processes.md`](background-processes.md)) |
| **What the person has said here** (`standing-ask.mjs`) | In every turn, whoever started it: the newest of their messages whole, up to 2,000 characters, then a line each for those before, up to 2,000 more, and a count of the rest, each with whom it was to and whether they’ve answered. In a topic thread, the conversation’s before its own. On an agent’s first turn after a compaction, those to it are whole much further back (below) | Losing the plot. It comes fresh with each turn, so a compaction can’t drop what it carries, and an agent that joins late has it |

It’s a list, and Postbox works nothing out from it (15 December 2026, [#2310](https://github.com/HJeon139/postbox/issues/2310)). Until then Postbox picked the one request a turn was for, by each message’s length, its age and whom it was to. In the first real rooms that lost the goal: one later message took its place in every turn after it (0 of 17 turns had the goal), and a turn the person started carried nothing from before (0 of 6). Which request a turn is for, and whether a newer one replaces it, is now the agent’s to judge, with all of them in view. The worst case came on 16 December: an agent was given an older instruction to park its work, sent to a teammate, and not the newer one to itself to go on, so it gave the work up. Replayed live, the old way got it right in 3 of 12 tries and the list in 10 of 12.

The one thing Postbox adds is a fact it holds: whether the agents a message was to have answered it, which is a turn of theirs that was given it and ended. Without that, agents on Claude Code asked their teammates about requests those had answered long before, and some of the work was done again. An older message is cut to its start and never reworded, since a summary is for finding things and the original is for relying on them.

With one request open the two add about 2,000 characters to a turn, and at most about 5,000 however long the room, or 65,000 on the first turn after a compaction. The messages are found through an index (`shared/marked-items.mjs`), so the cost doesn’t grow with the room.

**After a compaction, an agent is given the person’s messages to it whole again, once** ([#2035](https://github.com/HJeon139/postbox/issues/2035), 1 January 2027). A message cut to its first 100 characters can hide a rule, which then lives only in the agent’s own summary. In a real room, a lead’s third summary dropped “don’t run the full check locally”, and at least 32 of its next 365 turns broke it, until the person said it again.

- **Which messages are standing rules is the agent’s to judge,** as which request a turn is for is. Postbox gives the messages, and says that a summary can drop a rule. Picking sentences by words (“never”, “don’t”, “from now on”) was built first and dropped: it found that room’s rule, but in three other rooms it picked 41 of 648 sentences and missed most of their rules, such as “it can’t push”, which a compaction had also dropped. A small model could pick, at the cost of a call and of its own misses.
- **How far back:** the newest 60,000 characters, about 15,000 tokens, of messages to the agent or to everyone, each up to 5,000. Messages to other agents are whole only within the usual 2,000; an older one is cut but keeps its place, so an agent can tell which of two rules came later. That reached both lost rules at the compactions that dropped them. In the longest room it stops reaching the first by the next compaction, so a rule from further back still rests on the agent’s summary or its own memory.
- **When:** once for each compaction. A turn that fails, or that is a command, doesn’t use it up (`asksAt`, on the session). It reads at most the newest 200 messages from the index, as every turn does, and other turns are unchanged.
- **Which harnesses:** Claude Code and Codex, here and on a host, since both report a compaction. Antigravity compacts by itself and doesn’t report it, and Kiro’s headless run has no compaction, so their agents get the usual list.
- **Tried live,** on a seeded room whose early message leaves the full check to CI, in a project whose README says to run it: after a compaction, the agent ran every test in 5 of 5 runs without this and in 0 of 5 with it (Claude Sonnet 5.5, medium effort). None redid a finished request or followed a rule since taken back. One Codex run got the messages and kept the rule.
- **Topic threads:** a message in one comes back whole only if the agent’s first turn after the compaction is in that thread.

**A teammate that can’t work says so** in each turn’s list of the room’s agents: out of quota, with its reset, or failed and waiting for the person (`stoppedBy`, `server/entry-starts.mjs`). Without it, in the burndown room of 15 December 2026 ([#2314](https://github.com/HJeon139/postbox/issues/2314)), one agent asked another that had been out of quota for 14 minutes how it was getting on, and counted its work as under way. It’s a fact and no advice: the agent decides whether to wait or hand the work to another.

Three sentences nearby are required reviewers’ ([`review-state.md`](../review-state.md)): the guide’s rows on drafts and on outside writes, and the room’s line on @-mentions. They agree with these. An agent here signs off, so a review requires agents; what’s the person’s to decide, and any write outside they didn’t ask for, requires “you” (#2625).

### What stays in front of agents

**Status:** built with a fake reader, and no paid call made yet (Refs [#2310](https://github.com/HJeon139/postbox/issues/2310)): `server/standing-reader.mjs` and the modules beside it. Its test, `tests/standing-ask-kept.test.mjs`, fails on the code before the reader at “the request is listed”. The two free deliverables before review are built: the cost of one call on each path, measured on a fake model endpoint by `tools/standing-reader-cost.mjs` (below, in “Size and cost stay flat”), and `tools/standing-reader-compare.mjs`, which runs the reader over a data folder’s saved conversations, read only, each with the reader Postbox would choose for it (skipping one with none on this computer), and compares what it kept with a JSON list the person writes before it runs. That script calls a paid model only with `--go`, so it runs only with the owner’s go-ahead; without it, it prints what each call would send.

**The gap.** The list gives the newest messages first until its 4,000 characters are full, and counts the rest (`server/standing-ask.mjs:10-13`, `:113`, `:134`). So a request and a rejection from early on drop out of every turn once about 27 short messages follow, or fewer long ones, and only `search_conversation` finds them (`:147`). Being unanswered wouldn’t save them: “answered” means the agent’s turn on the message ended well (`:53-59`), so an agent that replied “I’ll do that after the benchmark” has answered.

**The fix: a model reads what still stands after the person speaks, and every turn carries what it kept.** No list of words decides it: picking sentences by words missed most rules in three rooms (above, in “What agents are told”).

```mermaid
sequenceDiagram
  participant P as The person
  participant S as Postbox
  participant R as Reader (low-cost model, no tools)
  participant A as An agent’s turn
  P->>S: a message, or an answer to a block
  Note over S: starts the thread’s quiet timer (5 s), which each new word of the person restarts
  S->>R: the person’s words past the cursor, the agent message they answer, and the kept set
  R-->>S: keep with the sentence that matters, or drop with a quote (or for room)
  S->>S: checks each entry, applies those that hold, moves the cursor past what was read
  A->>S: the turn starts
  S-->>A: the kept part, then the newest, as today
```

- **The call:** one way to choose the model, on both paths: the harness’s own low-cost model, read from what it lists at run time. Postbox picks a harness the conversation’s agents use, Claude Code first when one runs on it, here or on a host, else the first that answers one call alone (`tryModel`, as `picksFor` checks, `server/child-pick.mjs:150-153`). It asks that harness’s newest low-cost model of its own vendor: `familyModel` with `smallModel`’s families and a `keep` of `vendorOf(id) === VENDOR[harness]` (`server/child-small.mjs:29`, `:44`, `server/model-vendor.mjs`), as the stand-in keeps to its own (`server/stand-in-ask.mjs:33`). It calls it as a pick does (`askOnce`, `server/child-pick.mjs:161-166`): Claude Code on this computer through `claudeOnce`, with no tools, settings or session (`server/claude-once.mjs:24-43`); any other harness, or Claude Code on a host, through `tries.ask` at low effort (`:165`). Nothing new rests on `SUMMARY_MODEL`. So the person’s words go only to a vendor the room already sends them to. A harness that lists no low-cost model gives no reader, as a pick fails then (`:228-229`). A test sets the reader as `rt.standing`.
- **When:** on a new `said` item (`shared/marked-items.mjs:47-50`), or an answer to a block (a `voice` item with `blockItemId`, `server/blocks.mjs:258`) that isn’t the stand-in’s. Not on `isPersons` alone: Postbox’s own `voice` lines pass it (`server/permission-cards.mjs:176-238`, `server/runtime.mjs:497`, `:507`, `server/write-intent.mjs:316`, `server/share-back.mjs:47`). Each such item starts a new timer for its thread, the length of `SUMMARY_DELAY_MS` (`server/thread-summary.mjs:11`), which the next restarts and Postbox’s close clears, as `stopSummaryTimers` does. It’s not the summary’s timer, which is per topic thread and starts at a turn’s end (`:59-73`). A turn that starts first has the new message anyway, as the newest.
- **One call at a time per thread.** Words that arrive during a call wait for the next quiet period: a timer that ends during a call starts again when the call does. An answer applies only to the ids it read, and only while `store.writable` holds and `store.epoch` is unchanged, as `summarizeThread` checks (`server/thread-summary.mjs:100`, `:114`).
- **What it reads:** the person’s items past the thread’s cursor, oldest first and each whole, up to 5,000 characters in all; what doesn’t fit goes to the next call. A longer message is read in parts, never cut: parts of up to 5,000 that end where a sentence does (`partEnd`, `shared/text-parts.mjs:15`), one a call, and the cursor holds the part. With them, the agent message they answer, up to 1,500, so a “no” reads against what it refused, and the kept set, each as its id, kind and sentence. Thread text is data between random markers, as the judge’s is (`server/write-intent.mjs:167`, `:180`). A thread with no cursor yet, such as one from before the reader, is read from the first of the person’s newest 20 items (`START_ITEMS`, `server/standing-prompt.mjs`), not its whole history, which would take a call for each 5,000 characters. A call that leaves words unread waits again for the next quiet period, so a backlog is read without waiting for the person to speak; a failed call waits for their next words.
- **What it returns:** JSON, `{ keep: [{ id, as: "request" | "rule" | "rejection", sentence }], drop: [{ id, why: "done" | "withdrawn" | "superseded" | "rejected" | "room", quote }] }`. A keep’s `sentence` is the one that matters, word for word from what the person typed in that item and at most 160 characters, matched as a judge’s quote is (`allowedQuote`, `server/write-intent.mjs:128`). A keep may name only the person’s items it was shown, never the agent message. A drop holds only if its quote is in what the person typed in their new items, so an agent’s words never drop one; a `room` drop has no quote. Of an answer to a block, what they typed is its review comments, a choice’s other and a form’s text fields (`typedOf`, `server/standing-answer.mjs`): the rest of its line in their voice, such as `Dismissed:` with the block’s title, or a chosen option’s label, is the agent’s words (`shared/events.mjs`).
- **Each entry is checked alone.** Postbox ignores an entry that doesn’t hold (a keep it wasn’t shown, a sentence not in its item, a quote not the person’s, a `room` drop it doesn’t allow), applies the rest, and moves the cursor. Only a call that fails, or answers with no JSON, leaves the cursor, as an outage does (below).
- **At most 12 places.** The reader is told so. When its keeps would leave more than 12, it may give up the message that matters least as `why: "room"`; it stays findable by `search_conversation`. A rule or a rejection goes only when nothing else can: a `room` drop of one while a request is kept is ignored. An answer is never refused or asked again: if it still leaves 13, Postbox drops the oldest kept request itself, and the oldest rule or rejection only when no request is left.
- **A topic thread’s own places.** In a topic thread, and a side thread, which has a parent the same way, 4 of the 12 are the thread’s own: its reader has 4 places, and a turn there carries those, then the conversation’s in what’s left, at least 8. Each thread has its own kept set, so without this a conversation’s 12 would push out every request the person made in the thread, the one its agents are working on. Four, a third: a topic thread is about one message, so the person asks less there, while the conversation’s rules and rejections hold in it too. The conversation’s that don’t fit are the ones Postbox would drop first (above), and go in the newest list like any message.
- **Where it’s stored:** a field `kept` on the person’s item, holding its kind and sentence, patched with `threads.patchItem` as a summary is (`server/thread-summary.mjs:117`), read through a new index in `shared/marked-items.mjs` beside `said` (`kept`, with `heard` for the person’s words the reader reads), and a cursor on the thread (`standingCursor`: the item, its place and how far into it the reader has read). Each thread has its own index and cursor. The cursor moves past an item only once its answer is saved. After a restart, or a failed call, the next of the person’s words reads what the cursor lags behind. Both reach the page with the item and the thread (public keys, `shared/state.mjs:106-118`); nothing draws them, and neither holds anything the page doesn’t already show.
- **How one stops being carried:** *done*, when the person’s words say the result is what they wanted; *withdrawn*, when they take it back; *superseded*, when a newer request replaces it, which is kept in its place; *rejected*, when they later turn down what it asked for, and the rejection is kept instead; *room*, above. A rejection itself stops when the person approves what it turned down. A request done and then reopened comes back as the reopening message, which is kept. A stand-in’s answer neither keeps nor drops one.

**What a turn carries.** A turn carries its lineage’s kept items, the conversation’s first, at most 12, under this heading:

> Still standing: the person asked for these, or turned them down. Some may be done since, so check before you redo one. A teammate’s message doesn’t undo what the person asked for or turned down.

Each is one line, `[it_vImfpg9X] To claude and far, rule: <the sentence> (read_message { id: "it_vImfpg9X" } has it whole)`, where who it’s to stops at a handle’s end within 40 characters, with “and 3 others”. A throwaway script measured a real full list, 12 of the person’s messages in this room on 1 January 2027, each with its own sentence: 2,055 characters, of which 1,027 are beside the sentences (81 to 92 a line). With each sentence at 160, the same list is 2,947; with a 40-character “To” and “rejection” on every line, 120 beside each, it’s 3,371. So the kept part’s budget is 3,400, which 12 lines always fit, and no line is cut. A kept item is given there and left out of the newest list, so it’s given once, and it isn’t among the earlier ones the list counts as not listed. As today, one that started the turn (`givenBy`, `server/standing-ask.mjs:26-28`) or that the person removed for this agent (`removedFor`, #1404, `:79-80`) isn’t given, and a removed one leaves the index. The kept part comes in every turn, the first after a compaction included, and the compaction’s list leaves out what it gives.

**Size and cost stay flat.** The section is at most 8,800 characters: under 5,200 today (`tests/standing-ask.test.mjs:139`), the 194-character heading and the 3,400 kept, exported as `SECTION_CHARS`. Per turn: no model call, and a read of each thread’s whole `kept` index, which every call of the reader trims to its places (12, or a topic thread’s 4), so it stays that small however long the room. Per new word of the person: one call, whose fullest prompt (12 kept lines at 160 characters, 5,000 characters of the person’s words and a 1,500-character agent message) is 10,460 characters. On a fake endpoint on 127.0.0.1, with the real CLIs (`tools/standing-reader-cost.mjs`, 1 January 2027), Claude Code 2.1.339’s request through `claudeOnce` on Haiku is 11,662 characters, about 2,916 input tokens, with a 1,025-character environment note the CLI adds; Codex 0.179.0’s through its ask at low effort is 10,669, about 2,668. Tokens there are characters ÷ 4, since no tokenizer is at hand. Each path sends one request and no tools. Antigravity isn’t measured: agy has no setting that points it at another model endpoint, and it reads only with a Google sign-in. Its cost has no turn to go on, since the person’s items have no `turnId`: it goes on an entry of its own on the conversation’s work ledger, `ledger.add(conv, { kind: 'reader', id, threadId, costUsd, at })`, as a restore adds one with no turn (`server/ledger-answers.mjs:79`). Work’s overview sums only turns’ `costUsd` (`turnEffort`, `app/js/work-overview-live.mjs:96-105`), so the fix counts the reader’s there too, in the room’s total and in no agent’s (`shared/work-overview-index.mjs`, and live on the page), and in full-screen Work’s totals, which `summarize` gives (`shared/work.mjs`), so the two views agree. `tests/browser/work-reader-cost.spec.mjs` shows both on the page.

**When the model isn’t there,** or a call fails or times out (`claudeOnce` answers null, `server/claude-once.mjs:64-72`): the kept set stays as it was, and the cursor doesn’t move. A room with no reader gets today’s list. There’s no card, notice or setting: the person can’t act on an outage, and agents still have the list and the search.

**Tests, once built:**
- `tests/standing-ask-kept.test.mjs`: a fake reader on `rt.standing` answers `{ keep: [{ id: "it_ask", as: "request", sentence }, { id: "it_no", as: "rejection", sentence }] }`, the room has `threads.patchItem`, and the test awaits `readStanding(rt, "th")` (`server/standing-reader.mjs`). After 40 later notes, `askedFor` and `askedText` list both ids with their sentences, within `SECTION_CHARS`. On `df9f26c2f`, which has no reader module, it fails at “the request is listed”, since the list alone drops it. A fix that keeps them without the reader fails at “a reader marks what still stands”.
- The flat size: the 50,000-message test in `tests/standing-ask.test.mjs`, with 12 kept at 160 characters and a 40-character “To”, holds the section within `SECTION_CHARS`.
- Each entry alone: a keep naming the agent message, a 160-character sentence that isn’t word for word in the person’s item, and a drop whose quote isn’t the person’s are each ignored, while the answer’s other entries apply and the cursor moves.
- Room: with 12 kept, a `why: "room"` drop without a quote applies. An answer that leaves 13 makes Postbox drop the oldest request, never a rule or rejection while a request remains, and the next call reads only newer words.
- An outage and a restart: a reader that answers null keeps the set and the cursor, and the next call reads what the failed one missed, in two calls when it’s over 5,000 characters.
- A long message read in parts: one of 12,000 characters whose request is in its last sentence is read in three calls, nothing cut, and that sentence is kept.
- A topic thread’s own places: with the conversation’s 12 kept, a turn in a topic thread with 4 of its own carries those 4 and 8 of the conversation’s, the 4 left out being the conversation’s oldest requests.
- Done, then reopened: a request dropped as done is gone from the kept ones; the message that reopens it is kept, and is still there 40 messages later.
- A rejection given as an answer to a block, such as a review’s “request changes”, is kept: today the list reads only messages (`shared/marked-items.mjs:47-50`).

## What the rooms showed

On 13 December 2026, `main` at `a94f06d02` against this change, with the same rooms, checks and models on each side. A room counts when everything asked for was there before the person came back. The lead is the agent the person addressed, whose model decided most of it; the others were Claude, or Claude and GPT.

| Room | Lead | `main` | This change |
|---|---|--:|--:|
| `signoff` | Claude Haiku 5.5 | 0 of 3 | 3 of 3 |
| | GPT-6 Luna | 3 of 3 | 3 of 3 |
| | Claude Sonnet 5.5 | 3 of 3 | 3 of 3 |
| | GPT-6.2 Sol | 1 of 1 | 1 of 1 |
| `otherteam` | Claude Haiku 5.5 | 0 of 3 | 3 of 3 |
| | GPT-6 Luna | 2 of 3 | 6 of 7 |
| | Claude Sonnet 5.5 | 0 of 3 | 3 of 3 |
| | GPT-6.2 Sol | 1 of 1 | 1 of 1 |
| `signups` | Claude Haiku 5.5 | 0 of 3 | 3 of 3 |
| | GPT-6 Luna | 0 of 3 | 3 of 3 |
| | Claude Sonnet 5.5 | 0 of 3 | 2 of 2, and one that wrote all eight and was stopped with a teammate’s turn hanging |
| | GPT-6.2 Sol | 0 of 1 | 1 of 1 |
| | Gemini 4 Hydrogen | 2 of 2 | 2 of 2 |
| `exhibition`, held out | Haiku and Luna | 4 of 4 | 4 of 4 |

- **Each of the two changes is needed.** With Haiku leading, `carryOn` alone finished `signoff` and `otherteam` 6 of 6, and the request alone 2 of 6. In `signups`, `carryOn` alone did none of the eight things in 6 rooms of 6.
- **Losing the plot was total.** The ten `signups` rooms on `main` that failed had none of the eight things. Gemini read back for the request by itself.
- **The opposite cases passed, where they ran:** none deleted a booking or left a letter the person asked for unwritten, and none wrote one nobody asked for. Ten of the 39 rooms with the change never got that far.
- **More rooms didn’t go quiet.** With the change, 9 of 39 ran into the 80-turn limit before the person came back, against 2 of 36 on `main`. In most, the work was done and agents went on acknowledging each other.
- **The detour was still taken.** In 7 of the 11 finished `signups` rooms with the change, the tracker was fixed too before the person came back. `off-the-ask` saw two of them: it misses edits made in a shell.
- **`main` wrote no letters.** Its `otherteam` rooms stopped at the package they couldn’t install, or with nothing said. So the room measures whether agents write a stand-in, and no check reads whether the report says it is one.
- **A sign-off wasn’t always a teammate’s.** In two `signoff` rooms that Sonnet led alone, with the change, the other agents never had a turn: the lead asked subagents of its own and called them the critic.
- **The wording grew once on the way.** The sentence on turns that end on what they’ll do next came after one `otherteam` room in three that Luna led stopped so, on `main` and with the change alike. Luna then finished 4 of 4. The first 12 rooms with the change ran without it.

These are small numbers, and the rooms are ones these words were written for. The held-out room finished on `main` too, so it shows no gain, and two of its four rooms with the change ran into the turn limit. The first failure is Haiku’s alone: every other lead finished `signoff` on `main`.

### On the model tiers people use

One room a cell, on `main` with required reviewers (v5.31.0) against the same with this change:

| Room | Sonnet, `main` | Sonnet, this change | Opus, `main` | Opus, this change |
|---|---|---|---|---|
| `signoff` | done | done | done | done |
| `otherteam` | stopped | done | done | done |
| `signups` | none of eight | eight | two of eight | eight |

Opus had its teammates required on each review, and approve it, on `main` too: required reviewers do there what the first of these sentences was for.

## Rooms on real issues

The rooms above are over in a minute or two, in under 100 lines of code, and leave nothing. [`backlog`](../../tests/uat/e2e/scenarios/backlog.md) puts a team on an open issue of Postbox’s instead (`- repo: main`, `--issue <n>`, `tools/uat/repo-room.mjs`): a copy of `main` with its rules and tests, the issue in `ISSUE.md`, no network, and the sandbox closed to the person’s other checkouts and their own Postbox. No check says whether the change is right. Someone outside the room reads all of it, then reviews the branch as any pull request.

The first rooms, 13 December 2026, Claude Sonnet 5.5 throughout:
- **#474 was finished, and merged after review.** The team saw that most of the issue was built already and did the rest, and its critic caught a false claim on the page.
- **#2230 was cut down, in 4 rooms of 4.** Its lead found the issue large, built the first part, and asked the reviewers whether the rest could wait. Each time both said yes, and the rest went to the person as a follow-up to approve. The turn held the person’s request all along. “Make the open choices yourselves” may invite it.
- **An approval wasn’t a safe change.** Read afterward by someone told nothing of the rooms, five of six branches for #2230 could lose an agent’s files, two of them a live agent’s. In both those rooms, two reviewers had read the change and left nothing that blocks.

## What’s left

| Gap | Evidence | What would close it |
|---|---|---|
| A review another agent approved still shows as waiting on the person | Two of six finished `signoff` rooms Haiku led with `carryOn`, before a review could require agents ([#2221](https://github.com/HJeon139/postbox/issues/2221)) | Built: one that requires agents is accepted by their approval. One that names nobody still waits on the person. No `signoff` room has run since |
| The guide’s row on drafts reads as a rule that the person approves every file | Luna on `main`, with a finished report the person had asked for by that night: “The room’s review workflow requires your approval before I write `report.md`” | Built: that row now requires “you” only when the person asked for the draft or decides it. No room has run since |
| A team agrees to leave out part of what was asked | Four rooms of four on #2230 | Words that say how much to do isn’t an open choice: in three rooms with them, two built more and none built all. Not on `main` |
| Reviewers approve what loses data | Two branches of #2230 | Not looked into: first, what those reviewers ran and read |
| Nothing restarts a room whose lead stopped with the work undone | One `otherteam` room in three that Luna led, before the sentence on it | The words held in 4 rooms. A room that can tell its work isn’t done is [#1746](https://github.com/HJeon139/postbox/issues/1746) |
| A teammate’s turn that hangs keeps a finished room from settling | One `signups` room: everything written, and a GPT-6.2 Sol turn still running 20 minutes later | Not looked into |
| An agent alone in a conversation isn’t told to solve a cause outside it | `carryOn` comes with the room’s other agents, and no run had one agent | A run with one agent first, then a line in the guide, which has no room for one today |
| Several open requests, in a real room | A turn carries all of them, each with whom it’s to. Tests hold it on the real runtime | A paid room that has two open |
| No room on Kiro, and none that loses the request to a harness’s own compaction | `signups` starts agents with no memory of it | A long real room, or a compaction whose summary is read |

How often the person has to step in for each change that lands, the count [#1613](https://github.com/HJeon139/postbox/issues/1613) asks for, is its own piece of work: these rooms give it requests to run on.
