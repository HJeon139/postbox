# #1975, slice 2: a Claude Code process that outlives its turn

Part of [#1975](https://github.com/HJeon139/postbox/issues/1975)’s first step (`designs/architecture/background-processes.md`, “The first step”), the second item of its order: “A turn ends at its `result`, and the process lives on”. It builds the seam that `delivery-routes.md`, “Model turns and a live backend execution (A′)”, proposes, and settles that section’s caller inventory against `main` `b26667c18`. Slice 1 is #2128, and slice 2’s first part, holding stdin past a result under Postbox’s own limit, is #2158.

**Where it stands** (9 December 2026): a proposal, for review before any code. The rules are `background-processes.md`’s; this note says where each goes in the code, what every reader of the live-turn map does between turns, and in what order it lands. Revised after review: a token is refused from the moment Postbox decides to end its process, and a message enters a live process only if that process could have been started for it.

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
  Idle --> Closing: a result after which nothing is listed and no wakeup is pending
  Closing --> [*]: exit
  InTurn --> Retiring: Stop, Retry, a narrowed grant, removal, the limit, shutdown
  Idle --> Retiring: the same
  Writing --> Retiring: the same
  Retiring --> [*]: exit
```

## The execution

A new record, kept beside the turns in `Running`, as `Running.executions`: sessionId → the session’s live process. Only a backend with `openExecution` (below) has one: Claude Code on this computer.

- **`token`:** minted when the process spawns, with `randomUUID` as `main` mints a turn’s (`turn-run.mjs:217`), and compared with `sameToken()`. Each turn in the process holds the same token, as `turn.token`. It sits in the CLI’s argv, visible to `ps` for the whole life of the process, which can now be long; that’s no wider than `main`, where it’s visible for the turn’s life.
- **`state`:** `in-turn`, `idle`, `writing` or `retiring`, as in the diagram. The adapter’s stream moves the first three; Postbox’s decision to end the process sets `retiring`.
- **`args`:** the arguments the process started with (`runArgs`, `server/adapters/claude-code-args.mjs`), for the admission rule below.
- **`allowOnce`:** whether the first turn carried allow-once rules. Such a process takes no new message: its CLI’s own continuation turns for that turn’s work run in it, as on `main`, and a new message waits for it to exit (#2156).
- **`control`:** what reaches it: `stop(choice)` with the person’s jobs choice, `stopJob(job)` for one job, and `write(message)`.
- **`exited`:** the process’s lifetime promise, as `turn.exited` is today.

**Retiring is decided, not waited for.** Wherever Postbox decides to end the process (Stop, Retry, a narrowed grant, the agent’s removal, the limit and shutdown), it sets `retiring` in the same call, before anything awaits. From then `callerOf` refuses the token, as `main` refuses a stopped turn’s from the moment Stop removes it (`turn-stop.mjs:95`, #126). The exit only removes the record. A crash has no decision: the exit removes it at once.

`Running` keeps its invariants and gains two:
- At most one execution per session.
- No turn starts in a retiring execution, and no new process spawns for the session while it is retiring, as no turn starts today while a stopped one is exiting.

**Other backends** (Kiro, Codex, Antigravity, and every host turn) have no execution. Their turns keep `deliver()` and the token `turn-run.mjs` mints for each turn, which Stop revokes by removing the turn, as today. `turn-run.mjs` takes the execution’s token when the turn starts in an execution, and mints its own otherwise: one place decides.

## The adapter’s side

`delivery-routes.md` proposes an optional `openExecution(ctx)` beside `deliver()`. Claude Code on this computer gets it, and no other adapter changes.

- **`openExecution(ctx)`** spawns the CLI as `deliver()` does now (`server/adapters/claude-code.mjs`), writes the first turn’s message, and returns the control above, with an ordered event stream.
- **The stream** tells the runtime a turn’s `init`, its `result`, a message’s replay, the task snapshots and the `/loop` marks, in order, through one buffered subscription, so none is missed between the spawn and the runtime’s first read.
- **The close rule and the limit** stay in `server/adapters/claude-stdin.mjs` (#2158). The limit, at its end, sets `retiring`, records the last snapshot’s jobs as stopped and wakes the agent once (“When it runs out”), since the turn has already ended.
- **One settle function, keyed by turn id** (“One owner settles each turn, once”), settles a turn at its `result`, or at an exit with that turn still open, by #2098’s missing-result classification. An exit with no turn open settles nothing.

## Which message enters a live process

A message to a session whose execution is idle enters it only if a process started for that message now would be the same process:
- it isn’t retiring;
- it has no allow-once rules;
- the message’s turn runs in the process’s own Claude Code session: a turn that would fork (a topic thread’s first turn, `--fork-session`) or resume another session waits;
- and the arguments `runArgs` builds for the message now, with the execution’s token in its MCP URL, equal the execution’s `args`, leaving out the session flags when they name the process’s own session: `--session-id <id>` at the start and `--resume <id>` after it describe the same process, not a grant (`claude-code-args.mjs:44–47`).

Otherwise the message waits, as it waits behind a running turn today, and starts a new process once the execution exits. That one rule covers a model, effort or mode change (“waits for the process to drain”), a narrowed grant, and allow-once rules, with no drain machinery of its own. A narrowed grant also ends the process at the save (#2156), so its message waits only for that exit.

**A changed guide waits for the exit too** (decided in review, 9 December 2026). `--append-system-prompt` holds the guide (`agentGuide`, `server/adapters/guide.mjs`): the persona’s handle, role and instructions and Postbox’s fixed text. What changes during a room goes in each message (`turnFacts`), so the guide changes only when the person edits the persona, and waiting can never leave an old instruction in force.

While a message waits for a drain, the agent’s facts say “New model from the next process, after its running work”, and `modelDiffers` (`shared/agent-facts.mjs`) raises no “not the model you set” for it (#2119).

## Who may call a tool

`server/mcp.mjs` asks one function, `callerOf(rt, sessionId, token)` in a new `server/mcp-caller.mjs`, which this note puts under the security review the design asks for:

- **The session’s running turn holds the token:** the call runs as it does today, with that turn.
- **The session’s execution holds it, between turns, and isn’t retiring:** a read (`READ_TOOLS`, `server/tool-gate.mjs`) runs. A write is refused with “Postbox shows this in your next turn; the job’s end wakes you”. `permission_prompt` is refused too, as a denial, with “No turn is open, so Postbox didn’t ask the person and the call didn’t run”: the CLI asks only within a turn, so this is the race below. #2146 (#2154’s design) later opens some writes here; this function is where it does.
- **Anything else,** a retiring execution’s token included: refused, as a call from an ended turn is today.

`offered` (`mcp.mjs:116`) asks the same function for `bring_to_conversation`.

**Two consequences of a token per process,** both accepted:
- **A call that races its turn’s `init`.** A turn the CLI starts itself opens when Postbox reads its `init`. A tool call it makes before Postbox has read that line is refused as between turns, and the CLI reports the refusal to the model, which can call again.
- **A background subagent’s write during a later turn** lands in that turn, in its thread: the token is the process’s, and Postbox can’t tell which context in the process made a call. On `main` a subagent’s write lands in the turn that started it, which is the same turn there. Between turns it’s refused.

`delivery-routes.md`’s `mcp.mjs` row said “never an execution-wide reusable token”. It changes with this note, to “a token per live process, held by each turn in it and refused from the decision to end it”.

## Every reader of the live-turn map, between turns

Read against `main` `b26667c18`. **Direct:** 67 lines, 58 through `rt.turns` (the getter at `runtime.mjs:295`) and 9 inside `running.mjs`. **Through `Running`’s methods** (`turnOf`, `busy`, `all`, `turnFor`, `midTurn`, `exitOf`): 20 more. Nine lines are other maps named `turns` (`relay.turns` in `remote/host/relay.mjs`, a local map in `work-archive.mjs`, and `g.turns` in `app/js/work-hosts.mjs:42`/`71`/`73`) and don’t change. Between turns `rt.turns` has no entry, so each reader keeps its meaning only if what it asks is about the model’s turn. The table says what each kind does.

| Kind | Sites | Between turns |
|---|---|---|
| **The running turn’s identity:** its id, thread, token, words, pending or summary | `ask-again.mjs:12`, `ask-question.mjs:177`/`231`, `card-needs.mjs:99`/`193`, `claude-mirror.mjs:110`, `job-records.mjs:130`, `mcp.mjs:81`/`86`/`96`/`116`, `permission-cards.mjs:62`, `prompt-claim.mjs:45`/`55`, `running.mjs:38`/`111`, `share-back.mjs:17`/`110`, `side-threads.mjs:42`/`52`/`109`, `subagent-end.mjs:24`/`27`, `tool-ask.mjs:41`, `topic-open.mjs:130`, `view-app/consent.mjs:80`, `write-intent.mjs:210`/`235`/`248`/`254`; through `Running`: `app-hints.mjs:41`, `apps.mjs:65`, `block-unread.mjs:33`/`63`, `lint-delivery.mjs:97`, `mention-entries.mjs:23`/`29`, `net-fetch-line.mjs:98`, `person-mentions.mjs:66`, `review-comments.mjs:25`/`66`, `thread-summary.mjs:28`, `turn-run.mjs:121` | Unchanged: nothing is running, so they see none, as `delivery-routes.md` requires (“never an execution-wide id”). `mcp.mjs` goes through `callerOf`. `turnFor` (`mention-entries.mjs:23`, `person-mentions.mjs:66`) still finds a turn that has left, by `Running.left`, so a reply that turns final after its turn ends is still attributed. Two need more: `claude-mirror.mjs:110` skips the live process’s own transcript lines by its execution too, so a CLI-started turn isn’t imported twice; and `subagent-end.mjs:27` finds a background subagent through the execution, since one can end while no turn runs |
| **Busy, for admitting a message** | `agent-commands.mjs:21`, `message-queue.mjs:44`, `remote/turns-resume.mjs:91`/`118`/`138`/`146`, `running.mjs:52`, `turn-run.mjs:97`/`99`, `side-threads.mjs:122`; through `Running`: `delivery.mjs:169` (`Delivery.ready`, the admission), `run-clock.mjs:71`, `runtime.mjs:154`, `side-threads.mjs:93` | Busy stays “a model turn runs, or the execution is writing or retiring”. An idle execution isn’t busy: `Delivery.ready` lets the message through, and `turn-run.mjs`’s start writes it into the execution if “Which message enters a live process” admits it, and holds it otherwise. A slash command (`agent-commands.mjs:21`) waits for the execution to close, since a command in a live session isn’t parity-tested. A host turn (`turns-resume.mjs`) is never resumed beside a live execution. The run clock starts on an idle execution. The chain ends (`side-threads.mjs:122`) only when no turn runs and no execution is in a turn |
| **An outage’s sweep of queued input** | `store-outage.mjs:132` | It drops what live turns hold queued, as now. A message in *writing*, written but not yet replayed, has no acceptance mark: its entry goes back to `waiting`, as when the pipe closes before the replay (“When a message counts as delivered”) |
| **Process control:** Stop, jobs, the run clock, a store outage | `kept-jobs.mjs:76`, `run-clock.mjs:37`/`91`/`120`/`188`/`194`/`275`, `runtime.mjs:440`, `store-outage.mjs:39`/`220`, `turn-stop.mjs:80`/`223`; through `Running`: `remote/host-admin.mjs:121` | They reach the execution when no turn runs, and set `retiring` first. A job’s own Stop (`kept-jobs.mjs:76`) uses `execution.control.stopJob` and doesn’t retire it. The person’s Stop with no turn stops the execution with their jobs choice. The clock’s end and pause stop it too. A store outage stops a turn as now, and leaves an idle execution running with no input admitted (`delivery-routes.md`, “Outage while background-wait”). `host-admin.mjs` reads host turns only |
| **The ring and the agent’s state** | `card-needs.mjs:290`/`302`, `permissions-panel.mjs:122`/`125`, `wake-cards.mjs:104`, `job-records.mjs:111` | An idle execution with work listed or a `/loop` wakeup pending is `background-wait`: the agent is free, and the ring reads the background work, as `shared/agent-state.mjs` already does for a kept job. The permissions panel lists the execution’s mode too, since its process holds it. `job-records.mjs:111` holds running progress steps while the execution lists work or a wakeup is pending (#2154’s rule) |
| **The turn’s own lifecycle** | `running.mjs:83`/`85`/`94`/`100`/`101`, `store-outage.mjs:74` | A turn leaves `Running.turns` at its `result`; the execution stays until exit. `settleOrphanTurns` also leaves a session alone if its execution is live |
| **A backend lookup with a fallback** | `permission-prompt.mjs:74` | Unchanged: it falls back to the persona |
| **Every live turn** | `running.mjs:71`; through `Running`: `lint-delivery.mjs:97` (by turn id, identity) | Shutdown sets every execution retiring and stops it too (“Shutdown and restart”) |

A test fails if a new reader is added without a row: it lists every call site of `rt.turns`, `Running.turns` and `Running`’s reading methods, as `tests/store-held-pending-sites.mjs` lists pending reads, so a new one must say which kind it is.

## The order

Each one pull request:

1. **The execution and its token** (security review). `Running.executions` is added, the token moves to it, `retiring` is set at each decision to end a process, and `mcp.mjs` asks `callerOf`. With one turn per process, the execution lives exactly as long as the turn, so nothing changes in the room. Tests:
   - Stop a fake process that doesn’t exit, then any call carrying its token is refused, and so is one after Retry, removal and the limit;
   - a token is never reused across processes;
   - between turns a read runs, a write is refused and `permission_prompt` is denied, driven by a fake execution left idle.
2. **A turn ends at its `result`, and the process lives on.** `openExecution` for Claude Code on this computer, the state machine, the settle function, the admission rule, turns the CLI starts itself, the readers above, the limit’s end with its jobs and wake, a narrowed grant ending the process at the save, and the progress-step hold. Tests through the normal turn path with the recorded streams of `tests/fixtures/delivery-routes/` and a fake CLI that holds stdin open; #1614’s recorded stream is the baseline that fails on `main`. Each of #2156’s tests is here: a model change, an allow-once rule, unticking Shell, a removed allow rule or read folder. And the admission rule’s own: a second message to an unchanged idle process gets in, with `--resume` where the process started with `--session-id`; a changed grant waits; a changed instruction waits; and a topic thread’s first turn, which forks, waits.
3. **The wakes after a shutdown or crash** (“Shutdown and restart”). It merges in the same batch as 2, stacked on it: with 2 alone, a restart would stop an idle agent’s jobs with no wake.

## Not here

- Writes between turns (#2146, #2154’s design): `callerOf` refuses them until that lands.
- A message during a turn (`background-processes.md`’s third item), and any host or other backend.
