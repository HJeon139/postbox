# #1975, slice 2: a Claude Code process that outlives its turn

Part of [#1975](https://github.com/HJeon139/postbox/issues/1975)’s first step (`designs/architecture/background-processes.md`, “The first step”), the second item of its order: “A turn ends at its `result`, and the process lives on”. It builds the seam that `delivery-routes.md`, “Model turns and a live backend execution (A′)”, proposes, and settles that section’s caller inventory against `main` `904e16b5a`. Slice 1 is #2128, and slice 2’s first part, holding stdin past a result under Postbox’s own limit, is #2158.

**Where it stands** (9 December 2026): part 1 is #2160; part 2a is being built. The rules are `background-processes.md`’s; this note says where each goes in the code, what every reader of the live-turn map does between turns, and in what order it lands.

## What changes

Today a turn and its process are one thing. `Running.turns` (`server/running.mjs:18`) holds the session’s live turn from its start until its process exits, and every question about the agent goes through it: is it busy, which process does Stop reach, which token may call a tool, which turn does an item belong to.

After this change they come apart. A turn ends at its `result`. Its process can live on, running the agent’s background work or waiting on a `/loop` wakeup, with nothing in `Running.turns`. The next message is written into that process as a new turn, when the process could take it.

```mermaid
stateDiagram-v2
  [*] --> InTurn: spawn, with the turn’s message
  InTurn --> Idle: result, with work listed or a wakeup pending
  InTurn --> Closing: result, nothing listed, no wakeup pending
  Idle --> Writing: a message is written
  Writing --> InTurn: its replay, or an init
  Idle --> InTurn: init (a turn the CLI starts itself)
  Idle --> Held: init while a Postbox turn holds the agent (#2791)
  Held --> InTurn: that turn ends, and the held turn is read
  Held --> Held: a queued message’s turn starts before the held turn is read, and it waits for that turn’s end too
  Idle --> Closing: a result after which nothing is listed and no wakeup is pending
  Closing --> [*]: exit
  InTurn --> Retiring: Stop, Retry, removal, the limit, a store outage, shutdown, a confirmed narrowing save (#2156)
  Idle --> Retiring: the same
  Writing --> Retiring: the same
  Held --> Retiring: the same
  Retiring --> [*]: exit
```

## The execution

A new record, kept beside the turns in `Running`, as `Running.executions`: sessionId → the session’s live process. Only a backend whose capabilities say `liveProcess`, for a turn on this computer, has one: Claude Code (`CLAUDE_CODE_CAPABILITIES`).

- **`token`:** minted when the process spawns, with `randomUUID` as `main` mints a turn’s (`turn-run.mjs:217`), and compared with `sameToken()`. Each turn in the process holds the same token, as `turn.token`. It sits in the CLI’s argv, visible to `ps` for the whole life of the process, which can now be long; that’s no wider than `main`, where it’s visible for the turn’s life.
- **`state`:** `in-turn`, `idle`, `writing` or `retiring`, as in the diagram. The adapter’s stream moves the first three; Postbox’s decision to end the process sets `retiring`.
- **`args`:** the arguments the process started with (`runArgs`, `server/adapters/claude-code-args.mjs`), for the admission rule below.
- **`allowOnce`:** whether the first turn carried allow-once rules. Such a process takes no new message: its CLI’s own continuation turns for that turn’s work run in it, as on `main`, and a new message waits for it to exit. This follows from the admission rule below and needs no decision; a narrowing save asks first, as #2156 designs.
- **`control`:** what reaches it: `stop(choice)` with the person’s jobs choice, `stopJob(job)` for one job, and `write(message)`.
- **`exited`:** the process’s lifetime promise, as `turn.exited` is today.

**Retiring is decided, not waited for.** Wherever Postbox decides to end the process (Stop, Retry, the agent’s removal, the limit, a store outage that stops its turn, and shutdown), it sets `retiring` in the same call, before anything awaits. A narrowed grant joins the list once the person confirms it: a narrowing save asks first, as #2156 designs, and `retiring` is set in the confirm’s call. From then `callerOf` refuses the token, as `main` refuses a stopped turn’s from the moment Stop removes it (`turn-stop.mjs:95`, #126). The exit only removes the record. A crash has no decision: the exit removes it at once. A turn written into the process reaches it with its Stop from the moment it joins, while its message is still made and its review’s pictures read, not only from the write: the process ends with the jobs the person keeps, and the write never happens (`stopUntilWritten`, `server/live-admit.mjs`, #2819).

`Running` keeps its invariants and gains two:
- At most one execution per session.
- No turn starts in a retiring execution, and no new process spawns for the session while it is retiring, as no turn starts today while a stopped one is exiting, up to the same bound: the Stop watchdog (`watchExit`, `server/turn-stop.mjs`) starts the next turn 15 s after a Stop whose process hasn’t exited. When it does, it drops the retiring record first, so the next process opens one of its own. The old token stays no one’s, since no record holds it, and the late exit compares the record and leaves the new one alone.

**The agent’s removal** waits for its stopped turn’s exit (`Running.afterExit`), and for its live process’s exit too, which a Stop of the idle process starts.

**Other backends** (Kiro, Codex, Antigravity, and every host turn) have no execution. Their turns keep `deliver()` and the token `turn-run.mjs` mints for each turn, which Stop revokes by removing the turn, as today. `turn-run.mjs` takes the execution’s token when the turn starts in an execution, and mints its own otherwise: one place decides.

## The adapter’s side

`delivery-routes.md` proposes an optional `openExecution(ctx)` beside `deliver()`. As built in part 2a (`server/live-process.mjs` and `server/adapters/claude-live.mjs` are 2a’s, in neither `main` nor #2160), `deliver()` stays, and the runtime gives the adapter its hooks in the turn’s context instead, as `ctx.live`, when the turn has an execution (`server/live-process.mjs`): `outlives()`, `open()` for a turn the CLI starts itself, `control()`, `retire()` and `exited()`. No other adapter changes, and an adapter given no `ctx.live` behaves as on `main`.

- **`deliver()`** resolves at the first turn’s `result` if the process runs on past it (stdin still open), and at the exit otherwise, as now. From then the adapter’s router (`server/adapters/claude-live.mjs`) gives each turn the CLI starts itself a mapper of its own, from its `init`, and ends it at its own `result`; one whose `init` comes while a Postbox turn still holds the agent gets it once that turn ends, and is read from its `init` then (#2791; designs/architecture/background-processes.md, “What the room shows of a turn the CLI starts itself”).
- **The stream** is read in order by that one router, which reads each event as it comes, so none is missed.
- **The close rule and the limit** stay in `server/adapters/claude-stdin.mjs` (#2158). The limit, at its end, sets `retiring` (2a); its jobs are recorded as stopped at the exit, as any process’s are (`settleJobs`), and the agent is woken once with part 4’s wakes (“When it runs out”).
- **One settle function, keyed by turn id** (“One owner settles each turn, once”), settles a turn at its `result`, or at an exit with that turn still open, by #2098’s missing-result classification. An exit with no turn open settles nothing.

## Which message enters a live process

A message to a session whose execution is idle enters it only if a process started for that message now would be the same process:
- it isn’t retiring;
- it has no allow-once rules;
- its environment lets a turn end with no text only after tools the message’s turn may end on too (#2519, `quietTools` in `server/adapters/claude-code-args.mjs`): a user’s turn never enters a no-reply lint turn’s process, where it could end after `define_term` with no reply. A lint turn enters a process another turn started, and may be re-prompted for a line there, as before #2519, rather than wait for that process’s background work;
- it isn’t a slash command, whose turn (`turn.slash`) the CLI runs as the prompt of a process of its own;
- the message’s turn runs in the process’s own Claude Code session: a turn that would fork (a topic thread’s first turn, `--fork-session`) or resume another session waits;
- and the arguments `runArgs` builds for the message now, with the execution’s token in its MCP URL, equal the execution’s `args`, leaving out the session flags when they name the process’s own session: `--session-id <id>` at the start and `--resume <id>` after it describe the same process, not a grant (`claude-code-args.mjs:44–47`).

Otherwise the message waits, as it waits behind a running turn today, and starts a new process once the execution exits. That one rule covers a model, effort or mode change (“waits for the process to drain”), a narrowed grant, and allow-once rules, with no drain machinery of its own. The exception is a message kept out only by a job’s report, owed or being given, or by a turn the CLI started while a Postbox turn held the agent, which waits to be read (#2791): it enters once the report has come (`letHeldIn`, `server/live-process.mjs`), and what waits behind it follows in the order sent, up to the first that still can’t enter (#2790). A narrowing save asks first, as #2156 designs (the owner’s decision of 10 December 2026, UTC). Once the person confirms, the process ends as Stop ends it, and the next message starts a new process with the narrowed grant.

**A changed guide waits for the exit too** (proposed in review, and decided by the owner on 10 December 2026 UTC: a changed guide waits for the exit, rather than going in the message). `--append-system-prompt` holds the guide (`agentGuide`, `server/adapters/guide.mjs`): the persona’s handle, role and instructions and Postbox’s fixed text. What changes during a room goes in each message (`turnFacts`), so the guide changes only when the person edits the persona, and waiting can never leave an old instruction in force.

While a message waits for a drain, the agent’s facts say “New model from the next process, after its running work”, and `modelDiffers` (`shared/agent-facts.mjs`) raises no “not the model you set” for it (#2119).

## Who may call a tool

`server/mcp.mjs` asks one function, `callerOf(rt, sessionId, token)` in a new `server/mcp-caller.mjs`, which this note puts under the security review the design asks for:

- **The session’s running turn holds the token:** the call runs as it does today, with that turn.
- **The session’s execution holds it, between turns, and isn’t retiring:** a read (`READ_TOOLS`, `server/tool-gate.mjs`) runs. A write lands in the process’s background period, or is refused with why, as background-processes.md, “Writes between turns”, settles (#2146; `server/background-period.mjs`). Until #2146, every write was refused with “Postbox shows this in your next turn; the job’s end wakes you”. `permission_prompt` is asked, for a background subagent’s call only (changed on 15 December 2026, #1614): this said the CLI asks only within a turn, but 2.1.339 asks whenever a subagent needs it, and each was refused with nobody asked. The prompt is checked as a turn’s is (`server/prompt-claim.mjs`): the process’s stream showed the call, it waits for its result, its name and input match, and it’s asked once. So the turns of one process share the record of its calls, and the last of them stands for it between turns (`server/prompt-asker.mjs`). Its card goes in that turn’s thread and waits as long as the process runs, through any turn that begins and ends meanwhile; a Stop or the process’s end expires it. The agent’s own card still goes with its turn. This function decides only whose the call is: which writes run between turns, and where they land, is `server/background-period.mjs`’s rule, asked from `server/mcp.mjs`.
- **Anything else,** a retiring execution’s token included: refused, as a call from an ended turn is today.
- **A call whose turn ended while Postbox read its files** (or waited to learn which agent made it) is refused when it would run, read or write, though the process’s next turn holds the same token and so passes `callerOf`: it would run with the ended turn’s tools, changing that turn and its thread during the next (#2780, `refusedLate` in `server/mcp.mjs`).

`offered` (`mcp.mjs:116`) asks the same function for `bring_to_conversation`.

**Two consequences of a token per process,** both accepted:
- **A call that races its turn’s `init`.** A turn the CLI starts itself opens when Postbox reads its `init`. A tool call it makes before Postbox has read that line is refused as between turns, and the CLI reports the refusal to the model, which can call again.
- **A background subagent’s write during a later turn** lands in that turn, in its thread: the token is the process’s, and Postbox can’t tell which context in the process made a call. On `main` a subagent’s write lands in the turn that started it, which is the same turn there. Between turns it’s refused.

`delivery-routes.md`’s `mcp.mjs` row said “never an execution-wide reusable token”. It changes with this note, to “a token per live process, held by each turn in it and refused from the decision to end it”.

## Every reader of the live-turn map, between turns

Read against `main` `904e16b5a`. **Direct:** 70 lines, 61 through `rt.turns` (the getter at `runtime.mjs:295`, three of them spelled `rt.turns?.` or `[...rt.turns]`) and 9 inside `running.mjs`. **Through `Running`’s methods** (`turnOf`, `busy`, `all`, `turnFor`, `midTurn`, `exitOf`): 20 more. Nine lines are other maps named `turns` (`relay.turns` in `remote/host/relay.mjs`, a local map in `work-archive.mjs`, and `g.turns` in `app/js/work-hosts.mjs:42`/`71`/`73`) and don’t change. Between turns `rt.turns` has no entry, so each reader keeps its meaning only if what it asks is about the model’s turn. The table says what each kind does.

| Kind | Sites | Between turns |
|---|---|---|
| **The running turn’s identity:** its id, thread, token, words, pending or summary | `agents-running.mjs` (a shell call the turn holds, and what the turn was told of, #2648), `ask-again.mjs:12`, `ask-question.mjs:177`/`231`, `newer-waiting.mjs:75`, `card-needs.mjs:99`/`194`, `claude-mirror.mjs:110`, `job-records.mjs:130`, `mcp.mjs:82`/`139`, `prompt-asker.mjs` (for the permission cards and `prompt-claim.mjs`), `running.mjs:38`/`111`, `share-back.mjs:17`/`110`, `side-threads.mjs:42`/`52`/`109`, `subagent-end.mjs:24`/`27`, `tool-ask.mjs:41`, `topic-open.mjs:130`, `view-app/consent.mjs:80`, `write-intent.mjs:210`/`235`/`248`/`254`; through `Running`: `app-hints.mjs:41`, `apps.mjs:65`, `block-unread.mjs:33`/`63`, `lint-delivery.mjs:97`, `mention-entries.mjs:23`/`29`, `net-fetch-line.mjs` (`noteFetch`), `person-mentions.mjs:66`, `review-comments.mjs:25`/`66`, `thread-summary.mjs:28`, `turn-run.mjs:121` | Unchanged: nothing is running, so they see none, as `delivery-routes.md` requires (“never an execution-wide id”). `mcp.mjs` goes through `callerOf`. `turnFor` (`mention-entries.mjs:23`, `person-mentions.mjs:66`) still finds a turn that has left, by `Running.left`, so a reply that turns final after its turn ends is still attributed. Two need more: `claude-mirror.mjs:110` skips the live process’s own transcript lines by its execution too, so a CLI-started turn isn’t imported twice; and `subagent-end.mjs:27` finds a background subagent through the execution, since one can end while no turn runs |
| **Busy, for admitting a message** | `agent-commands.mjs:21`, `message-queue.mjs:44`, `remote/turns-resume.mjs:91`/`118`/`138`/`146`, `running.mjs:52`, `turn-run.mjs:97`/`99`, `side-threads.mjs:122`; through `Running`: `delivery.mjs:169` (`Delivery.ready`, the admission), `run-clock.mjs:71`, `side-threads.mjs:93` | In 2a, a live execution keeps the session busy until it exits, so a message waits for the exit, held behind it as behind a stopped turn (`waitsBehind`), and nothing new enters an old process. In 2b, busy becomes “a model turn runs, or the execution is writing or retiring”: an idle execution isn’t busy, `Delivery.ready` lets the message through, and `turn-run.mjs`’s start writes it into the execution if “Which message enters a live process” admits it, and holds it otherwise. A slash command is refused only while a turn runs: `agent-commands.mjs:21` checks `rt.turns.has`, not `Running.busy`, with what the person reads today: to stop the agent or wait for it. Between turns it’s posted and its entry waits like any message: in 2a for the exit, since the session is busy; in 2b, the admission rule (“Which message enters a live process”) refuses a command’s turn into a live process, so its entry still waits for the exit, and the check at `agent-commands.mjs:21` doesn’t change. A host turn (`turns-resume.mjs`) is never resumed beside a live execution. The run clock starts only when the session isn’t busy. The chain ends (`side-threads.mjs:122`) only when no turn runs and no execution is in a turn |
| **Placement’s mid-turn port** | `runtime.mjs:154` (`midTurn`, which `remote/placement.mjs:166` reads) | An agent with a live execution isn’t moved to or from a host, as one with a turn running isn’t: `Running.midTurn` counts the execution (`delivery-routes.md`’s placement row) |
| **An outage’s sweep of queued input** | `store-outage.mjs:132` | It drops what live turns hold queued, as now. A message in *writing*, written but not yet replayed, has no acceptance mark: its entry goes back to `waiting`, as when the pipe closes before the replay (“When a message counts as delivered”) |
| **Process control:** Stop, jobs, the run clock, a store outage, erasing a conversation | `kept-jobs.mjs:76`, `run-clock.mjs:37`/`91`/`120`/`188`/`194`/`275`, `runtime.mjs:440`, `store-outage.mjs:39`/`220`, `turn-stop.mjs:80`/`223`, `thread-erase.mjs:22`, `live-admit.mjs` (`stopUntilWritten`); through `Running`: `remote/host-admin.mjs:121` | They reach the execution when no turn runs, and set `retiring` first. A job’s own Stop (`kept-jobs.mjs:76`) uses `execution.control.stopJob` and doesn’t retire it. The person’s Stop with no turn is the agent’s existing Stop, which the page offers while the session’s state is `tool`, as during #189’s wait on `main`: it stops the execution with their jobs choice, asking about running jobs as it does for a turn. That question names the process’s last turn, and its answer stops nothing once another turn has started in the process (`requestStop`, `server/turn-stop.mjs`, #2846). A process already retiring names no turn, so Stop asks nothing there. No control is added. The clock’s end and pause stop it too, and so does erasing its conversation (`thread-erase.mjs:22`), which today stops only a running turn. A store outage stops a turn as now, and stops an idle execution too, as Stop does: a turn the CLI started during the outage would reply into a store that a reload discards, so none opens while writes are closed (found in #2165’s review; `delivery-routes.md`’s “Outage while background-wait” had left it running). `host-admin.mjs` reads host turns only. A turn’s Stop before its write into the process (`stopUntilWritten`, #2819) acts only while that process is still the session’s live one: its exit removes the record, and its group ID may name another process by then. When a turn the CLI started waits to be read at the exit, the record stays until it has been (#2791), and the process’s Stops signal nothing meanwhile |
| **The ring and the agent’s state** | `card-needs.mjs:291`/`303`, `permissions-panel.mjs:122`/`125`, `wake-cards.mjs:105`, `job-records.mjs:111` | An idle execution with work listed or a `/loop` wakeup pending is `background-wait`. In 2a the session keeps state `tool` with `background`, as `main` shows a turn waiting on its job (#189): the ring reads “Waiting on background work”, so the agent reads as working, not free, while a message for it waits for the exit. From 2b, when a message can enter the idle process, the agent is free and the ring reads the background work, as `shared/agent-state.mjs` already does for a kept job. The permissions panel lists the execution’s mode too, since its process holds it. `job-records.mjs:111` holds running progress steps while the execution lists work or a wakeup is pending (#2154’s rule) |
| **The turn’s own lifecycle** | `running.mjs:83`/`85`/`94`/`100`/`101`, `store-outage.mjs:74` | A turn leaves `Running.turns` at its `result`; the execution stays until exit. `settleOrphanTurns` also leaves a session alone if its execution is live |
| **A backend lookup with a fallback** | `permission-prompt.mjs`, through `prompt-asker.mjs` | Between turns the process’s last turn says which backend asks; with no process, it falls back to the persona |
| **Every live turn** | `running.mjs:71`, `shutdown-turns.mjs:19` (`stopTurns`, the shutdown sweep); through `Running`: `lint-delivery.mjs:97` (by turn id, identity), `archive-runtime.mjs` (the turns kept hot) | Shutdown sets every execution retiring and stops it too, after the turns (“Shutdown and restart”), and waits for each to exit as it does for the turns. The work archive keeps a turn hot while a job it started still runs, kept or not, so a turn’s work isn’t archived while its job still writes |

A test fails if a new reader is added without a row (`tests/live-turn-readers.test.mjs`): it lists, by enclosing function, every read of `.turns` and `.executions` in any spelling (`.turns.has(`, `.turns?.has(`, `[...rt.turns]`, `for … of`, `Object.values(rt.running.executions)`, local aliases) and every call of `Running`’s readers or of a port that wraps one (`midTurn`), so a new one must say which kind it is (swapping one read for another of the same expression in the same function still passes).

## The order

Each one pull request:

1. **The execution and its token** (security review, #2160). `Running.executions` is added, the token moves to it, `retiring` is set at each decision to end a process, the Stop watchdog drops a retiring record, and `mcp.mjs` asks `callerOf`. With one turn per process, the execution lives exactly as long as the turn, so nothing changes in the room. Tests:
   - Stop a fake process that doesn’t exit, then any call carrying its token is refused, and so is one after a store outage;
   - the Stop watchdog gives up on a process that won’t exit: a message held behind the Stop gets its turn, and so does one sent after; the old token stays refused; the late exit leaves the new record alone;
   - a token is never reused across processes, and a host turn keeps its own;
   - between turns a read runs, a write is refused and a `permission_prompt` for a call nothing showed is denied, driven by a fake execution left idle.
2. **2a. A turn ends at its `result`, and the process lives on running its own work.** The adapter’s router and the runtime’s hooks, turns the CLI starts itself, the settle, the readers above, the limit’s end retiring the execution, Stop and shutdown reaching an idle process, the ring’s background-wait between turns, and the progress-step hold. A new message waits for the process to exit, so nothing new enters an old process. Tests through the normal turn path with recorded streams and a fake CLI that holds stdin open, and a browser spec of the ring between turns, plain and with the stream late.
3. **2b. Messages enter the live process.** The admission rule and writing a message into an idle execution, with its replay and acceptance mark; a narrowing save that asks first, as #2156 designs, and ends the process as Stop does once confirmed; the drain’s fact and the `modelDiffers` exemption. Each of #2156’s tests is here: a model change, an allow-once rule, unticking Shell, a removed allow rule or read folder. And the admission rule’s own: a second message to an unchanged idle process gets in, with `--resume` where the process started with `--session-id`; a changed grant waits; a changed instruction waits; and a topic thread’s first turn, which forks, waits. The owner decided that a changed guide waits for the exit (“A changed guide waits for the exit too”); for a narrowed grant, that a narrowing save asks first, as #2156 designs. #2156’s tests for it run here too: confirming stops the jobs; canceling keeps the setting and the process; and a narrowing with no running work shows no confirm.
4. **The wakes after a shutdown or crash** (“Shutdown and restart”), and the limit’s wake. It merges in the same batch as 2a, stacked on it: with 2a alone, a restart would stop an idle agent’s jobs with no wake.

## Not here

- Writes between turns (#2146, #2154’s design): `callerOf` refuses them until that lands.
- A message during a turn (`background-processes.md`’s third item), and any host or other backend.
