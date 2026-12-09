# #1975, slice 2: a Claude Code process that outlives its turn

Part of [#1975](https://github.com/HJeon139/postbox/issues/1975)’s first step (`designs/architecture/background-processes.md`, “The first step”), the second item of its order: “A turn ends at its `result`, and the process lives on”. It builds the seam that `delivery-routes.md`, “Model turns and a live backend execution (A′)”, proposes, and settles that section’s caller inventory against `main` `b26667c18`. Slice 1 is #2128, and slice 2’s first part, holding stdin past a result under Postbox’s own limit, is #2158.

**Where it stands** (9 December 2026): a proposal, for review before any code. The rules are `background-processes.md`’s; this note says where each goes in the code, what every reader of the live-turn map does between turns, and in what order it lands.

## What changes

Today a turn and its process are one thing. `Running.turns` (`server/running.mjs:18`) holds the session’s live turn from its start until its process exits, and every question about the agent goes through it: is it busy, which process does Stop reach, which token may call a tool, which turn does an item belong to.

After this change they come apart. A turn ends at its `result`. Its process can live on, running the agent’s background work, with nothing in `Running.turns`. The next message is written into that process as a new turn.

```mermaid
stateDiagram-v2
  [*] --> InTurn: spawn, with the turn’s message
  InTurn --> Idle: result, work still listed
  InTurn --> Closing: result, nothing listed
  Idle --> Writing: a message is written
  Writing --> InTurn: its replay, or an init
  Idle --> InTurn: init (a turn the CLI starts itself)
  Idle --> Closing: a result after which nothing is listed
  Closing --> [*]: exit
  Idle --> [*]: limit, Stop, narrowed grant, crash
```

## The execution

A new record, kept beside the turns in `Running`, as `Running.executions`: sessionId → the session’s live process. It holds:

- **`token`:** minted when the process spawns, with `randomBytes` and compared with `sameToken()` (`server/AGENTS.md`). Each turn in the process holds the same token, as `turn.token`. The execution is the only place a token is made or revoked.
- **`state`:** `in-turn`, `idle` or `writing`, as in the diagram. Only the adapter’s stream moves it.
- **`args`:** the arguments the process started with (`runArgs`, `server/adapters/claude-code-args.mjs`), for the drain and the narrowed-grant comparison.
- **`allowOnce`:** whether the first turn carried allow-once rules. Such a process takes no later turn.
- **`control`:** what reaches it: `stop(choice)` with the person’s jobs choice, `stopJob(job)` for one job, and `write(message)`.
- **`exited`:** the process’s lifetime promise, as `turn.exited` is today.

`Running` keeps its invariants and gains two:
- At most one execution per session. A turn starts either in the session’s execution, when it’s idle and takes turns, or by spawning a new one, when there is none.
- No execution while a stopped turn is still exiting.

The execution is removed, and its token revoked, when the process exits: after the close, the limit, Stop, Retry, a narrowed grant, the agent’s removal or a crash (“What a later turn in the same process carries”). Nothing else revokes it.

## The adapter’s side

`delivery-routes.md` proposes an optional `openExecution(ctx)` beside `deliver()`. Claude Code on this computer gets it, and no other adapter changes: a backend without it keeps `deliver()`’s process-lifetime promise, and a host turn keeps today’s path.

- **`openExecution(ctx)`** spawns the CLI as `deliver()` does now (`server/adapters/claude-code.mjs`), writes the first turn’s message, and returns the control above, with an ordered event stream.
- **The stream** tells the runtime a turn’s `init`, its `result`, a message’s replay and the task snapshots, in order, through one buffered subscription, so none is missed between the spawn and the runtime’s first read.
- **The close rule and the limit** stay in `server/adapters/claude-stdin.mjs` (#2158). The limit, at its end, now also records the last snapshot’s jobs as stopped and wakes the agent once (“When it runs out”), since the turn has already ended.
- **One settle function, keyed by turn id** (“One owner settles each turn, once”), settles a turn at its `result`, or at an exit with that turn still open, by #2098’s missing-result classification. An exit with no turn open settles nothing.

## Who may call a tool

`server/mcp.mjs` asks one function, `callerOf(rt, sessionId, token)` in a new `server/mcp-caller.mjs`, which this note puts under the security review the design asks for:

- **The session’s running turn holds the token:** the call runs as it does today, with that turn.
- **The session’s execution holds it, between turns:** a read (`READ_TOOLS`, `server/tool-gate.mjs`) runs. A write is refused with “Postbox shows this in your next turn; the job’s end wakes you”. #2146 (#2154’s design) later opens some writes here; this function is where it does.
- **Anything else:** refused, as a call from an ended turn is today.

`offered` (`mcp.mjs:116`) asks the same function for `bring_to_conversation`.

## Every reader of the live-turn map, between turns

Read against `main` `b26667c18`: 67 lines, 58 through `rt.turns` (the getter at `runtime.mjs:295`) and 9 inside `running.mjs`. Seven more lines are other maps named `turns` (`relay.turns` in `remote/host/relay.mjs`, a local map in `work-archive.mjs`) and don’t change. Between turns `rt.turns` has no entry, so each reader keeps its meaning only if what it asks is about the model’s turn. The table says what each kind does.

| Kind | Sites | Between turns |
|---|---|---|
| **The running turn’s identity:** its id, thread, token, words or summary | `ask-again.mjs:12`, `ask-question.mjs:177`/`231`, `card-needs.mjs:99`/`193`, `claude-mirror.mjs:110`, `job-records.mjs:130`, `mcp.mjs:81`/`86`/`96`/`116`, `permission-cards.mjs:62`, `prompt-claim.mjs:45`/`55`, `running.mjs:38`/`111`, `share-back.mjs:17`/`110`, `side-threads.mjs:42`/`52`/`109`, `subagent-end.mjs:24`/`27`, `tool-ask.mjs:41`, `topic-open.mjs:130`, `view-app/consent.mjs:80`, `write-intent.mjs:210`/`235`/`248`/`254` | Unchanged: nothing is running, so they see none, as `delivery-routes.md` requires (“never an execution-wide id”). `mcp.mjs` goes through `callerOf`. Two need more: `claude-mirror.mjs:110` skips the live process’s own transcript lines by its execution too, so a CLI-started turn isn’t imported twice; and `subagent-end.mjs:27` finds a background subagent through the execution, since one can end while no turn runs |
| **Busy, for admitting a message** | `agent-commands.mjs:21`, `message-queue.mjs:44`, `remote/turns-resume.mjs:91`/`118`/`138`/`146`, `running.mjs:52`, `store-outage.mjs:132`, `turn-run.mjs:97`/`99`, `side-threads.mjs:122` | Busy stays “a model turn runs”. A message to a session whose execution is idle and takes turns isn’t a new process: `turn-run.mjs`’s start writes it into the execution (part 3). A slash command (`agent-commands.mjs:21`) waits for the execution to close, since a command in a live session isn’t parity-tested. A host turn (`turns-resume.mjs`) is never resumed beside a live execution. The chain ends (`side-threads.mjs:122`) only when no turn runs and no execution is in a turn |
| **Process control:** Stop, jobs, the run clock, a store outage | `kept-jobs.mjs:76`, `run-clock.mjs:37`/`91`/`120`/`188`/`194`/`275`, `runtime.mjs:440`, `store-outage.mjs:39`/`220`, `turn-stop.mjs:80`/`223` | They reach the execution when no turn runs. A job’s own Stop (`kept-jobs.mjs:76`) uses `execution.control.stopJob`. The person’s Stop with no turn stops the execution with their jobs choice. The clock’s end and pause stop it too. A store outage stops a turn as now, and leaves an idle execution running with no input admitted (`delivery-routes.md`, “Outage while background-wait”) |
| **The ring and the agent’s state** | `card-needs.mjs:290`/`302`, `permissions-panel.mjs:122`/`125`, `wake-cards.mjs:104`, `job-records.mjs:111` | An idle execution with work is `background-wait`: the agent is free, and the ring reads the background work, as `shared/agent-state.mjs` already does for a kept job. The permissions panel lists the execution’s mode too, since its process holds it. `job-records.mjs:111` holds progress steps while the execution lists work (#2154’s rule) |
| **The turn’s own lifecycle** | `running.mjs:83`/`85`/`94`/`100`/`101`, `store-outage.mjs:74` | A turn leaves `Running.turns` at its `result`; the execution stays until exit. `settleOrphanTurns` also leaves a session alone if its execution is live |
| **A backend lookup with a fallback** | `permission-prompt.mjs:74` | Unchanged: it falls back to the persona |
| **Every live turn** | `running.mjs:71` | Shutdown stops every execution too (“Shutdown and restart”) |

A test fails if a new reader of `rt.turns` is added without a row: it lists the call sites as `tests/store-held-pending-sites.mjs` lists pending reads, so a new one must say which kind it is.

## The order

Each one pull request, each safe alone:

1. **The execution and its token** (security review). `Running.executions` is added, the token moves to it, and `mcp.mjs` asks `callerOf`. With one turn per process, the execution lives exactly as long as the turn, so nothing changes in the room. Tests:
   - a call carrying an ended turn’s token is refused;
   - a token is never reused across processes;
   - between turns a read runs and a write is refused, driven by a fake execution left idle.
2. **A turn ends at its `result`, and the process lives on.** `openExecution` for Claude Code on this computer, the state machine, the settle function, writing the next message into an idle execution, turns the CLI starts itself, and the readers above. The limit’s end records the jobs and wakes once. Tests through the normal turn path with the recorded streams of `tests/fixtures/delivery-routes/` and a fake CLI that holds stdin open; #1614’s recorded stream is the baseline that fails on `main`.
3. **The drain.** A change of model, effort or wider mode waits for the execution to close; a narrowed grant ends it at the save (#2156); a process started with allow-once rules takes no later turn.
4. **The wakes after a shutdown or crash,** and holding progress steps while work runs (#2154).

## Not here

- Writes between turns (#2146, #2154’s design): `callerOf` refuses them until that lands.
- A message during a turn (`background-processes.md`’s third item), and any host or other backend.
