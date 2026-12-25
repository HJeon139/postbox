# Child sessions: a subagent is a session Postbox runs

Part of [the architecture](../architecture.md).

**Where it stands** (16 December 2026): steps 1, 3 and 4 are built: an agent on any of the four harnesses can start one, on its own harness or another, on this computer or on a host. The owner asked for it, decided the points below and approved the changes to [intent.md](../intent.md) that day. The compact rows are built for every agent. A child can take a message that waits for its parent, and update its parent’s reviews ([#2417](https://github.com/HJeon139/postbox/issues/2417)). **What’s next** (17 December 2026): four features from Managed Agents’ orchestration, in “From Managed Agents’ orchestration”: fan-out with one result is built, then the advisor, the cap on children at once, and copies of room agents. **Then** (23 December 2026): a child on another computer than its parent’s, in “On another computer” ([#2592](https://github.com/HJeon139/postbox/issues/2592)).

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

1. **Child sessions are preferred over subagents,** by steering and not by force (16 December 2026: “I would prefer child sessions over subagents purely because it simplifies work to one work per session and unblocks agents to avoid messages from piling up”). Work over about a minute goes to a child, and short reads and edits stay with the agent. An agent that uses a subagent of its own is told to use a child next time ([#2413](https://github.com/HJeon139/postbox/issues/2413)). On 15 December every subagent was to become a child; subagents now stay available.
2. **A child is a temporary teammate.** Anyone in the room can @-mention it. It has a temporary name, an adjective and a noun, such as `@brisk-otter`. A later mention tells its author that it’s gone, and to ask its parent.
3. **A child can run on any harness the person is signed in to,** with no card.
4. **A child always works in a git worktree of its own.** Since 16 December 2026, one that only runs something and reports can work in its parent’s folder (“A long command”).
5. **Stop on an agent stops its children,** also once its own turn is over, as it usually is by then (`@planner /stop`). Nothing wakes the agent, and its next turn says which children were stopped with it, or it goes on waiting for them. Send now doesn’t.
6. **A child is for one task.** It closes, and leaves the room, as soon as that task is done. Agents are steered to use children that way. Since 23 December 2026 one started with `stay` stays after its result, for follow-ups (“A child that stays”).
7. **Three levels at most:** an agent’s child, that child’s, and that one’s.
8. **Children show nested under their parent,** as sessions do in the Claude desktop app, in rows of one or two lines with the harness’s mark, in one color, inside the ring.

## What an agent sees

One new tool, `start_agent`, with a `task`, and optionally a `harness` and a `model`, picked from the task when left out where Postbox can pick (“Who picks a helper’s model”), and its parent’s otherwise, and `here`, to work in its parent’s folder. To run or find something it names the model `small`, which is the newest model of a low-cost family (Haiku, Luna or Hydrogen) that its harness lists as the child starts, at low effort, or the harness’s own model when it lists none (`server/child-small.mjs`). No id is written into Postbox: models come and go, and a fixed one would start children on a model that’s gone (the owner, 17 December 2026). Agents don’t know the ids, and one that guessed wrong would start a child that fails. It isn’t for work that needs thinking: in a real room on 16 December 2026, two children on GPT-6 Luna were asked to find a bug’s cause. One gave up at once, and one ran only the command it was given. A third, on GPT-6.1 Terra, measured it. It answers at once with the child’s name. Everything else is what agents do already:

| To | An agent |
|---|---|
| Say more to a child, or ask it something | @-mentions it |
| Hear the result | Does nothing: it arrives as a message that wakes it |
| Take the child’s changes | Applies them with the command the result gives |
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
  X->>X: @brisk-otter closes and leaves the room
  P->>P: a turn that uses it
  R->>X: @brisk-otter, one more thing
  X-->>R: @brisk-otter has closed. Ask @coder, who started it
```

## The child’s life

```mermaid
stateDiagram-v2
  [*] --> working: start_agent
  working --> closed: its task is done, or it failed
  working --> closed: Stop, its parent’s Stop, or stop_agent
  closed --> [*]
```

- **Every end tells the parent, once:** a result, a failure, a quota that ran out, a Stop by the person. The message says which. It’s a stored inbox entry, so a restart loses none (`server/delivery.mjs`). When the person stopped the parent itself, nothing wakes it.
- **Its task is done when its turn has ended, nothing it started still runs** (a background job, a child of its own, though not one that stays after its result and is idle, which leaves with it: “A child that stays”), **and nothing for it is still to come.** The next section says what that is.
- **Closing is at once.** It ends the process and what its commands left running, where Postbox knows of it ([background-processes.md](background-processes.md), “What an Antigravity command leaves running”), removes the worktree, keeps the branch if it has commits, and takes the child out of the Agents section, the room list agents are given and the mention menu. There’s no follow-up: a parent that wants more takes in its changes and starts another child, whose snapshot then has that work.
- **It always leaves, whoever ends it and whatever its process does** ([#2407](https://github.com/HJeon139/postbox/issues/2407)). Every way to end one but its own Stop waited for good when its first turn was still running: for the exit of a process that had gone without a word. Each later end then did nothing. Now a process’s record tells whoever waits as it goes, the close waits 30 seconds at most, and a close that fails can be tried again.
- **Whoever wrote to it too late is told,** whether the mention still waited when it closed or came after. Each agent is told once of each child, and its parent never, since the result said so. In the first real runs neither held: a parent’s “I started @lucky-cove” woke the child after its task, and each “it has left” named it again, for 21 requests where 3 did the work. For the same reason `start_agent` gives the name without an @.
- **What else waited for it reaches its parent** ([#2553](https://github.com/HJeon139/postbox/issues/2553)): a result of a child of its own, an answer or a check it never read, and the notices for its next turn come to its parent in one entry as it leaves, which wakes it unless the person stopped its parent. A parent that’s leaving too is passed over, for the nearest agent above it still here ([rooms-at-scale.md](../rooms-at-scale.md), “Delete”).
- **What it did stays readable,** in its thread, until the conversation is deleted. The person comes back to evidence (intent.md, “Purpose”), and a child’s work is part of it. What its harness kept of its session goes ([disk.md](disk.md), “A temporary agent’s transcript”).
- **A name is never used again in a room,** so an old mention can’t reach a newer child. Names come from a list in the repo, and skip the handles of personas.

### When its task is done

An agent also ends its turn while it waits on someone, as the guide tells it to. A child that closed there would lose the answer (found in review of #2374). So it isn’t done while one of these is still to come, read from what’s stored each time (`server/child-waits.mjs`):

| What’s still to come | What ends the wait | Its parent is told |
|---|---|---|
| A teammate’s answer to a question of its | The answer, which starts its next turn. Or that teammate’s turn ends with none, is stopped, or the teammate leaves | Only if the teammate can’t answer now: out of quota, failed, or its host out of reach |
| The person’s answer, to a block, a card or a review | Their answer, or the card closing. “Needs you” shows it until then | Yes |
| A wake it set | The wake, or its cancellation | Yes |
| Its quota, with a reset time | The reset, when it goes on with its task. With no reset time it has failed, and closes | Yes |

- **A failed child waits for nothing but a try of its own, or a card of its own.** Any other failure closes it, and its parent hears why, whatever still asks for it: a review that requires it, a teammate’s question, a mention. Its next turn would wait for the person, who isn’t the one to act on it while its parent is there. In batch 6 of the burndown room (20 December 2026), an Antigravity reviewer whose turn ended empty was held for its next turn by the review that required it, and its parent heard only because another verdict woke it ([#2548](https://github.com/HJeon139/postbox/issues/2548)). Its close and a failed turn’s alert read one check (`holdsChild`, `server/child-waits.mjs`), and whatever ends a hold with no turn of its own ending checks it again through one hook (`recheckChild`, `server/child-recheck.mjs`):

| What holds a failed child | What ends the hold, and checks it again |
|---|---|
| A try its provider will make (`autoRetry`, `wakeRetry`) | The retry’s wait ending. Once its tries run out, or Postbox can’t try again (`retryNeedsPerson`), it closes, with no turn ending |
| Its quota, with a reset time. With none, it has failed, and closes | The quota back, at the reset or as a peer’s turn on that quota ends well, which clears its mark first, even with nothing it cut off to send again. While what it cut off goes again, it waits for that, whatever was refused on the way; if none of it could go, it closes |
| A card of its own still waiting for the person, such as a draft it asked them to review. A reply that names the person isn’t one: it waits on no answer, even when a quota with no reset time keeps it as the child’s need | Their answer, or the card closing |
| Work it still has going: a temporary agent of its own, what its live CLI still holds open (a subagent, a loop, a process job), or a job its turn left on a host or this computer | That work ending, or the person’s Stop on a job on a host, from the Stop on, whenever the host confirms. Before, a reviewer that failed with a job running on its host stayed once the job ended, and its parent was never told |
| A turn on a host that lost its link | Its turn attached again, or no longer waiting to go on there because that host was removed. Meanwhile the person is alerted as for any agent |

- **Who hears of a failed child.** A failed turn that closes it doesn’t alert the person: one does only when it stays, or its parent is gone. Nor does a retry Postbox couldn’t send (`retryNeedsPerson`), which reads the same check, and a reply its quota cut off that couldn’t go again no longer waits to go again, so it doesn’t hold the child. Before, that retry alerted the person, then the child closed and its parent was told ([#2556](https://github.com/HJeon139/postbox/issues/2556)). Its parent hears why it failed from the failed reply its need names, wherever that is, such as its parent’s thread for a review it took there, or, out of a quota with no reset time, which names no failed reply, from the last reply the quota cut off. A Stop on its parent that comes while it closes holds as one that came before: its parent hears no result, unless the child had finished. Then its parent reads that result at its next turn, as a batch’s, and isn’t woken for it. The Stop covers the children its parent had then (`delivery.stopping`): one started after it, while an earlier one still closes, ends as any other. A parent that’s temporary itself has no next turn once it’s stopped or removed, so what a child found, or why it failed, goes on to the agent above, with what else that parent left unread. That parent’s own turn stops at once, before its children have gone, so it starts no other, and it leaves as that turn’s process goes, before its inbox could start it a turn for what they found. A failed reply the person dismisses while it waits for its retry ends that wait and leaves the child idle, not failed, yet its task wasn’t done: its close reads whether the person dismissed its last turn’s failed reply (`lastTurnDismissed`), in any thread of its conversation, such as a topic thread whose review it took, so its parent hears that it failed, with the error and that the person dismissed it rather than try again. Before, the close read the idle child as done, and its parent was told it had finished the task ([#2555](https://github.com/HJeon139/postbox/issues/2555)). A failed reply nobody dismissed doesn’t count there: a turn its CLI started itself, as for a job’s end, doesn’t hold it as failed. Nor does another failed line of a turn that ended well, such as a push. A failure whose message it still owes after it has worked again, such as its task turn’s before a wake of its own went well, is still its need, though it reads “waiting on you” ([services.md](services.md), “Agent state”), so its close reads that need too: it closes as failed, and its parent hears why. What holds it reads the need the same way (`waitsFor`), as for one still failed: a card of its own that waits for the person, such as a review it asked them for, holds it until they answer, and a teammate’s answer still to come doesn’t. A failure of its own wake that it worked past owes no one, so it closes as finished ([#2646](https://github.com/HJeon139/postbox/issues/2646)).
- **At the start, no child settles until what waited has gone on.** The start ends what held a child, its jobs (`expireStaleJobs`) and its permission cards (`settleInterrupted`), before it reopens what a cut-off turn had taken (`drainAll`). A child checked then had nothing holding it, so it closed as finished, and its task was dropped. So the start holds every child’s settling (`holdChildren`) until `sweepChildren`, which runs after `drainAll` and settles each child once. A child whose task a crash had already sent again lost it the same way at the next clean restart: the start failed the resend, and the child closed as finished. In the burndown room on 24 December 2026, two of four helpers in one batch left mid-task, and their parent heard they had finished. A shutdown doesn’t use up the one resend now, nor fail one a crash already sent again ([#2644](https://github.com/HJeon139/postbox/issues/2644)). A task a second loss does fail, such as a crash during its resend, leaves the child idle, not failed, yet its task wasn’t done: its close reads the failed entry with nothing delivered since (`lostTask`), so its parent hears that it failed, that Postbox couldn’t send its task again, and where its work is. Before, its parent was told it had finished, as with a dismissed reply ([#2555](https://github.com/HJeon139/postbox/issues/2555)).

- **A command of its own can outlast its turn.** Two Codex children, started to run `npm run check`, ended their turns with “still running”, though told to wait, and stopping Codex with the turn stopped the command ([#2412](https://github.com/HJeon139/postbox/issues/2412)). Codex keeps such a command with its thread and reports its end later, to Postbox and not to the model. So a child’s turn on Codex stays open until its command has ended, with no tokens spent, and the exit code and the end of its output are its next message (`server/adapters/codex-late.mjs`, `server/child-command.mjs`). One still running after two hours (`QUIET.backgroundMax`), such as a server, is stopped, and the child is told.
- **No timer ends any other wait.** Each ends by itself or is in view. The child’s row is under its parent the whole time, with its own Stop, which the copies [#228](https://github.com/HJeon139/postbox/issues/228) removed never had.
- **Its parent is told once of each reason, and isn’t woken,** since the only thing it can do is end the child with `stop_agent`. It reads this in its next turn. A parent that’s idle may have none for a while, which is fine: what waits on the person is in “needs you”.
- **A question is an @-mention from a turn that did work, or the first one to that teammate.** What a child says after an answer is most often “thanks, nothing more”. In a run with real agents on three harnesses each thanks counted as a question, so a child whose task was done stayed, and answered thanks for three minutes until the person stopped it. A second question to the same teammate, in a turn that only wrote, is lost: the child’s result has it.
- **An @ before its parent’s name wakes it at once, as any mention does** (the owner, 16 December 2026: “hidden behavior on @mention will be highly confusing. We should be fixing agent behavior, not the mention behavior”). In that run such a mention woke the parent seven seconds before the result did, with the worktree already gone, so the child is told, in its brief and with its task and any later message from its parent: what it says last reaches its parent by itself, so it doesn’t address its parent or @-mention it.
- **A mention of its parent is its result, not a question.** In real runs children ended with “@planner, done”, and a child that waited for an answer to that would stay and chat. So a question for its parent goes in its result, after what it could do without the answer. The child is told so as it starts, and the result tells its parent to start another agent with the answer.

### A later word from its parent

A message to an agent at work waits for its turn’s end, and a child’s first turn is most of its life. So a parent that changes what it asked, after its children started, was heard by each only when that child’s turn ended ([#2654](https://github.com/HJeon139/postbox/issues/2654)). In the burndown room on 24 December 2026 the person changed an order five minutes after the lead had started five children, and the lead told all five six seconds later. Three heard in time: two were given it at their next turn, within six minutes, and one called a Postbox tool 28 seconds on, whose result named the message (`server/newer-waiting.mjs`), and read it 7 seconds after that. The other two ran commands and edited files, called no Postbox tool, were given the message 14 and 26 minutes later, and had by then committed on the old base. The lead, having told all five, reported that all five were waiting.

So a later message from the agent that started it is named to a child in its running turn (`server/parent-word.mjs`):
- **What it’s told:** who wrote, that it may change what it was asked, and the `read_message` call that reads it. Not the message’s words: it reads them with the call.
- **Only its parent’s.** Anyone else’s message waits for its turn’s end, as before, so a busy room doesn’t break into a child’s work. The person’s own message to a child isn’t named either: a note never points at a message the person may still remove (`server/newer-waiting.mjs`), so it would give the child nothing to read.
- **Each message is named once a turn,** in a note of its own, and one named this way isn’t named again on a tool’s result. Postbox writes a line to Claude Code only while a call of the agent’s runs, so two notes given to one turn before a call are written together (`server/adapters/claude-nudge.mjs`). So only a turn’s first note says who the writer is and why to read now, and a later one says only that it wrote again, with the call: three written together are 365 characters with a six-letter handle, where three whole notes were 541. One that came before the adapter offered its way in is named as it’s offered: Codex offers it once its turn has started there.
- **A note the harness refuses isn’t counted as said.** Codex answers whether its turn took it (`server/adapters/codex-steer.mjs`), and one it refused, as its turn ended, or didn’t answer within ten seconds, leaves the message for a tool’s result to name. After a refused first note, the next says it all again. Claude Code gives no such answer: a note still unwritten when the turn ends is dropped.
- **Where the harness takes a message mid-turn:** Claude Code on this computer, and Codex, by the way in the busy word uses (“Steering an agent to a child, not a subagent”). On Antigravity and Kiro, and on Claude Code on a host, a child still hears only on its next Postbox tool result, when it calls one.
- **Nothing is stopped, and nothing waits on the person.** The child’s turn goes on, and what it does with the message is its own to decide.
- **A message still unread when its turn ends doesn’t keep the child.** What others say to it unasked holds no task open (“When its task is done”; `UNASKED`, `server/child-waits.mjs`), its parent’s mention included. So a child that ends its turn with nothing else to wait for closes with the message unread, and its parent gets its result. Only one that stays for another reason, such as a teammate’s answer still to come, is given the message as its next turn. This was so before the note. Where the harness takes one, the note is how the child reads the message before its turn ends.

## Who it is, and what it may do

**A child is a member of the conversation, with a persona record of its own marked `child`** (`server/children.mjs`). So a mention, a turn, Stop, a card and a delete reach it as they reach any agent, and closing it is deleting it. No list of personas shows it, and `@all` leaves it out, since it’s there for its one task.
- **What it may do is a copy of its parent’s grants,** changed whenever the parent’s are (`server/child-grants.mjs`). A copy of a room agent has the narrower of its parent’s and that agent’s (“Temporary copies of room agents”, below). The person narrowing the parent narrows its children, and a running process is asked about as the parent’s is (`server/narrow-save.mjs`).
- **It doesn’t have its parent’s instructions,** as a harness’s subagent doesn’t. The task says what it needs.

The conversation’s own rules and added folders are the parent’s too, read at each turn. Taking one from the parent asks about its children’s running work as about its own, all the way down (`guardConversation`, `server/narrow-save.mjs`). Confirmed, that work stops, and the child goes on with its task, told why. So are the rules saved in the folder’s `.claude/settings.local.json`: git usually ignores that file, so it’s copied into the worktree, or a child would be denied less than its parent. A rule saved there in Postbox later goes to the copies too; one written to the file by hand doesn’t, until the next child. What the person allowed *once* isn’t passed on.

**It has its parent’s permissions, and its harness’s auto mode decides each call** (the owner, 16 December 2026: “spawn any child session with same or similar permissions and avoid edge cases where additional permissions are needed … while not changing hard boundaries like agents.outside”). Postbox adds no judge of its own. A version with one, and with checks of each harness against each limit, was built that day and taken out: it was three times the code for calls that hardly come.
- **`harness` starts it on another one,** with that one’s own default model and effort. One that isn’t where its parent runs is refused, with those that are.
- **`model` must be one its harness has** (`server/child-model.mjs`, [#2404](https://github.com/HJeon139/postbox/issues/2404)). An agent on Claude Code started children there on a GPT and a Qwen model, and told the person they ran on those. So one its harness doesn’t list is refused, with the harness that has it or the models there are. One that has answered there before, the parent’s own, and any while the harness can’t list, still start. The answer to a start always names the harness and the model.
- **A harness under another name (`backend`), or an option of the wrong type, is refused** (`server/child-args.mjs`), since it would have been ignored. Other extras go by: Claude Code often adds a `description`.
- **A harness whose quota is nearly used up is named before it’s used** (`server/child-quota.mjs`; the owner, 16 December 2026: “Yes, tell it once”). Agents can’t see quotas, and five helpers were at work on Codex at 98% of its 5 hours. From 90% of a 5-hour or weekly window, the first call starts nothing and gives the figures of each harness there, and when that one is back. The agent decides: calling again starts it. Calls made together wait together. An old figure, or none, says nothing.
- **Each turn says how to size a helper’s model and choose its harness** (`server/child-headroom.mjs`, [#2634](https://github.com/HJeon139/postbox/issues/2634); the owner, 24 December 2026). In a burndown room on [#2630](https://github.com/HJeon139/postbox/issues/2630), 12 of 12 temporary agents ran on their parent’s harness, model and effort, mostly to read and check, while Gemini had 67 points under the cap the tester set and Claude reached the cap on children at once: “Default: yours” was the only signal. So the turn of an agent that can name another harness than its own lists each one it can name, with the share of each window of its own default limit used, when it resets and how old each reading is, or that the harness has none. A window that has reset since its reading doesn’t make its harness out. Antigravity’s pools for other vendors’ models, and Codex’s limits of one model alone, are left out, since a harness tests its own model. Each turn of an agent that can start one also gives the size rule, after saying that Postbox picks a helper’s model when it names none, where Postbox can pick for that agent: `small` just to read, find, list or check, and a strong model to write, edit docs, move comments, or judge what to keep or whether a claim is true (about 66 tokens). The figures are of quotas on the agent’s own computer; a helper sent elsewhere with `computer` is picked by that computer’s. At first that was in `model`’s description alone. In a rerun of the room on 24 December 2026, Claude started 8 helpers on its strongest model at high effort, two of them for reading and checking, and none on `small`, while the Antigravity agent started 3 on its low-cost model, where before it had started none. Postbox doesn’t know the person’s caps, so it shows none. It names no harness to prefer and no model id: the agent weighs them, and the answer to its start names what it chose. The figures are in the turn’s message, which costs no call: the tool’s answer comes after the choice, and its description is read once. With four harnesses that’s about 110 tokens a turn (450 characters), and none for an agent with one harness to name; it’s in every such turn, not only when a figure changed, since the agent chooses when it starts a helper, an older turn’s figures may be compacted away by then, and the reset times and ages move anyway.
- **Who picks a helper’s model: Postbox, when its parent names none** (`server/child-pick.mjs`, [#2697](https://github.com/HJeon139/postbox/issues/2697); the owner, 25 December 2026: “Build the picker”). The size rule in each turn didn’t move the agents that most needed it. In the #2630 rerun Claude still put all 8 helpers on its strongest model at high effort. Gemini put helpers that moved comments into designs/ on its low-cost model at low effort, and fresh reviews sent all of their work back. So when `start_agent` leaves out `model`, and doesn’t copy an agent, one call on a low-cost model reads the task and each harness’s headroom where the helper will run, and picks its harness, size (`small` or strong) and effort.
  - **It leans strong:** `small` only when the task reads, finds, lists or checks and changes nothing. Writing, editing docs, moving comments, and judging what to keep or whether a claim is true are strong, and so is anything it’s unsure of.
  - **The parent’s word wins:** a named model or a copy asks nothing, and a named harness is the only one offered. A named harness that can’t run there is refused before the pick. Postbox’s own start for a busy agent isn’t picked for, as its task is Postbox’s words.
  - **Who answers it:** a harness whose one call is lean, with no tools, no MCP server, and no instructions but one line. Claude Code on this computer answers as Postbox’s summaries are made (`server/claude-once.mjs`): no settings, skills, MCP servers or memory. Codex answers through its ask, which starts apart from the person’s setup. An agent on either of those, where that holds, is picked for by its own harness. Any other agent is picked for by the first of them where it runs, and its task goes to that harness, another vendor’s, and uses that harness’s quota. Such agents are an Antigravity agent, whose one call runs agy’s own setup; a Kiro agent, whose ask runs in the person’s Kiro home and isn’t known to load nothing; and a Claude Code agent on a host, whose one call there loads the host’s user settings. With none there, no pick is made. The turn then gives the size rule alone, without saying Postbox picks, and the start’s answer says no pick was made. So the task goes to another vendor’s harness for an Antigravity or Kiro agent on this computer, beside Claude Code or Codex (Claude Code first), and for an Antigravity, Kiro or Claude Code agent on a host with Codex there. A Claude Code agent on this computer and a Codex agent never send it elsewhere. The owner ruled that it may (25 December 2026): a pick may be asked on another vendor’s harness than the agent’s own.
  - **A failed pick doesn’t hold the helper.** No answer within 15 s, an answer that can’t be read, or a harness the helper can’t run on, starts the helper as it would with no pick: on its parent’s harness and model, or on another harness it named, with that harness’s own model. So does a pick that a refusal the pick can’t see turns down, such as Antigravity in a host’s copy of a folder. This is unlike the stand-in, which holds on a failed judgment, since a held helper would leave its work waiting. A Stop of the parent’s turn ends the call.
  - **No other harness whose quota is nearly used up is offered, unless its parent named it,** since its start would be held to say so (`server/child-quota.mjs`).
  - **The answer to the start names the pick,** with the picker’s reason quoted as its words, or why no pick was made. A batch’s names each agent’s when they differ.
  - A strong pick on the parent’s harness runs the parent’s model at the picked effort. On another harness it runs that one’s own model, which can cost more than the parent’s, and the picked effort can be above the parent’s. A harness that can’t answer one call alone, as the demo’s, makes no pick.
  - **Its prompt** quotes the task as data, cut to 6,000 characters. A task that closes the quote can steer the pick, but only among what the helper could start with anyway: the harnesses offered, a size and an effort.
  - **Cost:** one call on a low-cost model per helper whose model is left out: the prompt’s about 300 tokens plus the task, on top of the call’s own floor. Claude Code’s one-call floor is about 1,300 to 1,600 input tokens in its recording. Codex’s isn’t measured. A harness that lists no low-cost model makes no pick, rather than call its default, which may be its strongest. On 25 December 2026 the prompt took 1.3 to 4.0 s on Claude Code’s low-cost model and 3.1 s on Codex’s, hence 15 s, about 4 times the slowest. A batch picks for its tasks one after another.
- **A start names the agent’s other children at work,** and how to end one whose work is out of date. In a room on 16 December 2026 an agent started ten in seven minutes for the same two commands, one for each new commit, and ended none of those it had replaced.
- **A failure’s reason goes to the parent** in the harness’s words. It used to hear only “Failed”, so it couldn’t do better the next time.
- **The hard boundaries are the Tools checklist and “can publish outside Postbox”.** They’re copied, and each holds as far as the child’s harness can hold it, as for any agent there:
  - the shell, and the web in Run everything, aren’t turned off for a child on Codex, so a parent without one can’t start a child there. Codex can turn its shell off (`features.shell_tool=false`), as the advisor’s ask does, but a child without one hasn’t been tried;
  - “can publish outside Postbox” isn’t held on Codex, which has no such setting;
  - `agents.outside` is held on Claude Code alone. Elsewhere the guide only asks for it.
- **Nobody is asked for it.** What its harness leaves open, little in auto mode, is refused, and goes back to its parent, which can do it under its own rules. So does a tool its parent doesn’t have, and an agent that isn’t in the room.
- **It reads its parent’s folder,** and what the person let its parent read.
- **“Always allow”** on a record of a refused call of its is saved in its parent’s folder. It was saved in the child’s copy, which goes with it.

**What this gives up.** The owner accepted the first three on 16 December 2026, with that harness’s auto mode deciding there. Each of these is so for any agent on that harness, and a child lets an agent on another one reach it:
- A rule written for Claude Code doesn’t bind a child on another harness. A Claude Code agent denied `git push` could start a Codex child that pushes, if Codex’s reviewer lets it.
- An agent that can’t publish outside Postbox, the default, could start a Codex child that has the person’s own Codex connectors, those that post and send included. Only Codex’s reviewer decides.
- An agent without `agents.outside` could start a child on another harness that messages, schedules or starts agents outside Postbox, with what that harness has for it. The guide asks it not to.
- An Isolated agent’s child on Codex or Antigravity loads the person’s own setup, as those always do.
- A tool unticked while a Codex child works stays on for it until it ends.

**Starting one needs no card.** intent.md already says so of subagents: they “run with their parent’s tools”.

**What bounds it.** Each start counts toward the room’s loop guard, as a wake does, and the count holds while a child is in the room, since its result wakes its parent. So agents that start agents without end are stopped by the same guard, one after another too. Besides that there are three levels: at the third, `start_agent` is refused, and says to do the work itself or hand it back. A run clock on the parent stops its children with it.

## A message handed over

An agent with about 30 messages waiting was asked to give each to a child ([#2417](https://github.com/HJeon139/postbox/issues/2417)). It made the queue no shorter: each message took its agent’s turn first, and the child’s result took another. So `start_agent` takes the id of a message that waits (`server/child-handed.mjs`), which the list of what waits gives:

- **It takes no turn of its agent’s.** The child has the message with its task, and its answer goes to who wrote it. Its agent has a note in its next turn, which starts none. Both name any files it left outside a branch, since its answer may speak of them.
- **Its agent is woken as ever when there’s something for it to do:** the child left work on a branch, didn’t finish, said nothing, or who wrote has left.
- **Only another agent’s message, when the agent hands it over.** The person’s can’t be: they asked that agent, and can change their words until it reads them. Nor can a temporary agent’s question, since it would leave once nothing waits on it.
- **When Postbox answers for an agent that went on working,** the person’s message is answered too, in the thread they wrote in, and still reaches the agent at its turn’s end, with a note of the answer, so a “stop” or a change of plan does (the owner, 17 December 2026). See the next section’s last rule.
- **A review isn’t handed over by its id:** the reviews of one block that wait come in one turn ([rooms-at-scale.md](../rooms-at-scale.md)). Its agent gives that work to a child in its task instead, and the child can finish it, as the next section says.

## Its parent’s reviews

Most of what waited for the agent in [#2417](https://github.com/HJeon139/postbox/issues/2417) was reviews of its own review block, and only a block’s author could settle their threads or revise it, so a child’s work on one came back to its parent to apply. So **a child updates a review its parent showed as its parent could,** with `update_block` (`updatedAs`, `server/block-changes.mjs`): it settles threads, answers them and posts revisions, files included.

- **The update is made as its parent.** The review stays its parent’s, its replies read as its parent’s, and its reviewers hear from its parent and answer it there. A thread its parent hasn’t yet read a change to is kept from the child’s update just as from its parent’s.
- **An answer its parent hasn’t read refuses the update, and stays its parent’s.** Its parent’s own refusal gives the answer and counts as reading it (#123). The child’s gives nothing and changes nothing: the answer stays unread and still reaches its parent, once.
- **Its replies are stored as its parent’s, not stamped with its own handle.** Who said a comment decides how its thread is settled: the review’s author resolving its own thread, or addressing a reviewer’s, which then waits for that reviewer (`server/review-entries.mjs`), and whom a revision asks to re-review. A reply under the child’s handle would read as a reviewer’s on later rounds. Showing the child’s handle beside it would need a second field on each comment that every one of those readers ignores, so it’s left out until a review asks for it.
- **A child that reviews the review doesn’t act as its author.** One the review names to approve it, or one that gave its word on it, is refused with a plain reason: an author doesn’t approve its own review (`server/review-required.mjs`), so a reviewer doesn’t write the text it approves, nor settle what it asked of the author. The rule covers the whole chain: a child of a child acts as the review’s author through each agent between them, so it’s refused when any agent from it up to the author, not including the author, reviews the review. Otherwise a reviewer could start a helper that revises the review and then approve the revision. That’s checked as the update is sent and again as it’s written, since the review may name one of them meanwhile. A child whose chain reviews nothing on it still acts as its parent, and a reviewer outside the chain approves as ever.
- **A child that acted as the author stays its author.** The review records it in `actedBy`, the persona of each child whose update it took, and of every agent between that child and the author, since the update was made through each of them. Each of them is refused `review_block` on it, as its parent would be, and the author can’t name one in `required`: otherwise it could write a revision, itself or through a helper, and then approve it once named. The record is all this needs: who wrote a revision isn’t kept anywhere else, since the update is made as the parent.
- **Only its parent decides who must approve it.** An update that sends `required` is refused: a child that named itself could approve its parent’s review, and it would be accepted without the person it waited on.
- **An update that asks the person raises their need until they answer** (`needOutlastsTurn`, `shared/review-states.mjs`): a revision of a review that waits on them, or a reply in place that gives them their turn back, as an answer to their comment does. Such a review is a block of its author’s turn (#69), and a child’s update comes in the child’s own turn, which counts for neither agent. So the review’s `actedBy` record raises the need, as `required` does for one that names its reviewers (“The person’s need”, [review-state.md](../review-state.md)): whatever the parent is doing, read again after a restart, and kept until they answer rather than dropped when they move on. `required` stays as it was, so the parent can still name an agent to approve the review until the person has spoken, as it could before the child’s update. A reply to their request for changes asks no one: the review waits on new text first (#2573). The child’s turn is never stamped on its parent’s review.
- **A parent that leaves ends it,** and so does the person making the child a room agent. An update waiting to be stored when its parent is removed, or when the child no longer works for it, is refused, with a plain reason: who it acts for is checked again as it’s written.
- **Starting the child is the grant.** It runs with its parent’s tools, and the parent gave it the work: nothing more is asked. Only Postbox writes a child’s record of whose it is, as it starts one: an agent made from the page keeps none of what its request says of it.
- **Only a review, and only up the agents that started it, in the child’s own conversation,** a grandchild’s to its grandparent’s too. Not its parent’s question, choice, form or confirm, which the person answers to its parent, nor its withdraw or outcome, and no other agent’s block. A child is always started in its parent’s conversation; the walk checks it too, so the boundary doesn’t rest on that.

## Its files

A child’s worktree starts from **a snapshot of its parent’s folder**: what’s committed, staged, changed and new. Without it, a child asked to review uncommitted work would see none. Postbox makes it through a copy of the index (`git add -A`, `write-tree`, `commit-tree` with `GIT_INDEX_FILE`), so the parent’s files, index and stash don’t change. Tried on 15 December 2026 with a staged change, a later one to the same file and a new file: the worktree had all three, and the parent’s status and diffs were the same before and after.

- **A child is kept out of its parent’s folder.** In a real run the parent’s task named a file by its full path, and the child edited it there rather than in its copy. So such paths in the task become the same ones in the child’s copy, the child is told which folder is its own, and Claude Code’s `Edit` rule denies it the parent’s (not where the copy is inside it). A shell command can still reach it.
- **Ignored files aren’t in it,** so a `.env` that git ignores isn’t copied, and `node_modules` isn’t there either. A child that needs dependencies installs them.
- **A new file git doesn’t ignore is in it,** so a `.env` with no ignore rule is committed to the child’s branch, which is in the person’s repository alone. Postbox pushes nothing, and a push of that branch would carry it.
- **A repository nested in the folder isn’t in it,** such as a clone in a scratch folder: git refuses to add one with no commit, and adds only a pointer to any other ([#2405](https://github.com/HJeon139/postbox/issues/2405)). The parent is told which were left out. One the child makes in its copy can’t go on its branch, so its worktree stays, and its result says where.
- **At its end,** what it left uncommitted is committed to its branch, `postbox/brisk-otter`, as an Antigravity agent’s turn is today (`server/adapters/agent-worktree-commit.mjs`). The result names the branch and the files that differ from the snapshot. A child that changed nothing leaves no branch.
- **The parent takes in the changes, with a command the result gives it:** `git diff-tree -p --binary <snapshot> <branch> | git apply`. Postbox doesn’t. It isn’t a merge: the branch starts from a commit of the parent’s uncommitted work, so git refuses to merge it over those same changes. The command carries only what the child changed, and puts in all of it or none: one change that no longer fits leaves every file as it was. So of two children that changed the same lines, the second is refused whole, and the parent makes that change by hand.
- **The parent deletes the branch** once it has what it wants, with the command the result gives after that. One it never uses stays, since deleting it could lose work.
- **With `here: true` it has no worktree, and works in its parent’s folder,** where what git ignores is too, such as `node_modules`. Both are told so.
- **A folder that isn’t in a git repository** can have no worktree. The child works in its parent’s folder, and both are told so.
- Worktrees are keyed by persona today (`server/adapters/agent-worktree.mjs`). A child’s is keyed by its session, so two never share one, and an Antigravity child never queues for a folder.

## Steering an agent to a child, not a subagent

**Why it matters on each harness,** from one run each on 16 December 2026:
- Antigravity’s own subagent holds its agent’s turn. Told to end its turn at once, the agent said it had, and the turn stayed open for another 100 seconds.
- A Codex agent called Codex’s `wait` for its subagent, inside its turn.
- Claude Code’s moves to the background when a message waits (#2373), so a question was answered in 3 seconds.
- The longest waits, 54 and 182 seconds, were for agents that did a long search themselves. So the line is the time a piece of work takes, not only which helper does it.

**What an agent is told:**
- each turn’s message says to give work over a minute to a temporary agent, and to use one wherever it would use a subagent (`handOff`, `server/adapters/guide-hand-off.mjs`), and, where it can name another harness than its own, each one’s headroom (“Who it is, and what it may do”);
- the same message says work counts as reviewed only when the review is in the conversation, a review block’s verdict or a temporary agent’s result, never a subagent’s: a Codex agent asked for a review through `start_agent` had a subagent of its own review the work, unseen, and told the person “Review passed” (a live test on 22 December 2026, [#2585](https://github.com/HJeon139/postbox/issues/2585));
- `start_agent` says the same;
- after a turn that used a subagent, its next turn’s message says so once (`server/subagent-note.mjs`). It reads the turn’s Agent steps, which Claude Code’s `Agent` and `Task`, Codex’s `subAgentActivity` items and Antigravity’s `invoke_subagent` become. Kiro’s agents don’t get it yet: its `use_subagent` call shows under Kiro’s own title, not as an Agent step, and no recording of one exists to match it by ([#2585](https://github.com/HJeon139/postbox/issues/2585)).

- once its turn has run for two minutes and someone waits for it, a word in the running turn says who, and to hand off what’s left (`server/busy-nudge.mjs`). Only Claude Code on this computer and Codex take one: Antigravity and Kiro take no input while they run.
- a minute after the word, if the same turn still runs, its agent started no temporary agent meanwhile, and messages still wait, Postbox starts one for each, as the agent would have, on its harness and in its folder, to answer and change nothing (`server/busy-handover.mjs`). The agent’s turn goes on. Its own start counts from its call, as a worktree can take longer than the minute.

**What the word in the running turn showed,** with one real agent each, on 17 December 2026, the two minutes cut to 25 seconds, and ten files to read one at a time:
- Said with no one waiting, a Codex agent passed it over, and a question sent later waited 90 seconds.
- Said when a question waited, a Claude agent gave the rest to a child with what it had read, and answered 40 seconds after the question came. A Codex agent’s answer took 31 seconds.
- That Codex agent gave the rest to a subagent of its own, though, and its turn’s end stopped it, so the work was lost. So the words name Postbox’s tool, and say why not a subagent.
- On Claude Code it’s written only while a call runs. As a turn ends, it would start another.

**At the real two minutes, with those words,** a Codex agent (GPT-6 Luna, low effort) in four runs that evening never acted on it. Told with 13 files left, it said “I’m continuing with files 11 through 20”, ran them all, and the person waited 5 min 17 s. Nothing was lost, and it used no subagent. So Postbox answers for an agent that goes on working.

A child isn’t told any of this: the work was given to it. What it is told mid-turn is a later message from its parent (“A later word from its parent”).

### An independent review before a change is called ready

**Why.** An agent calls its work ready after one review from a teammate in the room, and that review can read only part of the change ([#2652](https://github.com/HJeon139/postbox/issues/2652)). In a burndown room on 24 December 2026, pull request #2633 was approved by the agent on another harness and labeled ready, and the integrator then found four defects in it. Asked what its review lacked, the reviewer said it had checked only a subset of the changed files. Every agent there could start a temporary agent on another harness, and none started one to review its own change. The owner, that day: “Agents should use the various harnesses with child sessions for independent review before raising changes as ‘good’.”

**What an agent is told,** in each turn’s message (`READY_REVIEW`, `server/adapters/guide-ready-review.mjs`):
- before it labels or reports a pull request ready, or asks the person to review work, it gets one review of the whole change from an agent that didn’t write it: a teammate in the room, or a temporary agent. In the same room, pull request #2649’s reviewer read every file and found two real defects;
- the reviewer gets the change and the issue’s rules, not the author’s summary, reads each changed file whole, not only the diff, searches the tree for what still points at anything removed or renamed, compares the nearest ordinary cases with the base, checks each claim the change adds or moves against the code, and lists each file with what it found and what it ran;
- a review counts, a teammate’s too, only by that list, which the agent checks against the change’s files;
- the agent’s report names who reviewed (and the harness, where it had one to choose), what it read, and each finding with what the agent did about it, so the person sees what the review covered.

**Why the list, and not the reviewer’s word.** The first room to read this text, on 25 December 2026, had it met by a review that said more than it did. A teammate on another harness reported “full cross-harness reviews … reading every changed file on each PR” of three pull requests, and “(14 files read)”. By its own account a few minutes later, it had read each one’s diff, not the changed files at each head, and had run none of the new tests there. The lead labeled all three ready on that report within 37 seconds (the UAT session’s reading of the room’s records; the labels were taken off, and the reviews done again). The text then said only that a teammate “who read every file” is this review, which the author can’t see. So the text asks for a list of the files read whole, not only the diff, with what was found and what was run, and for the author’s own check of it. It is still the reviewer’s word, about more that can be checked: Postbox’s record of the reviewer’s turn, the files it read and the commands it ran, isn’t shown with a review’s result, and that isn’t built.

**Why the reviewer is asked about more than the change’s claim.** In that room, later the same day, reviews that did list every file, with their commands and exits, passed three pull requests the integrator then sent back (the UAT session’s account; the detail is in the integrator’s reviews of #2655, #2659 and #2666). Two were fixes that did what their issue said and made an ordinary case worse than `main`: in #2655, any later good turn cleared a failure, so a silent scheduled wake took the flag off a failed turn the person had started. The third moved comments into the design docs with three sentences that were false against the code, two copied from stale comments and one from a word added in the move. The integrator: “Both reviews checked that the fix does what the issue says, and neither asked what it does to the neighboring ordinary case.” So the reviewer is also asked to compare the nearest ordinary cases with the base, and to check each claim the change adds or moves against the code. This is one room’s evidence, and no run has shown whether the words change what reviews find.

**When it isn’t wanted.** A change the agent can re-read whole in about a minute needs none: it re-reads the change and says so. Without that line, a typo fix answered with “done” would cost a helper on another vendor’s model, an ended turn and a wake, against the same message’s “Do short reads and edits yourself”. It is one review of the finished change, not one per commit or after a fix, and a review that found nothing is reported in a line. The review is work over a minute, so the agent ends its turn and the result wakes it.

**Who is told, and where the review runs.** An agent that can start a temporary agent (`startsAgents`, `server/adapters/guide-hand-off.mjs`) and can have a change to hand over: it has a shell, and its project is in a git repository (`inGitRepository`, `shared/git-repository.mjs`). An agent without both reads nothing. Whether it changed files this turn, or holds a branch, would say more, but takes a read of git in every turn, and isn’t built. The text is one of two, which differ only in who reviews:
- **With another harness to name** (`READY_REVIEW`), the review is another harness’s: a teammate there, or a temporary agent on one the agent chooses by headroom. That is an agent whose turn carries the headroom list (`server/child-headroom.mjs`). If none of the others can run one now, it leaves `harness` out and says so.
- **With only its own harness** (`READY_REVIEW_OWN`), the review is a fresh agent’s on that harness, one that didn’t write the change: a teammate, or a temporary agent. The owner, 25 December 2026, asked whether an agent with one harness installed should get a fresh-eyes review on its own: “Same-harness review”. This text never says “harness” or “headroom”, which such an agent couldn’t act on, and a test fails if it does.

**What it costs each turn.** 1,100 characters with another harness to name and 954 with only its own (244 and 212 tokens by tiktoken’s `o200k_base`; no other vendor’s tokenizer was run). It says the bar and the list rule once each, and leaves to the hand-off section what that already says: to end the turn, and that the result wakes the agent.

**It’s steering, not a gate.** Postbox checks none of it, and it adds no setting, card, limit or approval (intent.md, principle 8; [developing.md](../developing.md), “Design habits”). It names no harness and no model: the agent chooses, by headroom where its turn lists it ([#2634](https://github.com/HJeon139/postbox/issues/2634)).

**Not measured yet.** No run with real agents has shown whether agents do it, or what it costs. What would show it: in a room on Claude, GPT and Gemini, the share of pull requests labeled ready with such a review on record, before and after, the defects the integrator finds in them, and the turns, tokens and minutes each review adds before “ready”.

### Not built: catching the harness’s own subagent tool

The owner decided for steering on 16 December 2026. This is what was found for a redirect, should steering not be enough.

In a test with Claude Code’s `Agent` tool denied, the agent called it anyway, was refused, and did the work itself. So each harness needs its own tool turned into a child, or taken away:

| Harness | How | Checked |
|---|---|---|
| Claude Code | A `PreToolUse` hook on `Agent` and `Task` hands the call’s prompt to Postbox, which starts a child, and answers with its name | One run with a stand-in hook: the agent ended its turn and used the result. The hook’s answer is a denial, which it read as “a hook error” that said the agent was started. Whether a hook can answer without a denial isn’t known |
| Codex | Its multi-agent feature off for the turn, and `start_agent` in its place | Doesn’t hold (#2585). On codex-cli 0.179.0, against a fake model on 127.0.0.1, a model’s own catalog entry decides its agent tools (`multi_agent_version`, v2 for most current models): with an entry copied from the catalog, `-c features.multi_agent=false` and `features.multi_agent_v2=false` still left `spawn_agent` offered. Only `multi_agent_version: "disabled"` in the entry took it away, and that means writing Codex’s catalog |
| Kiro | Its subagent tool left out of the agent file Postbox writes | Not checked |
| Antigravity | Its `PreToolUse` hook refuses the subagent tool and names `start_agent` | Not checked |

A child costs about what a subagent does. Measured on 15 December 2026 with Haiku 5.5, from the sessions’ own usage: the first request of 7 children carried 41,000 to 42,500 tokens, and that of 19 subagents Claude Code ran itself 29,000 to 44,000. A child’s first turn began about 2 s after its parent’s call.

**What would decide it:** the same small search, run through a child and through a subagent of Claude Code’s own, three times each. Counted for the whole exchange, with the turn the child’s result starts in its parent: new tokens and cached ones apart, and seconds. If the child’s median is over 1.5 times the tokens, or twice the time, small searches stay in the harness. A median between 1.25 and 2 times takes more runs before it decides. [#2346](https://github.com/HJeon139/postbox/issues/2346) is why: agents already use up the person’s quota. These are paid runs, so they wait for the owner’s go-ahead.

Without the redirect, an agent asked to “use a subagent” used its own, with `start_agent` in its tools (one run). That subagent worked in the person’s folder: it undid their uncommitted change and left the folder on another branch.

## From Managed Agents’ orchestration

On 17 December 2026 the owner chose four features of Claude Managed Agents’ multiagent orchestration to bring to every harness: fan-out with one result, an advisor, a cap on children at once, and copies of room agents. They didn’t choose session budgets or rubric-graded outcomes: review blocks and the weekly-quota notice cover part of those. Each is built in Postbox’s own code, so it works the same on Claude Code, Codex, Kiro and Antigravity, here and on a host. They’re built in this order, each its own pull request.

**How they keep to [intent.md](../intent.md).** Each serves the loop: the team gets more done while the person is away, and none of them adds a card, a confirm or a notice that waits on the person (principle 8). The cap is the one limit, and it names what it protects against, a crash that was seen (“Function first”). A copy of a room agent can do no more than the agent that started it, as every temporary agent (“Subagents … need no approval”), and starts from its task, not anyone’s memory (principle 7). The advisor sees only what the agent passes it. On another vendor’s harness, as the owner chose, that text goes to that vendor, as a child’s task on that harness does today. Fan-out changes one row of intent.md, below.

### Fan-out with one result

**Why.** A GPT parent started 10 children in a row, and each result cost it a turn ([#2417](https://github.com/HJeon139/postbox/issues/2417)): ten turns, each re-reading its context, to learn what one would have. Managed Agents’ workflow runs end once, with each thread’s outcome.

- **`start_agent` takes `tasks`, a list, in place of `task`.** One child starts for each, all with the same `harness`, `model` and `here`. The answer names them in the order of the tasks, each with its own branch, and says how many of them wait for a place (“A cap on children at once”). It’s one answer for the batch, not the first child’s answer for all.
- **Its parent hears once, when the last of them has ended,** in one entry that wakes it. It has each child’s end, numbered as the tasks were given: how it ended, what it said last and where its work is, as a single child’s result says each. Each child’s words are cut to its share of one message (`SENDING.message`), with the id that reads the rest: ten long results would make a prompt past what a harness takes as an argument (128 KiB on Linux). A child of the batch that ends early wakes no one.
- **A failed child doesn’t fail the batch.** The entry opens with what wasn’t covered: each task that failed, was stopped or was ended, and why, and any that never started, such as after a restart while the rest were starting, so the parent can start those again or do them itself.
- **What’s ended so far is kept on each child’s line** (`held`), so a restart loses none, as a single result is a stored entry (`server/delivery.mjs`). The line also holds how many tasks there were, so one that never started is named.
- **Each child’s line says how the batch stands:** “2 of 5” after its own state, as each ends. No phases: a line already says a child started, is at work or waits, and how it ended, which is what Managed Agents’ `created`, `phase_started` and the end of completed, stopped or error say.
- **`stop_agent` ends one child of the batch,** and the batch still waits for the rest. Stop on the parent ends them all and wakes no one, as for one child. What had already ended still reaches it, as a notice its next turn reads, as each would have reached it alone.
- **A batch can’t take a waiting `message`:** each answer of a handed message goes to who wrote it, not to the parent.
- Each start counts toward the room’s loop guard, as one does now.

### An advisor

**Why.** An agent that wants a stronger model’s view starts a child, which takes a worktree, a first turn of about 41,000 tokens, and a turn of its own to read the result. Or it goes around Postbox: one ran `codex exec` in its shell for a second opinion (“Why”). Managed Agents’ advisor answers inside the tool call, so the agent keeps working.

- **A new tool, `ask_advisor`, with a `question` and the `context` the agent passes.** The advisor sees only those two, not the conversation, the folder or the agent’s instructions.
- **It runs one turn with no tools,** Postbox’s or its harness’s, and no saved session, as the Model field’s “Try it” does (`server/adapters/*-try.mjs`): here, or on the agent’s host. So it works on all four harnesses, with the sign-in each already has.
- **Its model is another vendor’s strongest,** at high effort, on a harness other than the agent’s own (the owner, 17 December 2026: “strongest on any non-same harness. e.g. gpt for claude”). It’s the first of Claude Code, Codex and Antigravity that runs where the agent does and whose models aren’t the agent’s own vendor’s: an agent on a Claude model asks GPT, any other asks Claude. The agent’s vendor is its model’s, and its harness’s only when the model names none, so an Antigravity agent on a Claude model asks GPT. The model is read from what that harness lists at the time, never a fixed id (the owner, that day: “you must not hard code these model ids”): the newest of the strongest family it lists, Fable, then Opus, then Astra, or the harness’s own model when it lists none. With no other vendor’s harness there, the tool says so.
- **It runs apart, with nothing to read.** The question and context may carry text injected into the agent’s prompt, so the ask runs in a new empty folder, outside Postbox’s data folder, removed as it ends. On a host that’s `~/postbox-work/.advisor.<turn>`, which the daemon makes as the turn starts and removes as it ends. On Codex its shell, browser, apps and pictures are turned off for the ask (`features.<name>=false`), and so are its agents and goals, so it can’t start another Codex agent with tools of its own (`multi_agent`, `goals`), in Codex’s read-only sandbox, whose shell could otherwise read the whole disk. That those switches leave the model no such tool is read from the request Codex sends, by the backend conformance check, when someone runs `node tools/backend-conformance.mjs codex`: nothing runs it on a schedule or for each new Codex version yet ([#2505](https://github.com/HJeon139/postbox/issues/2505); designs/architecture/adapters.md, “Checking that the guide arrives”). Its thread is isolated (`isolatedDynamicTools`, #2506), so the ask starts none of the MCP servers in the person’s own Codex config, and Postbox never calls `config/read`, whose answer carries those servers’ secrets. Codex itself still loads that config as its app-server starts and as the thread starts, and may print what it finds wrong in it. A Codex that doesn’t know the request would ignore it and start every server at the thread’s start, before Postbox reads the answer, and Codex’s `initialize` names no capability for it, only its version: so an ask on a Codex before 0.179.0 never starts a thread, and one whose thread Codex doesn’t say is isolated gets no turn. Either fails and says to update the Codex CLI.
- **The answer is the tool’s answer,** and the agent goes on in the same turn. The call waits 3 minutes at most.
- **A failed consultation never fails the turn.** The tool answers that the advisor couldn’t, and why, and to go on without it.
- **Any agent consults it, a child too** (the owner, 17 December 2026), where Managed Agents lets only its main agent.
- **Its tokens count against the same quota,** since it runs on the same sign-in. A harness nearly out is named first, as for a child (`server/child-quota.mjs`).
- **It needs no card,** as a child doesn’t: it can do nothing, having no tools.

### A cap on children at once

**Why.** On 17 December 2026 too many browser runs at once crashed macOS’s window server on this computer. Children running `npm run check` or browser specs can do the same, and a batch makes ten at once easy. Managed Agents caps a run at 64 threads at once and a session at 25 children.

- **At most 4 children are on their first turn at once on one computer** (the owner, 17 December 2026), across every room, as browser runs here keep to 4 workers. A first turn is where a child does its task, so it’s what’s counted. Each host has its own 4, since its children run there.
- **Each computer sets its own number** ([#2576](https://github.com/HJeon139/postbox/issues/2576); the owner, 22 December 2026): this one in Settings › Backends, a host in its host settings, 1 to 64 (Managed Agents’ 64 threads at once), and 4 where none is set. It’s a computer’s, not a room’s, since the cap protects the computer across every room: two rooms set to 8 would put 16 on one. A raised number starts those waiting at once, without waiting for a turn to end. A lowered number stops no child at work; no new one starts until enough have finished their first turns. Agents told that a child waits hear that computer’s number.
- **A start past it still answers at once,** with the child’s name, its worktree and its line. Its first turn waits until a place frees, first come first served, and its line and row say “waiting” with how many are ahead.
- **Each turn of an agent that can start one, and isn’t a temporary one, says how many places are free** ([#2650](https://github.com/HJeon139/postbox/issues/2650)), at the end of “Work over a minute”, which goes only to those. An agent started 8 children where 4 run at once, and the rest waited, since nothing it read said so; the answer to a start that waits came too late.
  - **It names each computer with a harness of the agent’s there:** its own as “this computer”, and each other one by the name `computer` takes, with the harnesses a child could run on there. The headroom lines just above name its own. A host whose link failed, or where Postbox’s program isn’t installed, is left out, since only the person can repair it; one that’s reconnecting stays, and a start there waits for it.
  - **With one computer it’s the count alone,** since the choice is how many to start, not where.
  - **One that waits takes a place too.**
  - **The count is taken as the turn starts.** Each start the agent makes in that turn takes one of them, so 4 free reads 3, 2, 1 and 0 as it starts four; those answers give no count. A child that ends during the turn frees a place, so a start may not wait after all. A host that’s removed refuses a start there, naming the computers left; one that can’t be reached refuses it as any start there is refused.
  - **The answer to a start that waits names the other computers with a place free now,** and how to start one there: with `computer`, or with it left out for the agent’s own.
  - **The computers’ names go to the model provider in each turn,** as the agent’s own computer is named by its machine name (the owner, 23 December 2026), so they can reach a commit or a pull request an agent writes.
  - **A temporary agent isn’t told,** though at levels 1 and 2 it can start one, as it isn’t told the rest of “Work over a minute”. Its starter sizes the work.
  - Nothing is held back for it: the agent decides.
- **Only a first turn waits.** A child that’s already started keeps going: its later turns, such as an answer to its question, aren’t held, or a child could wait on one that waits for it.
- **Two never wait.** Postbox’s own helper, which answers the person for an agent that’s busy (`server/busy-handover.mjs`), changes no files and answers someone waiting, so it starts at once. And a waiting child that an @-mention wakes starts then, with its task first in that turn, since a mention always wakes its agent (the owner, 26 November 2026).
- **A waiting child is ended as any,** by Stop, Remove, `stop_agent` or its parent’s Stop, and its parent hears that it never started.
- **A restart keeps the order:** those still waiting wait again.

### What the others are running

**Why.** In the UAT rerun of #2630 (24 December 2026), helpers within the cap on one Mac ran `npm run check` at once. One test hit its 120 s timeout, and another waited for a sibling’s test slot. Nothing in their turns said a sibling’s run had already started ([#2648](https://github.com/HJeon139/postbox/issues/2648)).

- **Each turn lists the long commands of the agents it works with**, under “Running now on this computer”: its parent, the others its parent started, and the ones it started, on the same computer. Each line has the agent’s handle, what the command runs (its program, and after a program known to take subcommands up to two of them), and how long it has run (“under a minute” for a job just started). The section is left out when none of them runs one.
- **A running turn hears of one started since**, as its agent starts a shell call. Helpers started together each begin with nothing listed, and a temporary agent usually works in one turn, so the list at its start alone would miss the run that collides with its own. The word goes in where the harness takes one mid-turn, through the way in its adapter offers (`turn.say`, which a temporary agent’s parent’s word uses too): Claude Code on this computer and Codex. Kiro and Antigravity take none, so they read only the list at their turn’s start. A shell call of the agent’s own that holds its turn sets it off, and the word is read after that call, so it can hold back the agent’s next command, not that one. A call sent to the background doesn’t: it answers at once, and a word written after the turn’s last answer would start a turn of its own, which is paid. What’s new is told at the next call that holds the turn. A turn is told again when a command it wasn’t told of starts, and each time it reads all that run; a held call that goes on as a job counts as a new one.
- **A long command is a background job, or a shell call that has held its turn a minute or more** (`server/agents-running.mjs`). The session already keeps each background job’s command and start (`server/job-records.mjs`). Codex, Kiro and Antigravity run a full test run in the foreground, and every harness reports its shell as `Bash` with its command. So when a turn’s shell call starts, its command and start are kept on the running turn, in memory, and dropped when its step ends, when it goes on as a job, or with the turn. A command that only waits is left out (`server/command-line.mjs`): one whose whole line, after a leading `cd` and assignments, is a `for`, `while` or `until` loop whose body sleeps, or a watch on its own (`watch …` or `gh run watch` at the line’s start, or a runner’s `--watch` outside quotes that isn’t turned off). In the UAT room’s rerun, every command listed at first was a loop polling GitHub between sleeps, which takes no processor, and a list of those would teach agents to pass the section over. Anything chained with such a loop or watch is listed, as in `npm run check && git push && for …; do …; sleep 30; done` or `bash -c "gh run watch 5" && npm run check`, and so is a sleep outside a loop. A retry loop typed as the whole line that sleeps between tries of a test is left out, as it can’t be told from a poll; a sleep in quotes or a comment doesn’t count. A line over 2,000 characters is listed. Reading the list passes once over the sessions here now and their running turns, whatever the room’s history: 1.3 ms at 10,000 sessions.
- **A command goes into the prompts of the agents its agent works with, so only what it runs is shown, never its flags or values** (`server/command-line.mjs`). That puts it in another agent’s transcript and maybe another vendor’s API, though nothing new reaches the browser or the store. The line shows the program’s file name, in lowercase. After a program known to take subcommands (`npm`, `npx`, `pnpm`, `yarn`, `bun`, `git`, `gh`, `docker`, `cargo`, `go`, `make`, `kubectl`) it shows up to two plain lowercase words, and a script name after the `run` of `npm`, `pnpm`, `yarn` or `bun` keeps its `:` and shows past their `-s` or `--silent`, as in `npm run test:process`, `npx playwright test` or `docker compose up`. Then `…` if more follows. A program run by path, such as `./login.sh`, shows its name alone. A leading `cd` and assignments are skipped, and so are the wrappers `env`, `timeout`, `sudo`, `nice`, `time`, `nohup` and `exec` with the flags each is known by; a wrapper with any other flag shows its own name and `…`. `bash -c` or `sh -c` with nothing chained after it shows the command it runs, and `npx` the package. Masking secrets in the arguments failed review twice, as patterns can’t reach a positional password, a token in a URL’s path or a comment, so arguments aren’t shown. Two kinds of word can still show: a positional word after such a program that reads like a subcommand (`git checkout <branch>`, `make <target>`, `docker login <password>`), and a program whose own name is a secret. Which spec or file runs isn’t shown (`npx playwright test …` without the file). The waiting check reads the whole line in memory, and that isn’t shown.
- **There’s no lock, queue or setting** (the owner, 24–25 December 2026). Postbox shows what runs, and the agent chooses whether to wait for one to end before starting its own.

### Temporary copies of room agents

**Why.** A child has no instructions but its task, so an agent that wants `@critic`’s review of its work in a child has to retell what `@critic` is for, or wake `@critic`, which then holds the review in its own turns and session. Managed Agents can start a predefined agent, or a copy of itself (`{"type":"self"}`).

- **`start_agent` takes `agent`, the name of a persona in the room, or its own.** The child runs with that persona’s instructions, harness, model and effort, unless `harness` or `model` says otherwise.
- **Its tools are that persona’s, narrowed to its parent’s** (the owner, 17 December 2026), so a copy can do no more than the agent that started it, which is why it needs no card. Each grant is the narrower of the two: a tool only if both have it, bypass only if both bypass, publishing only if both may, and every MCP server or skill either turned off. A change to either one’s grants narrows the copy again, and if that persona is deleted, the copy keeps what it had.
- **It is still a child:** a temporary name, its parent’s folder as a snapshot, one task, and its result goes to its parent. Its line says whose copy it is.
- **It has none of that persona’s sessions or memory.** It starts from its task, as principle 7 says, and the persona itself isn’t woken.
- **Naming itself** gives a child the agent’s own instructions, which a child otherwise doesn’t have. Its own handle does, and so do “you”, “me”, “self”, “myself” and “yourself” ([#2516](https://github.com/HJeon139/postbox/issues/2516)): the tool says “self”, and an agent told to start “a copy of you” passed “you” and was refused. A room agent with one of those handles still wins. Every handle is matched ignoring case, as handles are unique ignoring it (`server/child-copy.mjs`).

## What the person sees

- **Under its parent** in the Agents section, indented one step a level, always in view while it works. Its row has its own Stop. Its name opens its settings, as any agent’s does, with Remove in place of Retire and Delete, and the room’s Members list has it (the owner, 16 December 2026: “Why have a different UX for the child sessions? just reuse the existing one”). Removing it is a Stop, so its parent hears.
- **In the thread of the message it was started from** (the owner, 16 December 2026): a line when it starts, which says how it ended, its task and its work. Children started from one message share its thread, and a child’s own work there too, since a thread starts no other. So the conversation shows the parent’s message and its count of replies, and nothing of theirs. It had a line and a thread of its own in the conversation before. A child is given its task alone, not what its siblings or the room said. Once they’ve left, what the person says in the thread goes to the agent that started them.
- **Or where its work lives, when its parent names it** with `thread`: `main`, the conversation, or one of its topic threads by id ([#2575](https://github.com/HJeon139/postbox/issues/2575)). Its line and task go there, a topic thread’s own or one off a message in the conversation, and its result wakes its parent there, so the parent’s answer posts there too. A batch started for the conversation from a topic thread shares one message there, and its topic thread; separate starts are separate jobs, each under its own message. The answer to the start names that topic thread and where the result comes. A temporary agent names no thread: its helpers stay in its own topic thread, whose last words are its result, so one elsewhere would take its answer and its parent would hear the wrong words. An agent woken in a topic thread about one question started another job’s helpers there, as the default put them, and the thread filled with that job’s reports: about 15 messages to the topic’s 6. A thread’s turn says to post other work where it lives, with `bring_to_conversation` or `start_agent { thread }`. Without `thread`, nothing changes.
- **Nothing else on the page moves** as one comes or goes: the thread and the sidebar the person has open stay as they are ([#2406](https://github.com/HJeon139/postbox/issues/2406)).
- **In the mention menu** while it’s open.

**The rows get smaller for everyone,** since a room now holds more of them. Measured in the app on 15 December 2026 at the sidebar’s width of 231 px:

| | Before | Now |
|---|---|---|
| An agent’s row | 47 px | 32 px |
| First line | Name and state | Name and the model it’s set to, which a child has under its name, whole, since its Stop leaves no room. The ring shows the state, and it’s in words on hover and for a screen reader |
| Second line | Always: the model and effort | Only when there’s something to read: what it needs from the person, when its quota comes back, its host, or that its last turn ran on another model or effort than it’s set to (#60) |
| The ring | Its context and state | The same, larger, with the harness’s mark in the middle |
| The effort | On the row | On hover, in the row’s name for a screen reader, and on the Personas page |

The mark says the harness, which the model’s name says today: Claude’s burst, Codex’s prompt, Antigravity’s arch and Kiro’s ghost. Each is one color, the text’s own, with no border or background (the owner’s choice, 15 December 2026), so the only color in a ring is its state’s. Each is the vendor’s own drawing, from its own app or CLI (`app/marks/`): a vector, but for Antigravity’s, which ships only as a small image. They’re there to say which harness an agent runs on, and Postbox claims no tie to the vendors. The owner decided to keep them on that ground (15 December 2026), and to take one out if its vendor objects. A mark never carries anything alone: the harness is in the row’s accessible name.

This is what [#228](https://github.com/HJeon139/postbox/issues/228) asked for and didn’t have then. It removed copies of agents that did the work out of sight, under the same names. A child has its own name, is shown under the agent that started it, and goes when it’s done.

## Does a room need an agent of its own?

The owner asked whether an agent the person doesn’t control should manage a room’s agents. **Not now.** What such an agent would do splits in two:

| The work | Who does it better |
|---|---|
| Closing children, taking them out of the room, answering a mention of one that’s gone, holding the three levels | Postbox’s code: it’s a rule, it’s at once, and it costs no tokens |
| Noticing a room that went quiet with work open | Postbox’s code, by the rule proposed for [#1746](https://github.com/HJeon139/postbox/issues/1746): it wakes the agent whose steps are open. That note decided on “no coordinator role” |
| Splitting the work, deciding who does what, noticing that an ask was lost or a claim is false | An agent, since it takes judgment. But one the person picked, can read and can stop: a lead they add as any persona |

A hidden manager would also read the whole room each time it’s woken, and act in it where the person didn’t ask.

**When to look again:** if rooms that have children and #1746’s wake still lose asks or drop work, measured against the definitions being written for those cases. The first try is then a lead persona that Postbox offers when a room is made, in view like any other.

## What the guide says

Agents are steered to children that end. The guide and the tool’s text say: one child, one task, with what to report; start another rather than keep one; split work that can run at once; do small work yourself; and take the result into your own reply, since the child is gone after it. The UAT of step 2 checks that agents do: children close, none is mentioned after it closed more than once, and no room ends with one open.

### On a host

A child of an agent on a host runs on that host, unless its parent names another computer (“On another computer”), so what its parent starts there goes on there, and an agent on a host is free while a child waits for a long command, as one here is.

- **Its worktree is made and closed by the host’s daemon,** with the code that does it here (`server/remote/host/child-place.mjs`), under `~/postbox-work/children`. Postbox asks with `place` and hears `placed` (`shared/remote-protocol-place.mjs`). The daemon closes no other folder.
- **A host’s paths are only ever its own.** Nothing here reads or writes at one, a host’s answer must name the folder and branch it was asked for, and a child on another computer gets its folder as a bundle, not a path.
- **A lost connection costs nothing.** Postbox asks again with the same id, and the daemon does it once and gives the same answer. A host that stays away for 10 minutes leaves the worktree where it is, and the result says where.
- **Its harness is one its host has,** and its own CLI there is signed in as its parent’s would be.
- **It has its parent’s rules for that host,** those saved with “Always allow” included (`server/host-rules.mjs`).
- **It stays while its task is still under way there,** though no turn of its runs: a background job its turn left running, or a turn cut off with its host, which goes on when the host is back. Its parent hears of the second.
- **One Postbox stopped because its host went silent has failed.** The person didn’t stop it, and its parent isn’t told they did.
- **An Antigravity child needs no folder of its own to start in:** on a host each of its conversations has one already.

### On another computer

**Planned** ([#2592](https://github.com/HJeon139/postbox/issues/2592)); the owner approved this design on 23 December 2026. **Why.** A child runs where its parent does, so an agent on this computer can’t send a heavy job to a host, and one on a host can’t use a harness signed in only here. On 17 December 2026 this computer’s window server crashed under three browser runs at once, and the rule since is that heavy suites go to CI or a host ([#2478](https://github.com/HJeon139/postbox/pull/2478)): an agent here had no way to follow it with a child. The owner asked that day to “mix and match any remote agent and local agent”, chose helpers on any computer, and chose to send the project’s whole history, cached, the first time.

- **`start_agent` takes `computer`:** a computer’s own name, the way a host’s badge names it: for the one Postbox runs on, the first part of its machine’s name, and for a host, its short name or the first part of its machine’s name (`shared/host-badge.mjs`). Left out, the child runs where its parent does, as today. A name that isn’t one is refused with the names there are. One that two computers share is refused too, and says to give one of them a short name in its host settings, which then names it (the owner, 23 December 2026, chose the machine’s own name over a fixed word such as `local`).
- **Its harness must be installed and signed in there,** as for any agent placed on a host (`checkHarness`, `server/remote/placement.mjs`). Postbox never moves a credential, so one that isn’t signed in there fails as an agent’s first turn does, and its parent hears why.
- **Everything that reads where a child runs reads its computer, not its parent’s:** the harnesses it may name, the models they list, the quota named before a start, the folder rules and its cap on children at once.
- **It needs a git repository with a commit,** since its folder travels as git objects. `here: true`, and a folder outside git, are refused on another computer: its parent’s folder isn’t there.
- **It reads only its copy.** The folders the person let its parent read are on its parent’s computer.

```mermaid
sequenceDiagram
  participant P as @coder, on this computer
  participant X as Postbox
  participant H as The host’s daemon
  participant C as @brisk-otter, on the host
  P->>X: start_agent (task, computer: dev-box)
  X->>H: what of this project do you hold?
  H-->>X: the snapshots in its cache
  X->>X: snapshot of @coder’s folder, and a bundle of what the host lacks
  X->>H: the bundle, 256 KiB at a time
  H->>H: fetched into its cache, then a worktree from the snapshot
  X-->>P: started as @brisk-otter, on dev-box
  X->>C: the task, as its first turn
  C-->>X: its last reply
  H->>H: commits what’s left, bundles its branch past the snapshot
  X->>H: the bundle, read 256 KiB at a time
  X->>X: fetched into @coder’s repository as postbox/brisk-otter
  X->>P: the result: its branch, and the command that applies it
```

The other way, a parent on a host and its child here, is the same with the two ends swapped: the host makes the snapshot and its bundle, and Postbox sends the child’s branch back there. Between two hosts the bytes pass through Postbox, since a host has no link to another, and are deleted from this computer once the other end has them.

**Its files travel as git bundles.**
- **The snapshot is the one a child gets today** (“Its files”): committed, staged, changed and new, through a copy of the index. It’s bundled with its whole history, every commit behind it but not the repository’s other branches and tags (the owner, 23 December 2026), so the child can read the log and blame as its parent can. A ref named by the snapshot’s commit (`refs/postbox/snapshots/<commit>`) keeps it in its parent’s repository while any child of it works, since nothing else points at it and git would prune it. It goes once no child of that snapshot is left.
- **A shallow repository is refused,** with that reason: its history ends where the clone stopped, so the other end couldn’t check what it gets. Postbox doesn’t deepen it.
- **The target keeps a cache per project,** a bare repository under `~/postbox-work/children/.cache/`, or here under the children’s worktrees. It’s named by the project’s first commit, the lowest id where it has several, so every computer picks the same one, as a 40- or 64-character hex id and nothing else. Two projects can share a first commit, such as a fork, and then share a cache, which holds only objects either could send. Before a bundle is made, the target names the snapshots it holds, and the bundle leaves out what any of them reaches (`--not`), so a later child sends only what’s new. A name the sending end gets back is taken only as a full 40- or 64-character hex id, passed to git after `--end-of-options`, and one it doesn’t have is passed over.
- **The cache keeps what a running child or a transfer uses.** A snapshot no child and no transfer uses goes once the cache holds more than 20, and git’s own clean-up runs on one cache at a time, never while a bundle is fetched into it ([disk.md](disk.md), “A temporary agent’s cache”).
- **The child’s worktree is made from the cache,** as today’s is from its parent’s repository.
- **At its end, its branch is bundled past the snapshot** (`<branch> --not <snapshot>`) and fetched into its parent’s repository as `postbox/<name>`, the exact ref the result names. A child’s name is unique only in its room, and two rooms can share a repository, so that branch is reserved as the child starts: made then at the snapshot, and the start refused if one of that name is there, as it is for a child on its parent’s own computer, whose worktree makes its branch then. Postbox moves only a ref it made, and only from the commit it last left it at: the snapshot first, then, for a child that stays for more tasks, the commit its last result left, which is also what the next result’s bundle leaves out (`--not`). A branch someone moved is never moved again, and the result says where the work is instead. A child that changed nothing gives the name back. The result’s command, `git diff-tree -p --binary <snapshot> <branch> | git apply`, works there unchanged, since both are there. A child that changed nothing sends nothing.
- **The result names what it changed among the files that set up agents and tools:** the names rule 6 leaves out, `.githooks`, and a `package.json`, matched as rule 6 matches them. The parent applies the change itself, so it reads those before it does.
- **The close waits for the branch.** A child whose branch is still coming back stays, as a child stays for a turn cut off with its host (“On a host”), and its parent hears its result once the branch is here. Where each transfer stands is kept on both ends, so a restart of Postbox or the daemon goes on from there. While the host is away, nothing counts against the transfer: only 5 minutes connected with nothing new moved fails it. The host keeps the bundle for `logRetention`, a host setting that defaults to 7 days; past that, or when the host is removed, the branch can’t come back, and the result says where the child’s work still is.

**Security rules.** A change to how a child’s folder moves is reviewed as a security change (AGENTS.md, “Security boundaries”), and holds to these:
1. **The hash.** Each end hashes as it writes a chunk or streams a file it sends, never by reading a whole file again on the daemon’s or Postbox’s event loop. A daemon that restarts in the middle of a file Postbox sends has no hash of what it held, so it starts that file over; one that loses what it held 3 times for one file fails it, and the start or the result says where the child’s work still is. A hash catches a file that was damaged on the way, nothing more: what a host sends comes with the host’s own hash, so the checks in rule 3 are what decide whether it lands.
2. **The size of what comes in.** Before the first byte, the receiving end checks it will keep 1 GiB free with the whole declared size written, counting the rest of the declared size of every other transfer under way. No chunk is taken past the declared size. A bundle is at most 4 GiB (`BUNDLE_MAX`), either way, relays between two hosts included. Before a snapshot from a host is checked out here, the check is made again for its size unpacked, the sum of the files in its tree, since a bundle that compresses well can grow many times over.
3. **Git’s checks, which no config can weaken.** A fetch from a bundle runs with `fetch.fsckObjects` and `transfer.fsckObjects` on, without the system’s or the person’s global git config, with every check the repository’s own config relaxes, or skips, set back to an error, and with hooks off (`core.hooksPath=/dev/null`, as every git command Postbox runs has, `server/remote/host/git-run.mjs`). git checks what a fetch from a bundle brings only from 2.46, and under those settings only from 2.48, so a move is refused as it starts when either end’s git is older than 2.48, saying what to install, and every fetch from a bundle asks again. Each end finds its git’s full path once and runs that same program for the version check and every fetch, and before its first fetch from a bundle Postbox checks that its git refuses a known-bad bundle for its checks, since a vendor’s build can differ, and fetches nothing if it doesn’t. Only this computer’s check protects this computer: a host’s protects the host. The rule covers what git checks and runs, not only fetches: the checkout of a snapshot from another computer, and every git command Postbox runs in a child’s worktree, run without the system’s or the person’s global config, with content filters off, and with no program the repository’s config names, such as one that signs commits, so nothing a project names in `.gitattributes` or `.lfsconfig`, such as Git LFS, runs or reaches the network.
4. **Both ways, every bundle.** Every bundle that’s received, a snapshot fetched into a cache here or on a host and a branch coming back, gets the same `git bundle verify`, a single head that must be the ref Postbox named, at the commit it said for a snapshot, the checks of rule 3 and hooks off. A worktree checked out from a cache protects git’s own folders on case-insensitive file systems (`core.protectHFS`, `core.protectNTFS`), as on every system.
5. **Links.** No path Postbox or the daemon writes for a move follows a link below its root: a file in a worktree, the saved rules file included, a bundle on its way, a cache, and `children/kept/<name>`. Each root is resolved once, as macOS’s `/var` is a link to `/private/var`, and no link is followed below it. A copy out of a worktree, such as the files a child leaves that git ignores ([#2594](https://github.com/HJeon139/postbox/issues/2594)) or an asset, follows none either. These writes happen once none of the child’s processes are running, as its close already waits for, so nothing changes a path between its check and its use; where one can’t wait, each file opened is checked against the device and inode found.
6. **Where a child’s rules come from.** A child on this computer whose parent is on a host gets only the grants Postbox records for its parent on this computer, never rules from a file the host sends: no saved rules file goes with it, and its harness loads no settings, hooks, MCP servers or agents from its copy of the project, since its worktree checks out none of what harnesses read them from (`.claude`, `.mcp.json`, `.kiro`, `.codex`, `.agents`, `.gemini`, at any depth, as a folder, a file or a link, matched after case folding and Unicode normalization, as macOS’s file systems match names). Since a task can ask the child to write such a file itself, its harness also starts with the project’s own settings off, by its own flag: Claude Code with `--setting-sources` of only the person’s own, or none when Isolated, and `--strict-mcp-config`; Kiro with `--workspace-trust untrusted`. Antigravity has no such flag, and loads a plugin’s rules and hooks from every folder it’s given, not only the one it starts in. So a child here of a host’s agent can’t run on Antigravity (the owner, 23 December 2026: “Refuse it”), and the refusal names the harnesses that can. Every other use of Antigravity is unchanged. Codex has no such flag: it loads a project’s config and hooks only for a project its person trusted, which a new worktree isn’t. So Codex is held by that default and a check, not by a flag (the owner, 23 December 2026: “Rely on it, checked”): at each start of a Codex child here by a host’s agent, Postbox reads only the trusted folders in the person’s Codex config (`$CODEX_HOME/config.toml`, `~/.codex` by default), and refuses the start, saying why, if one of them covers where children’s worktrees go, or if the config can’t be read. It never copies that config and never reads `auth.json`. It gives back no change to the folders and files named above, `.claude` and the rest, either: its close takes each back to the snapshot, so its branch carries them as they were, keeps the rest of its work, and its result names what was left out. Instruction files, such as `CLAUDE.md` or `AGENTS.md`, still load on every harness: they’re text the model reads, not settings, hooks or servers that run. A child on a host gets its parent’s saved rules file, which stays on the computer the parent’s folder is on or goes to a host, never to this computer.
7. **Names.** A cache’s path is built only from a 40- or 64-character hex id. A snapshot’s ref is named by its commit, and a branch’s by the child’s name, which is unique in its room. Postbox fetches into the exact ref the result names, moves only a ref it made, from the commit it last left it at, and never overwrites one that’s there.

**The bytes move in chunks over the daemon link** ([remote-hosts.md](remote-hosts.md), “Postbox and the daemon”). A link is one ordered pipe, and a running turn’s words share it.
- **One chunk of 256 KiB is in flight per link,** both ways together, whatever moves: a bundle out, a bundle back, and later a review’s files ([review-media.md](review-media.md), “From a remote host”). At 20 Mbit/s a chunk holds a turn’s words up for 0.14 s (*calculated*); a whole bundle in one 16 MiB line would for 9, and a project’s history is often larger than a line can be.
- **Transfers take turns a chunk at a time,** in the order they ask, so a picture for a review waits for one chunk of a bundle, not the whole bundle.
- **One chunk at a time caps the speed:** each chunk takes the time to send it and a round trip, so at 20 Mbit/s and 200 ms, about 0.34 s a chunk, a 2 GiB history takes about 47 minutes (*calculated*). Nearby hosts are far faster. More chunks in flight when nothing else waits is in “When to revisit”.
- **To a host,** Postbox sends `file-put { transfer, offset, size, sha256, base64 }`, and the daemon answers `file-took { transfer, offset, next }` once the chunk is written. A put at the wrong offset writes nothing and answers where it stands, so a dropped link goes on from there.
- **From a host,** Postbox asks `file-read { transfer, offset }` of a file the daemon recorded, and gets `file-chunk` or `file-gone`, as review-media.md planned it. `file-end` drops the daemon’s copy.
- **A transfer is named only by its id,** never a path Postbox names.
- **Nothing waits on a total time.** A transfer is held to progress while its host is connected, as an upload is, and one cut by a dropped link goes on when the link is back.
- **An older daemon refuses the new messages,** and the start says to update Postbox on that host.

**A child that stays, and the files it leaves** ([#2594](https://github.com/HJeon139/postbox/issues/2594)). A child on another computer that stays for more than one task would send its branch back at each result, as at its end. Until that’s built, such a child can’t be made a room agent: Make room agent refuses it and says why. The files it leaves that git ignores are kept on the computer it worked on, under that computer’s `children/kept/<name>`, and the result names the computer and the folder.

**What this gives up.**
- The project’s whole history goes to the host the first time, with whatever it ever held, a secret deleted later included. It’s the person’s own host, reached with their own `ssh`, which already holds the agents’ work there.
- A new file git doesn’t ignore goes too, such as a `.env` with no ignore rule, as it does into any child’s branch (“Its files”).
- Between two hosts all of it passes through this computer, and is deleted here once the other end has it.
- **A host’s agent can run work on this computer** (the owner, 23 December 2026: “Allow it”). A child it starts here has only the grants Postbox records for that agent on this computer, and none from the host’s files. There’s no switch per host.
- **Codex’s check reads one config.** Before a Codex child here works in a host’s copy, Postbox looks for that copy among the projects trusted in the person’s own Codex config (`config.toml` in Codex’s home). A system-wide or managed Codex config could trust it too, and Postbox doesn’t read those.
- **The project code a host sends runs here with the child’s grants:** what the child runs, such as an install script, a build file or a test, is the host’s copy. The grants limit what the child may run, not what that code does once it runs.
- A large first send takes as long as the link does. The child’s start answers at once, and its first turn waits for its folder.
- A project whose history bundles to more than 4 GiB can’t go to another computer: the start says so.
- Ignored files don’t go, as in any worktree, so a child there installs its own dependencies.

### A long command

A Claude Code agent on this computer is woken when a command it left running ends (`background-processes.md`). On Codex, Kiro and Antigravity nothing wakes it, so an agent waited in its turn, and every message to it waited too. Since 16 December 2026 each turn of theirs says to give a command that may take more than a minute to a child, with `here: true` and `model: "small"`. The child waits for it in the foreground, in the thread of its parent’s message, and its result wakes the parent, which is free meanwhile.

- **In its parent’s folder,** since a test run or a build needs the installed packages, which a worktree lacks.
- **An Antigravity child starts in a folder of its own,** with its parent’s folder added. Antigravity runs one turn at a time in the folder it starts in, so in its parent’s it would keep its parent waiting, which is what it’s there to prevent. That folder goes when it leaves, unless it holds a file: the child’s commands start there, so one it meant for its parent’s folder can land in it. Then the folder stays, and the result names it.
- **Claude Code agents keep their background commands.** A child costs a first turn of its own, about 41,000 tokens, most of them cached.
- **Not told:** a child, which is the one that waits, and an agent whose shell is off.

Whether agents do it is their choice, so only a run with real agents shows it: the `longcheck` scenario, on each harness.

## What a child leaves, and a child that stays

**Where it stands** (23 December 2026): designed for [#2594](https://github.com/HJeon139/postbox/issues/2594). Telling the child at start and keeping its ignored files are built ([#2599](https://github.com/HJeon139/postbox/pull/2599)), and so are a child that stays, making a staying child a room agent, and moving agents in the list’s nesting (“Nesting in the Agents list”).

**Why.** In one room, three helpers’ outputs were lost, and the team learned to brief every helper to write outside its worktree and to read inputs by absolute path into its starter’s folder (#2594). Reading the code, that loss is narrower than it looked, and has two causes:
- **What git doesn’t ignore isn’t lost.** At its end everything else it left is committed to its branch (`closePlace`, `server/remote/host/child-place.mjs`, `git add -A`), and the result names the files and the command that applies them.
- **What git ignores is lost.** A report in an ignored scratch folder, a screenshot, a log: `git add -A` passes it over, and the worktree goes with it. The child isn’t told.
- **An ignored input is out of reach.** The snapshot holds what git doesn’t ignore (“Its files”), so a draft in the starter’s ignored scratch folder isn’t in the copy, and the path the task gives for it is rewritten into the copy (`inPlace`, `server/child-worktree.mjs`), where nothing is.

### Telling it at start

Its brief says what happens to its files, where it already says its folder is its own copy: what it leaves is committed to its branch for its starter; what git ignores isn’t, and Postbox keeps those in a folder it names in the result; a file for the room, such as a report or a figure, it publishes as an asset with `write_asset`, which every agent and the person can read. One sentence in the brief, which the child reads once: no tool, no extra turn.

### Keeping what git ignores

As it closes, before its worktree goes, the files it left that git ignores are moved to a folder beside the worktrees, `children/kept/<its worktree’s name>`, and the result names the folder and the first files, as it names those on its branch. This is what an Antigravity child’s start folder does already (“A long command”): a folder that holds a file stays, and its parent is told where.
- **A file its starter’s folder has the same of is left out:** the same size, and the same time or, up to 64 KiB, the same bytes, such as the copy of the folder’s saved rules. One that differs is kept.
- **A child on another computer than its starter has no starter’s folder beside it:** its worktree comes from a cache, which holds no ignored file, so all it leaves is its own and is kept, but for the copies of its starter’s saved rules Postbox wrote as it opened: `.claude/settings.local.json` at its worktree’s top and in its folder, edited or not. A file of that name anywhere else is its own, and kept. Its kept folder is on the computer it worked on, which its starter is told, and its conversation’s record names that host for the delete.
- **`node_modules` is left out at any depth,** as the agents’ worktree sweep leaves it: installed packages are no one’s work, and a copy would keep that size for nothing.
- **A folder its starter lacks moves whole, in one rename,** unless it holds a `node_modules`, or, for a child on another computer, one of those rules copies. A folder with no file in it, such as the one Postbox makes for a child’s folder that git ignores, isn’t kept. Any other is read an entry at a time, 16 compared at once: 50,000 new files in a folder the starter also has took 2.8 s, with the event loop held at most 23 ms, where comparing all at once took 5.3 s, 229 ms and 669 MB (the review of #2599).
- **No link is followed out of its worktree.** A link of the child’s is moved as a link. Its starter’s folder is read through its links, since a scratch folder there may be one.
- **It runs where the worktree is,** in `closePlace`, so on a host the daemon keeps them on the host, and the result names the host’s folder; Postbox checks it’s the one beside that child’s worktree.
- **Nobody is asked.** The starter reads where they are with the result and copies what it wants; a card would wait on the person for what only an agent can judge. An agent that wants a file in the room’s assets publishes it, as the child was told to.
- **A keep that fails stays where it is:** the worktree stays with what wasn’t moved, and the result says why and where those that were moved are. A kept folder that’s there already, or under a link, is refused before anything moves.
- **An older daemon refuses the ask to clear them,** as one from before any new `do` refuses it, in words that start `place.`. Postbox reads that at once as an older Postbox, without waiting out the ask, and those kept folders stay on that host.
- **They’re kept as long as the conversation:** its deletion removes them, here and on each host its record names, and a start here clears those of conversations already gone (disk.md, “What a temporary agent leaves”).

### An ignored input

A path in the task that isn’t in the copy, because git ignores it, stays the starter’s, which the child may read (“It reads its parent’s folder”), and isn’t rewritten into the copy. That holds for any folder the starter names, so `start_agent` needs no list of extra paths to carry in. It waits for [#2597](https://github.com/HJeon139/postbox/pull/2597), which changes how a worktree is opened on a host: whether a path is in the copy is known only where the copy is.

### A child that stays

**Decided** by the owner on 23 December 2026 (#2594): a child may stay after its result, Postbox ends one idle for a day, and the person can make one a room agent, keeping its session (“Nesting in the Agents list”). **Why:** a reviewer that spent a long task reading guides, designs and code could answer follow-ups from what it knew, and leaving lost all of it (#2594).

**Decided** by the owner on 25 December 2026 (#2594): a stop of its starter leaves it in the room, since “removing them on a stop is confusing”: Stop stops work, and makes no agent leave the list. The room cleans up by steering: its starter keeps it only while it has a planned further use for it, and ends it otherwise. A temporary starter isn’t held by one that has given its result (“Don’t hold it”): it finishes, and the staying one leaves with it.

`start_agent { stay: true }` keeps a child after its result, with its session and worktree, for whoever @-mentions it (`server/child-stay.mjs`).

```mermaid
stateDiagram-v2
  [*] --> working: start_agent with stay
  working --> idle: its result, which wakes its starter once
  idle --> working: an @-mention
  idle --> closed: stop_agent, End or Remove, its starter leaving, or a day with no turn
  working --> idle: its turn ends, or it or its starter is stopped
  working --> closed: stop_agent or Remove, or its starter leaving
  closed --> [*]: what it leaves is kept, as for any child
```

- **Its result reaches its starter as any child’s does,** once, and its line says it finished and stays for questions. Its worktree stays, so its branch and the command that applies it come when it leaves; until then its starter can read its folder, unless it works on another computer, which its result names.
- **Anyone in the room wakes it,** with an @-mention, as any child is reached (decision 2), since a mention always wakes its agent (the owner, 26 November 2026). Its reply goes to whoever asked, as any agent’s does: its starter hears no more of it.
- **It leaves when its starter calls `stop_agent`, the person ends it while it’s idle or removes it, its starter leaves, or it has had no turn for a day** (the owner, 23 December 2026). A stop of its starter, the person’s or the run clock’s, stops its turn if it has one, and leaves it in the room with its session (the owner, 25 December 2026): removing it on a stop is confusing. Stop on one of its later turns stops that turn, not the agent, as for any agent. While it’s idle its row’s button says End, since that’s what it does, and End is the only Stop that ends it: the Stop in the Members list’s Select bar and `/stop` have no turn of its to stop, so they leave it in the room, and End ends nothing while a stopped turn of its is still exiting. A Stop under the pointer or the keyboard’s focus stays Stop as its turn ends, in its place, and its press stops only the turn it showed, so nothing ends an agent the person didn’t see End on. End by keyboard moves the focus to its starter’s row, since its own goes: to the row, not its name, so a held or second Enter opens no persona sheet. A click’s End moves no focus, and neither does an End that had nothing to end. A day with no turn ends it, its line says so, and its starter reads why at its next turn. The day starts again at the end of any of its turns, one that failed or was stopped included. A close after its result wakes its starter only when it left work on its branch, since the result already did. Removing its starter ends it, and tells nobody.
- **Its starter keeps it only while it has a planned further use for it** (the owner, 25 December 2026). `stay`’s text, the start’s answer and its result say so, and to end it with `stop_agent` otherwise. A stop of the starter that leaves staying agents in place names them at its next turn, once: keep each only with a planned use, and end the rest. Nothing else asks, and no card, setting or timer does it beyond the idle day. That line is 44 tokens, read only by a stopped agent that has a staying one. The start’s answer adds 22 tokens and the result 15, or 20 for a temporary starter, only for a staying agent. `stay`’s own text, which every agent with `start_agent` reads, is 31 tokens, 9 of them its “Set it only with a planned further use” (measured with tiktoken’s `o200k_base`).
- **It keeps what it was started with, and its starter switches by starting another** (the owner, 25 December 2026: it can keep, “but it can also choose to switch if needed”). A staying agent runs on the harness, model and effort it was started with, picked or named. No tool an agent has changes a running agent’s model, and the person’s settings aren’t the agents’ to change. So the start’s answer and its result say: if a later task needs another harness, model or effort, end it with stop_agent and start one that fits. That start names the model, or the picker picks it again from the new task. It adds about 25 tokens to each, only for a staying agent, and no control: the switch is the starter’s choice, made with tools it has.
- **A temporary starter isn’t held by one that has given its result** (the owner, 25 December 2026). It finishes when its own task is done, its result going up as usual, and the staying one leaves with it: its close sends its branch, the command that applies it and any kept folder to its leaving starter, and what its starter leaves unread goes to the agent above (`server/unread-left.mjs`). One still on its first task holds its starter, as any child does. The brief, the start’s answer and the result tell a temporary starter that it stays only until the starter leaves. One that stays holds its temporary starter only through an answer it’s on: a turn running, or a message waiting that starts one, which a notice doesn’t. Its idle day ends past a notice waiting too.
- **An idle one doesn’t count against the cap on children at once,** which counts first turns only (“A cap on children at once”).
- **It gets catch-up and compaction as any agent,** since it’s a session like theirs (`server/catch-up.mjs` reads the session, not whether it’s a child).
- **Its row stays under its starter,** with “Idle since” and the time, so idle children don’t pile up unseen (#228).
- **Only a task of the agent’s own stays.** `stay` with `tasks`, or with a `message` handed over, is refused: a batch’s one result, and an answer that goes to who wrote, both assume the child is gone.
- **The idle end survives a restart:** when it went idle is stored on its record, and the start sets the end again from it.

## Nesting in the Agents list

**Built** (23 December 2026, #2594), as the owner decided that day: the person moves agents in a room’s list, by dragging a row or from Select’s bar, the same moves by keyboard (`app/js/agent-nesting.mjs`, `app/js/member-select.mjs`, `server/agent-nesting.mjs`).

**Where, since 24 December 2026** ([#2687](https://github.com/HJeon139/postbox/issues/2687)): in the room’s Members list, in the main menu’s form for the room, and nowhere else. Both began in the sidebar’s Agents section, a day earlier. The owner, watching a running room: “this select menu should only be in the room member menu. the pane should be read only”, and of the drag, “dragging in the menu. not in the side pane.” It is the rule of #1735 again, that a control is applied in one place. The Agents section shows where each agent is, indented under the one it’s under, and moves none. Of the controls that were in question it keeps two, each the owner’s choice that day: a temporary agent’s own Stop on its row, the one quick way to stop one, and the button in its heading that opens the Members list.

```mermaid
stateDiagram-v2
  state "a room agent, at the top" as top
  state "a room agent, nested under another" as nested
  state "a temporary agent, under its starter" as temp
  top --> nested: dropped on another agent, or Nest under…
  nested --> top: dropped in the zone under the list, or Nest under… › The top of the list
  nested --> nested: dropped on another agent
  temp --> top: dropped in the zone under the list, or Make room agent
```

- **A room agent nested under another is grouped there, and that agent’s Stop is a Stop on it too,** and on any nested under it in turn. Nothing else changes: it never ends, leaves or is removed with that agent, and its replies go where they went (the owner, 23 December 2026). The Stop reaches it only once the person’s own Stop stops something: not for an answer about a turn that has ended since, and not while Stop still asks what to do with background jobs, whose answer then goes to the nested agents too. It’s the session’s `under`, so it holds in that room only.
- **A temporary agent made a room agent keeps its session, its worktree as its folder, and its branch,** at any time, at work or idle (the owner, 23 December 2026). It no longer leaves when its task ends, and no result comes: its starter is told in its next turn, and @-mentions it as any teammate. Its brief changes from a temporary agent’s, one task whose last words reach its starter, to a room agent’s, which names its folder and branch and says nothing commits them for it now. Its description says who started it rather than whom it works for. Its rules stay: its folder is still its own copy, and its starter’s folder is still its starter’s. Five are refused, each with why, since its starter or its place waits on it as it is: one waiting for a place on its computer, one of several started together, one answering a message for its starter, one working in a copy on another computer than its starter’s, whose branch comes back only when it leaves, and one working here in a copy of a host’s project, whose setup its harness is kept from loading.
- **Refused drops say why, and move nothing:** a room agent onto a temporary agent, which leaves the room and would take it along (the owner, 23 December 2026); onto itself, or an agent nested under it; and a temporary agent onto another agent, since it stays under the one that started it. The page refuses with the server’s words while the drag is over the row, and the reason stays under the list after the drop.
- **Nothing moves under the pointer.** The zone a drag shows, and its hint, are under the Members list’s rows, not above them. No grip marks a row: the owner asked for none (23 December 2026). An agent’s row drags as it is, a person’s doesn’t, and Select’s bar is the way by keyboard. The hint says what a drop on the row under the pointer would do; a row over itself says nothing, and only a refused drop that lands leaves its reason in view. After a move the list is drawn again, each agent after the one it’s under, a step in, and its row says “agent, under @indexer”.
- **Select,** in the Members list’s bar, turns on a box on each agent’s row: a click or Space checks it, and Shift-click a run. The list is then a listbox that takes several, each checked row its selected option, so a screen reader hears what is checked; the arrow keys move through the rows and check nothing. A person’s row has no box, since a person is in every room. The bar becomes the count, Stop, Remove and More, whose menu has Nest under… and Make room agent (the owner’s choice of 23 December 2026, over a bar of five buttons), and Done, which ends it with nothing checked. Each is off, and says why, while no agent is checked. Remove goes through the room’s own confirm, once for each agent, and is off while it would leave the room no agent of its own. A Stop that asks what to do with an agent’s background jobs asks in the room, so the menu closes and goes there.

## What changes in intent.md

Each needs the owner’s yes, and lands with step 1:

| Where | Today | Proposed |
|---|---|---|
| The Agents section’s row, with the model and effort | “ring, name, state, model and effort, and open asks” | The compact row above |
| Purpose, and the row “One session per persona per conversation” | “an agent never has a second copy of itself in a conversation” | Stays true of personas. Added: an agent can start temporary agents, each with a name, a task and a worktree of its own, shown under it |
| Principle 7 | “Agents never fork themselves” | Stays. A child starts from its task, not from its parent’s memory |
| “Any agent may propose a teammate, but only your click creates one” | Covers every new agent | Covers personas. A temporary agent needs no click, since it can do no more than its parent |
| “the only way it wakes another” (@-mentions) | Lists the exceptions | Adds one: a child’s end wakes its parent |
| “the only way it wakes another” (@-mentions), since 17 December 2026 | “the end of a temporary agent, which wakes the agent that started it” | “the end of a temporary agent, or of the last of several started together” |
| “Stop ends this agent’s turn and its subagents” | Subagents inside its process | Its children too |

The guide’s “only the person adds agents” changes with them (`server/adapters/guide.mjs`).

## What it rests on, and breaks

**It rests on** what each session has already: an inbox addressed by session, turns on any harness or host, a Stop, permission cards, and threads under a conversation that go when it’s deleted.

**It breaks one assumption in many places:** that a room’s agents are its members, one per persona. Wakes, replies that go back, reviews, the room list and the mention menu each look an agent up by persona or handle among the members (`server/side-threads.mjs`, `server/mention-entries.mjs`, `server/reply-back.mjs`, `server/review-turns.mjs`, `Sessions.roomOf`, `app/js/mention-menu.mjs`). A child is a member with a handle and a persona record of its own, so each of them finds the right one, and the rule of one session per persona holds.

## The order

Each step is a change of its own that leaves every agent working.

1. **A child on this computer, same harness,** for Claude Code: the tool, the name, the worktree from a snapshot, the result, closing, the levels, Stop, the compact rows and the intent.md changes. Agents can use it, and nothing is redirected. **Built.**
2. **Steering to a child** (“Steering an agent to a child, not a subagent”). **Built.** It took the place of a redirect.
3. **Any harness:** a parent on each of the four, a child on each of the four, each checked against its real CLI first. **Built.**
4. **Hosts.** A child runs where its parent does (“On a host”). **Built.**
5. **Another computer** (“On another computer”, [#2592](https://github.com/HJeon139/postbox/issues/2592)), in four pull requests: the bytes in chunks over the daemon link; the folder and the branch as git bundles; `start_agent { computer }`; and real runs from this computer to a host and back, and from a host to this computer, on Claude, GPT and Gemini.

**Done when,** for each harness as a parent:
- a message to an agent whose child is working starts a turn at once;
- every end of a child reaches its parent once: a result, a failure, a crash, a Stop, a quota, a restart;
- two children that edit the same file at once each keep their own change;
- a child is refused what its parent is refused, after a change to the parent too;
- a mention of a closed child tells its author whom to ask;
- a child is out of the Agents section, the room list and the mention menu once its task is done;
- a fourth level is refused;
- a run with real agents uses children for work it would have given subagents, and finishes;
- for step 5: a child started on a host from this computer, and one started here from a host, each get their parent’s folder and give back a branch the result’s command applies; every bundle received is refused when it holds anything but the ref named or fails git’s checks; and a host away for longer than 5 minutes loses no branch.

## Not in it

- A child kept for good. One that stays for more tasks is [#2594](https://github.com/HJeon139/postbox/issues/2594)’s, which the owner approved.
- Merging a child’s branch for its parent.

## When to revisit

- A child costs so much more to start than a subagent that small searches get worse. Then those stay inside the harness.
- Rooms fill with children nobody follows, which is #228 again.
- A harness gives its subagents an inbox and a lifetime of their own that Postbox can drive.
- Moving a child’s folder to a distant host is too slow with one chunk in flight. Then more chunks go at once while nothing else waits on the link.
- Antigravity gets a flag to leave a project’s own setup unloaded. Then a host’s agent may start an Antigravity child on this computer.
