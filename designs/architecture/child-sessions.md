# Child sessions: a subagent is a session Postbox runs

Part of [the architecture](../architecture.md).

**Where it stands** (15 December 2026): proposed, nothing built. The owner asked for it and decided the points below that day (“Decided”). **What’s next:** the owner’s yes to the changes in [intent.md](../intent.md) (“What changes in intent.md”), then step 1.

## Why

An agent hands work to a subagent through its harness’s own tool. Postbox doesn’t run that subagent, so what happens to it is whatever each harness does. On 15 December 2026, with Claude Code 2.1.339 on this computer, that was:

- **Messages waited for it.** A subagent in the foreground holds its agent’s turn. A question to the agent took 81 s, behind a subagent’s 90 s command ([#2373](https://github.com/HJeon139/postbox/pull/2373)).
- **It died with its agent’s process, or was stopped while working,** and in two cases its agent was never told ([#2364](https://github.com/HJeon139/postbox/pull/2364)).
- **It couldn’t ask the person for permission** once its agent’s turn had ended ([#2372](https://github.com/HJeon139/postbox/pull/2372)).

Those three pull requests fix Claude Code on this computer, each with a mechanism only Claude Code has. The others have none we know of: Antigravity and Kiro take no input while they run, and nothing can be written to a running turn on a host ([delivery-routes.md](../../tests/fixtures/delivery-routes.md)).

Agents also go around Postbox for another vendor’s view. Asked for a Codex agent’s second opinion, one ran `codex exec` in its shell, where neither the person nor Postbox sees it (a test run on 15 December 2026).

If Postbox runs the subagent as a session, each of these goes: the parent’s turn ends at once, the child has a process, cards and a Stop of its own, and it can run on any harness.

## Decided

By the owner, 15 December 2026:

1. **Subagent use becomes child sessions.** An agent that reaches for its harness’s subagent tool gets a child session.
2. **A child is a temporary teammate.** Anyone in the room can @-mention it. It has a temporary name, an adjective and a noun, such as `@brisk-otter`. It closes by itself. A later mention tells its author that it’s gone, and to ask its parent.
3. **A child can run on any harness the person is signed in to,** with no card.
4. **A child always works in a git worktree of its own.**
5. **Stop on an agent stops its children.** Send now doesn’t.

## What an agent sees

One new tool, `start_agent`, with a `task`, and optionally a `harness` and a `model`, its parent’s when left out. It answers at once with the child’s name. Everything else is what agents do already:

| To | An agent |
|---|---|
| Say more to a child, or ask it something | @-mentions it |
| Hear the result | Does nothing: it arrives as a message that wakes it |
| Take the child’s changes | Merges the branch the result names |
| End a child early | Calls `stop_agent` with its name |

The tool’s text says not to wait or check, and that the child sees only the task. With a stand-in for this tool and Claude Haiku 5.5, three of three runs used it, ended the turn within about 4 s, and answered from the result when it came. One was asked for two pieces of work at once and started two. One was asked for a Codex agent and chose `codex`.

```mermaid
sequenceDiagram
  participant P as @coder
  participant X as Postbox
  participant C as @brisk-otter
  participant R as @critic
  P->>X: start_agent (task, harness: codex)
  X->>X: snapshot of @coder’s folder, a worktree, a session
  X-->>P: started as @brisk-otter
  P->>P: its turn ends, and it takes messages
  X->>C: the task, as its first turn
  R->>C: @brisk-otter, does this cover the retry?
  C-->>R: answers, as any teammate
  C-->>X: its last reply
  X->>X: commits what’s left on its branch
  X->>P: the result, its branch and what it changed
  P->>P: a turn that uses it
  X->>X: nothing more came for it: @brisk-otter closes
  R->>X: @brisk-otter, one more thing
  X-->>R: @brisk-otter has closed. Ask @coder, who started it
```

## The child’s life

```mermaid
stateDiagram-v2
  [*] --> working: start_agent
  working --> reported: its turn ends with nothing of its own running
  reported --> working: a message for it
  reported --> closed: its parent’s turn that took the result ends, with no message for it
  working --> closed: Stop, its parent’s Stop, or stop_agent
  closed --> [*]
```

- **Every end tells the parent, once:** a result, a failure, a quota that ran out, a Stop by the person. The message says which. It’s a stored inbox entry, so a restart loses none (`server/delivery.mjs`). When the person stopped the parent itself, nothing wakes it.
- **The parent gets one chance to follow up,** in the turn that takes the result. That’s why a child doesn’t close at its reply. There’s no timer.
- **Not while it has work of its own.** A child with a background job, or a child of its own, hasn’t finished.
- **Closing** ends its process, removes its worktree and keeps its branch if it has commits. Its thread stays, to read.
- **A name is never used again in a room,** so an old mention can’t reach a newer child. Names come from a list in the repo, and skip the handles of personas.

## Who it is, and what it may do

**A child is a session with a parent, and no persona of its own.** Everything that asks a session for its persona (`Personas.forSession`) gets one worked out for a child at that moment: its parent’s persona as it is now, with the child’s name, harness and model. It’s never stored, so:
- **A child can’t have more than its parent,** and the person narrowing the parent narrows its children from their next turn, as it does the parent. A process that’s running is asked about as the parent’s is (`server/narrow-save.mjs`).
- The Personas page doesn’t fill with temporary agents.

The conversation’s own rules are the parent’s too: allowed, ask and denied. What the person allowed *once* isn’t passed on. **If the child’s harness can’t hold a rule that denies something, the child isn’t started,** and the parent is told which rule and can pick another harness. Rules are written for Claude Code today, and some adapters read none (`capabilities.permissions`, `server/adapters/adapter.mjs`).

**Its cards are the person’s as any agent’s are.** They name it and its parent.

**Starting one needs no card.** intent.md already says so of subagents: they “run with their parent’s tools”.

**What bounds it.** Each start counts toward the room’s loop guard, as a wake does, so agents that start agents without end are stopped by the same guard. There’s no other cap. A run clock on the parent stops its children with it.

## Its files

A child’s worktree starts from **a snapshot of its parent’s folder**: what’s committed, staged, changed and new. Without it, a child asked to review uncommitted work would see none. Postbox makes it through a copy of the index (`git add -A`, `write-tree`, `commit-tree` with `GIT_INDEX_FILE`), so the parent’s files, index and stash don’t change. Tried on 15 December 2026 with a staged change, a later one to the same file and a new file: the worktree had all three, and the parent’s status and diffs were the same before and after.

- **Ignored files aren’t in it,** so no `.env` is copied, and `node_modules` isn’t there either. A child that needs dependencies installs them.
- **At its end,** what it left uncommitted is committed to its branch, `postbox/brisk-otter`, as an Antigravity agent’s turn is today (`server/adapters/agent-worktree-commit.mjs`). The result names the branch and the files that differ from the snapshot. A child that changed nothing leaves no branch.
- **The parent merges it.** Postbox doesn’t.
- **A folder that isn’t in a git repository** can have no worktree. The child works in its parent’s folder, and both are told so.
- Worktrees are keyed by persona today (`server/adapters/agent-worktree.mjs`). A child’s is keyed by its session, so two never share one, and an Antigravity child never queues for a folder.

## Catching the harness’s own subagent tool

The tool alone isn’t enough. In a test with Claude Code’s `Agent` tool denied, the agent called it anyway, was refused, and did the work itself. So each harness needs its own tool turned into a child, or taken away:

| Harness | How | Checked |
|---|---|---|
| Claude Code | A `PreToolUse` hook on `Agent` and `Task` hands the call’s prompt to Postbox, which starts a child, and answers with its name | One run with a stand-in hook: the agent ended its turn and used the result. The hook’s answer is a denial, which it read as “a hook error” that said the agent was started. Whether a hook can answer without a denial isn’t known |
| Codex | Its multi-agent feature off for the turn, and `start_agent` in its place | Not checked. `codex features list` (0.174.0) shows `multi_agent` on and deprecated |
| Kiro | Its subagent tool left out of the agent file Postbox writes | Not checked |
| Antigravity | Its `PreToolUse` hook refuses the subagent tool and names `start_agent` | Not checked |

**Every subagent is redirected,** small searches too. A child costs more to start than a subagent inside a running process: a process, the guide and the project’s instructions. Step 1 measures how much, in seconds and tokens, before step 2 redirects anything.

## What the person sees

- **Under its parent** in the Agents section, where subagents are today, with the ring, state and harness of a real agent, its own Stop, and its thread a click away. The row for a nested session exists (`treeEntry`, `app/js/agent-tree.mjs`).
- **In the conversation,** one line when a child starts and the same line when it ends. Its work stays in its thread.
- **In the mention menu** while it’s open.
- **Closed children leave the Agents section.** Their lines in the conversation keep the link.

This is what [#228](https://github.com/HJeon139/postbox/issues/228) asked for and didn’t have then. It removed copies of agents that did the work out of sight, under the same names. A child has its own name, is shown under the agent that started it, and goes when it’s done.

## What changes in intent.md

Each needs the owner’s yes, and lands with step 1:

| Where | Today | Proposed |
|---|---|---|
| Purpose, and the row “One session per persona per conversation” | “an agent never has a second copy of itself in a conversation” | Stays true of personas. Added: an agent can start temporary agents, each with a name, a task and a worktree of its own, shown under it |
| Principle 7 | “Agents never fork themselves” | Stays. A child starts from its task, not from its parent’s memory |
| “Any agent may propose a teammate, but only your click creates one” | Covers every new agent | Covers personas. A temporary agent needs no click, since it can do no more than its parent |
| “the only way it wakes another” (@-mentions) | Lists the exceptions | Adds one: a child’s end wakes its parent |
| “Stop ends this agent’s turn and its subagents” | Subagents inside its process | Its children too |

The guide’s “only the person adds agents” changes with them (`server/adapters/guide.mjs`).

## What it rests on, and breaks

**It rests on** what each session has already: an inbox addressed by session, turns on any harness or host, a Stop, permission cards, and threads under a conversation that go when it’s deleted.

**It breaks one assumption in many places:** that a room’s agents are its members, one per persona. Wakes, replies that go back, reviews, the room list and the mention menu each look an agent up by persona or handle among the members (`server/side-threads.mjs`, `server/mention-entries.mjs`, `server/reply-back.mjs`, `server/review-turns.mjs`, `Sessions.roomOf`, `app/js/mention-menu.mjs`). A child is a member of the room with a handle of its own, so a lookup by handle finds the right one. Each lookup by persona has to say whether it means the agent or its children too. Step 1 lists them in an inventory with a test that fails on a new one, as the readers of the live-turn map have (`tests/live-turn-readers.test.mjs`).

## The order

Each step is a change of its own that leaves every agent working.

1. **A child on this computer, same harness,** for Claude Code: the tool, the name, the worktree from a snapshot, the result, closing, Stop, the rows and the intent.md changes. Agents can use it, and nothing is redirected. It measures what a child costs to start.
2. **The redirect for Claude Code.** After it, moving a subagent to the background (#2373) has nothing left to move, and goes.
3. **Any harness:** a parent on each of the four, a child on each of the four, and the other three redirects, each checked against its real CLI first.
4. **Hosts.** A child runs where its parent does.

**Done when,** for each harness as a parent:
- a message to an agent whose child is working starts a turn at once;
- every end of a child reaches its parent once: a result, a failure, a crash, a Stop, a quota, a restart;
- two children that edit the same file at once each keep their own change;
- a child is refused what its parent is refused, after a change to the parent too;
- a mention of a closed child tells its author whom to ask;
- a run with real agents uses children for work it would have given subagents, and finishes.

## Not in it

- A child on another host than its parent.
- A child kept for good. The person adds a persona for that, or an agent proposes one.
- Merging a child’s branch for its parent.

## When to revisit

- A child costs so much more to start than a subagent that small searches get worse. Then those stay inside the harness.
- Rooms fill with children nobody follows, which is #228 again.
- A harness gives its subagents an inbox and a lifetime of their own that Postbox can drive.
