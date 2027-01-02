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

**The files the room keeps are named** in each turn’s facts, when it keeps any (`turnFiles`, `server/turn-files.mjs`; [#2987](https://github.com/HJeon139/postbox/issues/2987)): how many, the newest five with their ids, and the tools that read them. Before it, the one word of a room’s files was the guide’s general line on assets, and nothing said this room held any. A study found Codex agents in rooms that kept files never looked at them ([#2987](https://github.com/HJeon139/postbox/issues/2987), “Evidence”). That the missing line is the cause is a reading of the prompt, not yet tested: the study’s rooms, before and after, are what will show it.

> This conversation keeps 3 files, its assets: `brief.md` (as_…), `notes.md` (as_…), `plan.md` (as_…). read_asset reads one, search_assets finds words in them, and list_assets lists them all.

- **It costs little, and stays flat.** 210 characters for those three (62 tokens by tiktoken’s `o200k_base`), and 427 (134 tokens) for a room of 1,000 files with ordinary names. It doesn’t grow with the count, since it names five, each cut to 60 characters before its quoting; names made only of backticks, whose quoting doubles them, top it out at about 1,160 characters, and rare scripts cost more tokens for their length (674 for five rare CJK names). A room with no files, or only deleted ones, gets nothing.
- **A name is data.** Each is on one line, in a code span longer than any run of backticks in it, so a name can’t close its quote, start a line that reads as Postbox’s own, or read as another speaker’s.
- **Where:** the conversation’s files, in a topic or side thread too, as the asset tools read them (`roomOf`). On every harness, here and on a host, since the line is part of `turnFacts`.
- It’s a fact and no advice, like the rest of the facts: no card, notice or setting.

Three sentences nearby are required reviewers’ ([`review-state.md`](../review-state.md)): the guide’s rows on drafts and on outside writes, and the room’s line on @-mentions. They agree with these. An agent here signs off, so a review requires agents; what’s the person’s to decide, and any write outside they didn’t ask for, requires “you” (#2625).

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
