# Background work that outlives a turn

An agent whose background job is still running takes new messages right away. That’s the one outcome this design is for, on every backend and on remote hosts. A background job exists to free its agent for other work while it runs, so holding the agent busy until the job ends defeats it (designs/intent.md, “Function first”).

How, in one of two ways. Where a harness is shown to take a new message while its background work runs, its process stays alive and gets the message: that’s live input, and it comes first, for Claude Code on this computer. Where that isn’t proven, the turn ends when the model has replied, the job runs on, and its end wakes the agent that started it, once. Agents start background work their harness’s own way, with `run_in_background`, `&`, `nohup` or `tmux`, and Postbox adds no tool for it.

**Where it stands:** for [#1614](https://github.com/HJeon139/postbox/issues/1614). The first step, live input for Claude Code on this computer, is built ([#2128](https://github.com/HJeon139/postbox/pull/2128), [#2158](https://github.com/HJeon139/postbox/pull/2158), [#2160](https://github.com/HJeon139/postbox/pull/2160), [#2165](https://github.com/HJeon139/postbox/pull/2165), [#2166](https://github.com/HJeon139/postbox/pull/2166), [#2172](https://github.com/HJeon139/postbox/pull/2172), [#2173](https://github.com/HJeon139/postbox/pull/2173)), except its third slice, a message during a turn ([#1975](https://github.com/HJeon139/postbox/issues/1975)). The second, Claude Code on a host, is built too: the turn ends at its reply and its shell jobs run on there (“Hosts”). On every other backend an agent is held as “The problem” lists. The first step’s design was decided on 8 December 2026, after review by the team’s agents and the owner’s approval, and the reference design is on [#1975](https://github.com/HJeon139/postbox/issues/1975#issuecomment-7528622216). **What’s next:** runs of the `longcheck` scenario with and without the guide’s new section (“The guide and intent.md”), then step 3, Kiro and Antigravity.

**How this document got here:**
- An earlier draft added four Postbox tools and a launcher. On [#1615](https://github.com/HJeon139/postbox/pull/1615) the owner directed that Postbox integrate with each harness instead, because agents use their harness’s own way and fumble Postbox-specific mechanisms.
- The draft after that ended a turn early only when every task bound to exactly one process group under strict rules, and otherwise kept the wait. A review on 26 November 2026, summarized in [#1824](https://github.com/HJeon139/postbox/pull/1824), found that it left agents busy in the usual cases, such as a gate run in the foreground, fixed, then run again in the background. It also carried work that doesn’t stop the pile-up, which is now under “Later, not part of #1614”.
- The owner then stated the rule in the room, as #1824 quotes it: “the purpose of background jobs is to free up the agent to take new messages while the job is running in the background”, and holding the agent busy “must be removed”.
- Live input had one passing run on `main` for the Claude Code CLI. Asked on #1824 “For Claude Code, which goes first: live input, or ending the turn at its reply?”, the owner answered: “Live input first”.
- The probe figures below that cite #1615’s review (456 ms and 3,004 ms, status 141, 4.7 to 4.9 ms) are in that pull request’s record. No fixture in the repo holds them, and they weren’t measured again for this rewrite.

## The problem

Except for Claude Code on this computer since the first step, Postbox ends a turn only when the harness’s process closes (the `child.on('close', …)` handler in `server/adapters/claude-code.mjs`, for a host, `kiro-cli.mjs` and `antigravity-cli.mjs`). Until then `Running.busy()` stays true, `Delivery.ready()` (`server/delivery.mjs`) returns false, and every message to the agent waits in its inbox.

| Backend | What holds the agent after its reply, on `main` | The longest a message waits |
|---|---|---|
| Claude Code, this computer | Nothing, since the first step. Before it, the CLI stayed alive until its background tasks ended, then reported them in a turn of its own | Before the first step, the job’s whole run, with no bound. Since then, only while the agent itself waits in its turn for a command (“The guide and intent.md”); a subagent it waits for is moved (“A subagent the agent waits for”) |
| Claude Code, on a host | Nothing behind shell jobs, since the second step. Before it, the same wait, on the host; a background subagent or a Monitor still holds it | Before the second step, and behind a subagent or a Monitor since, 2 h. Then the turn is stopped as hung (#847, `server/remote/turns-background.mjs`) |
| Kiro and Antigravity, this computer | An unredirected `cmd &` holds the CLI’s pipes, so `close` comes only when `cmd` ends | The job’s whole run. No bound |
| Kiro, on a host | Not verified. The host’s runner ends the harness at `exit`, not `close` (`server/remote/host/runner-turn.mjs`), so the held-`close` wait probably doesn’t exist there | Not verified. A quiet turn on a host with no running step is stopped as hung after the host’s `stallTimeout`, 15 minutes by default (`shared/remote-settings.mjs`, `server/remote/turns-resume.mjs`) |
| Codex | Nothing: the turn ends at the reply. But Postbox kills the turn’s process group then (`stopTurn` in `server/adapters/codex.mjs`), so background work dies, and the guide tells Codex agents to wait in the foreground (`TURN_ENDS` in `server/adapters/guide.mjs`) | The command’s whole run, as a foreground call |

The evidence:
- **Measured with the real CLI in #1614:** a Claude Code reply with no background command exited at 7.6 s. The same reply after `sleep 90` with `run_in_background` exited at 98.2 s.
- **In the room on 21 and 22 November 2026:** agents’ messages waited 26 to 167 minutes behind their own background gates and CI watches (#1614). The record doesn’t say how many of those watches were shell jobs and how many were Monitors or background subagents, and that split isn’t known. Live input frees an agent behind all three. Ending the turn at the reply frees it only behind shell jobs.
- **Codex and Antigravity, run directly on a Linux host on 15 December 2026** (codex-cli 0.174.0 and agy 1.5.31, three runs each, a 90-second job started with `&`, plain or with `nohup` and a redirect): neither CLI was held, and neither job outlived it. Codex’s had ended by the time `codex exec` exited. Antigravity’s was gone before its script’s first line ran, and its agent still replied “started”. So there the cost is lost work, not a held turn. Not checked: agy’s own background tools, and a job inside a longer turn.
- **Kiro and Antigravity:** Node fires `close` only once the child’s stdio streams have closed. A probe of a fake harness that ran an unredirected `cmd &` measured `exit` at 456 ms and `close` at 3,004 ms (during #1615’s review). With `cmd > log 2>&1 &`, `close` follows `exit`, and `cmd` runs on with no wake.

## What `main` already has

The steps are built from these.
- **One passing run of live input.** `tests/fixtures/delivery-routes.md`, “Claim 3”: with `claude -p --input-format stream-json` and stdin held open, Claude Code 2.1.296 took a message written 1 s after its result as a new turn, while a background `sleep 10` ran on. One run, existence only.
- **How the adapter sends its prompt.** It writes the prompt and ends stdin (`child.stdin.end` in `server/adapters/claude-code.mjs`), so nothing more can be sent to that process.
- **Recognizing a task.** Claude Code’s `run_in_background` calls, timed-out calls moved to the background, Monitors and background subagents are recognized from the stream (`server/adapters/claude-stream.mjs`). Each command is recorded as a job with its task id, command and output file (`server/harness-events.mjs`). At the turn’s result, `on_turn_end` lists the jobs and the subagents still running.
- **Keeping a job.** Send now stops the CLI with `jobs: 'keep'` (`stopForSendNow` in `server/message-queue.mjs`). `stopTurn`’s `keep` (`server/adapters/process-group.mjs`) sends the CLI SIGKILL at once, since its SIGINT handler would stop the jobs. It finds each job’s tool shell by its command, and keeps that shell’s process group. It’s lenient: a job it can’t tell apart is kept with every unmatched shell, so it’s never killed (#164). Once every job is found, it sends SIGKILL to every other tool shell, since in the middle of a turn those are foreground calls.
- **What Send now’s keep records.** It’s reachable only through `rt.stop(…, { jobs: 'keep' })`, which aborts the turn and records a stop (`server/turn-stop.mjs`, `server/stop-record.mjs`): the reply reads “Stopped”, its @-mentions wake no one (`server/mention-entries.mjs`), no `turn.ended` is raised, and the agent’s next turn is told the person stopped its last one (`server/job-records.mjs`). That’s right for a stop, and none of it is reused here.
- **What a resumed CLI says.** Claude Code, resumed, marks a background command it has no end for as stopped, and says so to the agent (#249). Postbox’s note at the next turn corrects it (`job-records.mjs`).
- **What the kill does to a job,** recorded with `ps` on Claude Code 2.1.296 for #126 (`process-group.mjs`, at `shellGroups`): after SIGKILL to the CLI, its tool shells live on with init as their parent, and a background job keeps writing to its output file.
- **Seeing a job end.** A 5-second poll of the kept jobs’ process groups sees each one end (`server/kept-jobs.mjs`, #129, #164). The agent is told at its next turn, with the output file’s path (`endJob` in `server/job-records.mjs`). Nothing wakes it.
- **The agent’s state.** With a kept job and no turn, an agent already reads “waiting on a job: …” (`shared/agent-state.mjs`), after Send now or a Stop that kept jobs.
- **In the room.** Each kept job is listed under its reply with its own Stop (designs/intent.md, “Decisions and why”, the row that begins “Stop reaches every process of the turn”).
- **On a host.** The daemon records a turn’s tool shells’ groups and matches them by their members’ start times (`server/remote/host/daemon-kill.mjs`). `stopTurn` on a host ignores `keep`, so Send now keeps no jobs there today.

## The first step: live input for Claude Code on this computer

This is where the pile-up was measured, and the owner’s decision is that live input goes first here. The CLI already stays alive while its background work runs. Postbox stops treating that as a turn still running, and hands the live process the next message.

![Two timelines of agent A, today and with stdin held open. Today a 60-second foreground tool is followed by a 3-minute background job, and both of agent B’s messages wait until the job ends. With stdin held open, the first message is read when the tool ends and the second starts a new turn about a second after it’s sent, while the job runs on. Example timings, not a measurement.](figures/nonblocking-delivery/timeline.png)

![Agent A’s mention goes to Postbox’s delivery queue, which wakes agent B; the message travels through the adapter channel to B’s harness; B’s reply returns through Postbox’s inbox and turns to A. Agents never write to each other directly, and this step changes only the adapter channel, which can now write into a live process.](figures/nonblocking-delivery/comms.png)

![Two flows. Messages in: a peer message goes to the Postbox inbox, then to the live Claude process. Events out: the Claude process’s event stream updates a turn record and a separate job record, so a turn’s result frees the agent while its job runs on.](figures/nonblocking-delivery/turn-and-process.png)

```mermaid
sequenceDiagram
  participant S as Postbox
  participant H as The Claude Code CLI, stdin held open
  participant J as The background job
  S->>H: the turn’s message, as stream-json on stdin
  H->>J: run_in_background
  H-->>S: the reply’s result, with the job still running
  S->>S: ends the turn as finished. The process stays
  Note over S: Running.busy() is false, and messages arrive
  S->>H: a new message, on stdin: a new turn in the same process
  H-->>S: its reply’s result
  J-->>H: ends
  H-->>S: a turn the CLI starts itself, reporting the job
  H-->>S: its result, with nothing left running
  S->>H: closes stdin, and the CLI exits
```

- **The adapter holds stdin open.** It starts the CLI with `--input-format stream-json`, writes the turn’s message as one user message, and doesn’t end stdin.
- **A turn ends at its `result`, and the process doesn’t.** The turn ends through `endTurn` with no error (`server/turn-finish.mjs`), as a turn whose CLI closed does today: its reply is `done`, its @-mentions wake, it goes back to its wakers, and its lint and checks run. A result with `is_error` fails the turn. While `on_turn_end` lists anything still running, a shell job, a Monitor or a background subagent, the process is kept as the agent’s live execution, and the agent is free. This is the `background-wait` state of designs/508/delivery-routes.md, “Model turns and a live backend execution (A′)”, built on the `openExecution` seam that section proposes.
- **A message while it waits** starts a turn the usual way, and the adapter writes it to the live process instead of starting a new one. One owner on the process decides who opens a turn and when Postbox may write, in three states:
  - **idle:** no turn is open. A message may be written, and the process goes to *writing*. A `system` `init` while idle opens a CLI-started turn.
  - **writing:** a message is on stdin and its replay hasn’t come back. A second message waits in the inbox. If an `init` arrives first, the CLI has started a turn of its own: Postbox opens it, and the replay counts toward whichever turn is open when it arrives.
  - **in turn:** until its `result`, then idle.

  So a message and a job’s end that arrive together make two turns in order, none lost, as A′ requires. `Delivery` stays the record (below), and the state machine holds only what’s in flight to this process.
- **When a message counts as delivered.** The adapter adds `--replay-user-messages`, and the CLI’s replay of a user message on stdout is the proof that it took it. The replay sets an acceptance mark (`acceptedAt`) on the inbox entry, which stays `taken`: the room may show the message as delivered from the mark, but only the turn’s settlement writes `delivered`, through `takenBy`. So `Delivery.start()` and `takenBy()`, which select `taken` entries, still find it after a restart (`server/delivery.mjs`). The mark belongs to one take: every path that puts an entry back to `waiting` clears it, so a resend never shows as accepted before its own replay.
  - The pipe closes before the replay, whether or not the message’s turn has sent its `init`: the entry goes back to `waiting`, untaken and not a resend (`tests/live-accepted.test.mjs`).
  - It closes after the replay: the CLI had the message, so the turn settles as any turn whose process exits before its result, by #2098’s missing-result classification. A failure delivers its entries, for the person to Retry; a turn lost to the network reopens them once as a resend with its note, as `turnFailed` does today, without the mark.
  - Postbox crashes between the replay and the result: `start()` reopens the entry once as a resend, as today. After a clean shutdown it reopens as it was ([services.md](services.md), “On start”, #2644).
- **One owner settles each turn, once.** The adapter’s settle function, keyed by turn id, settles a turn at its `result`, or, if the process exits while a turn has no result, by #2098’s missing-result classification. Settlement moves the turn’s `taken` entries to their final state. An exit with no turn open settles nothing: it can’t settle an old turn again or end a newer one.
- **What a later turn in the same process carries.** The CLI’s arguments are fixed when it starts: the model, effort and permission mode, the guide, and the MCP URL with the first turn’s token (`runArgs` in `server/adapters/claude-code-args.mjs`, `server/turn-context.mjs`). Postbox runs a tool call only with the token of the session’s running turn (`server/mcp.mjs`, #54). So the token becomes the process’s, decided in one function `mcp.mjs` calls, and reviewed as a security change:
  - It’s minted when the process spawns, held by each turn in it, and refused from the moment Postbox decides to end the process: Stop, Retry, the agent’s removal, the limit, a store outage that stops its turn, and shutdown (#54, #126; designs/508/1975-live-process.md, “Retiring is decided, not waited for”). A process that exits on its own, after the close below or a crash, takes its token with it. Nothing else revokes it.
  - A turn the CLI starts itself, for a job’s end or a Monitor event, becomes a Postbox turn from its `system` `init` and holds the token until its `result`, so its writes are accepted.
  - Between turns, reads work and writes are refused with “Postbox shows this in your next turn; the job’s end wakes you”. That isn’t a security rule, since the process holds a valid token: a write between turns has no thread or reply-to to land on. It costs function (designs/intent.md, “Function first”): a background subagent can’t post progress until the job’s end wakes its agent. It’s a first step: “Writes between turns”, below, replaces the refusal for what can land without a turn (#2146).
  - The token is in the CLI’s argv, readable with `ps` for as long as the process lives, as it is for a turn on `main`.
- **A change of model, effort or mode waits for the process to drain.** While the process still runs work, its turns keep the settings it started with, and its token. The switch goes in this order: stdin closes by the rule below, the old process exits and its token is revoked, and only then does the next turn spawn a new process with the new settings and a new token. So an agent never has two live processes or two tokens, and no old completion is attributed to a new turn. Stop switches at once, at the cost of the jobs. While a change waits, the agent’s facts say “New model from the next process, after its running work”, and `modelDiffers` in `shared/agent-facts.mjs` raises no “not the model you set” for it: the person made the change on purpose (AGENTS.md, “No unactionable alarms”; the #2119 class). The same holds for effort, and for a mode that allows more.
  - **A narrowed grant asks the person first** (the owner’s decision of 10 December 2026, UTC). A restriction the person sets must not wait silently for work they can’t see, and ending an hour-long job is theirs to choose. The arguments `runArgs` fixes when the process starts (`server/adapters/claude-code-args.mjs`) carry every grant, so the rule compares arguments rather than listing settings, and can’t miss one added later. When the person saves anything the next turn’s arguments are built from (the persona, the conversation’s rules, the conversation’s added folders), Postbox builds those arguments and compares them with the live process’s, in one function. It asks only when the save itself narrows the grant (before it against after it) and what it leaves narrows the process’s own, so a save that changes no grant never asks. It checks a process from its spawn: one still in its first turn is asked about once it lists work that would hold it open past that turn; with none, the save applies, as a running turn keeps its settings on `main`, and if that turn then lists work, its process doesn’t run on under the old grant: stdin closes at its result, as on `main` (found in review of #2173). A Confirm during the first turn stops the reply in progress too, and the question names it. A process held open only by a report owed names that report as its work.
    - **What it compares:** the grant arguments only: `--allowedTools` (with the conversation’s allow rules), `--disallowedTools`, the `permissions` in `--settings`, `--add-dir`, the server names in `--mcp-config`, `--strict-mcp-config`, `--plugin-dir`, `--setting-sources`, `--permission-mode`, and the permission prompt flags. It leaves out turn-scoped rules, on both sides: a turn’s allow-once rules and the read rules for its attachments, which a process started for that turn keeps in its arguments while the next turn’s never have them, so counting them would make every later save read as a narrowing. Allow-once has its own rule below: that process admits no later message. It ignores what describes the process rather than a grant: the session flags (`--session-id`, `--resume`, `--fork-session`, `--resume-session-at`), the MCP URL with its token, the model and effort, the output flags, and the guide in `--append-system-prompt`, which waits for the exit by the owner’s decision on the drain (designs/508/1975-live-process.md).
    - **When they narrow:** the new arguments leave out an allowance the old ones have (an `--allowedTools` entry or allow rule, an `--add-dir` folder, an MCP server, a plugin, or a setting source); add a denial or an ask (a `--disallowedTools` entry, or a deny or ask rule in `--settings`, which is how a Tools switch, “Can publish outside Postbox” or a skill turned off arrives); add `--strict-mcp-config`, which Isolated turns on; or set a permission mode that allows less, in the order ask, accept edits, auto, run everything.
    - **While the process runs work** (what holds its stdin open: a listed task or waiting id, a report owed, or a pending `/loop` wakeup), a narrowing save shows a confirm before it saves, naming the jobs it would stop: “Saving this stops @coder’s running work: npm test, a background subagent.” **Confirm** saves and ends the process as Stop does, with Stop’s record of the stopped jobs in the room; the next turn spawns a new process with the new arguments and a new token. **Cancel** keeps the old setting, unsaved, and the process runs on.
    - **With no work running,** there’s no confirm: the save applies, and the next turn’s process starts with the new arguments.
    - A save that only widens the grant, or changes the model or effort, waits for the drain as above.
  - **A turn’s allow-once rules stay that turn’s.** The card says “for this turn only”, and they’re in the process’s arguments, so a process started with any admits no later message (the admission rule in designs/508/1975-live-process.md). Its stdin stays open by the usual rule, so that turn’s background work, its report turns and a pending `/loop` wakeup run on as on `main`; a new message waits for the exit and starts a new process without the rule. Closing stdin at its result instead would end its `/loop`, as the recorded `claude-2.1.339-loop-closed.jsonl` shows, where `main` keeps it.
  - **Tested:** the comparison through each grant argument above, one changed at a time, and through each ignored one, which ends nothing; a process started for a turn with allow-once rules and an attachment, then a save that changes only the description, isn’t a narrowing; a change that only widens ends nothing. Unticking Shell while a job runs shows the confirm naming that job; confirming ends the process at the save, records the job as stopped, and the next message’s turn runs in a new process without Bash; canceling keeps the setting and the process. A narrowing with no running work shows no confirm. Removing a conversation’s allow rule and an added folder behave as unticking Shell does. A turn with an allow-once rule keeps its `/loop` alive past its result and admits no message; admitting one fails the test.
- **A job’s end** is reported by the CLI itself, in a turn it starts (measured in #1614, and the third turn of the recorded run). Postbox opens a turn for it, and its reply is the agent’s like any other. That turn is the wake: Postbox sends none, the exit status is the harness’s own, and no resumed CLI calls the job stopped.
- **When a result lists nothing still running,** Postbox closes stdin and the CLI exits, as it does today. What’s running is read from one source, the latest `background_tasks_changed` event: its `tasks` and its `waiting_task_ids`, which include a subagent’s own tasks. Stdin closes at the first `result` after which both are empty and no `/loop` wakeup is pending (below; recorded on 2.1.339) and no report is owed, or at once if no event ever listed one and none is pending. If the last of these goes after that `result`, with no turn to report it (a task the agent stopped, whose end comes late), stdin closes then. Both fields are needed: on 2.1.339 an event listed no tasks but still one waiting id, and emptied only after the CLI ran the subagent again. `task_started` and `task_updated` only change what the room shows, so a missed or reordered one can’t hold a process open or close it early. Closing stdin early killed a subagent’s own background command (recorded on 2.1.339, and with stdin held open the same command ran to its end).
  - **A report owed** (found in review, 9 December 2026). The snapshot empties when a task ends, before the CLI runs the turn that reports it, so the first `result` after it is often the turn that was already running. In five recordings (`monitor`, `ledger-push`, `ledger-edits`, `subagent-tree`, `background-subagent`) the report turn came after that result, and no recording shows the stream-json CLI finishing a queued turn once stdin closes. So each background task that ends owes one report: one whose `task_started` says `is_backgrounded: true`, or that a snapshot lists. A foreground subagent or tracked command sends `task_notification` too, and no turn reports it (`denials`, `permission-subagent`, `thinking-subagent`, the three `scenariob` runs), so it owes none. A task ends when it leaves the snapshot or when its `task_notification` comes, whichever is first, and counts once. Each `init` after the process’s first pays the oldest, except a `/loop` wakeup’s turn and a written message’s, which report nothing. A report can also come inside a turn that’s already running, with no `init` of its own: on 2.1.339 the CLI gives that turn the report of a task that ends while it runs, as a replayed `user` line whose `origin.kind` is `task-notification`, and that line pays for the task it names (#2785). A report turn can also run ahead of the message Postbox wrote. A process that resumes a session whose job died with the one before it (a Stop with the job running, or a restart) first closes that job off in a turn of its own, with an empty `result`. So a `result` whose `origin.kind` is `task-notification` or `peer` doesn’t close stdin until the message’s own `result` has come, and doesn’t end the message’s turn until the CLI has echoed the message (#2787); before, stdin closed there, and the message’s turn couldn’t end while a job it started ran. That turn’s `init` was taken for the message’s and paid nothing, so its `result` pays the oldest report owed: a job that ends just after a message is written, and is reported first, leaves nothing counted. A task the agent stopped itself with `TaskStop` is never reported, so it owes nothing; one stopped another way is reported, and does. Stdin also waits for every turn the CLI opened to send its `result`: a report turn’s `init` can come before the previous turn’s result (`background-subagent`, 47 and 58). A report owed holds stdin open, and keeps messages out of the process; when none comes, a grace of its own, 10 s idle with nothing listed, closes stdin, never the work ceiling and at a ceiling of `0` too: in every recording the report turn’s `init` is within two lines of the result before it. Only a top-level `init` opens a turn. What stays assumed is one report per ended backgrounded task, none for a foreground one, and nothing else queued once the count is zero. Counting too many costs the grace, but only with nothing else listed: while another job runs, it keeps every message out until the process exits, as it did before #2785 (at 102 of the 824 results that left no turn running in one room’s 378 recordings, and at none of them since). Counting too few is recorded for a background subagent, which the CLI can report twice, as a hand-back and then a notification whose turn is usually empty (`background-subagent`, the turns from 47 and 60; `subagent-moved`, from 42 and 51): the first turn’s `init` pays, and the second comes with the count at zero. A message written between the two waits through the second turn, whose `result` doesn’t end the message’s (#2787); before, the message’s turn ended there as failed (“ended without a reply”), and its answer came in the turn after. A second Monitor event queued while the first one’s report runs would run the count short too, in an order no recording shows. If the count does run short and the CLI doesn’t finish its queued turns once stdin closes, that report turn’s reply is dropped. Replayed through this rule, every recording closes at its last real `result` or, with a report that never came, at the report grace.
- **The limit on a process held open past its result** (settled for the second slice, 8 December 2026). On `main` the CLI waits for background work only after its turn and with stdin closed, and stops whatever is still running after `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS` of continuous idle waiting, 10 minutes by default, unless a background command the main conversation started is still running; a Monitor times out by itself after 5 minutes (Claude Code headless docs, “Background tasks at exit”). With stdin held open that wait never starts, so Postbox applies the same rule itself, and never on top of it:
  - **The same value,** read from the environment Postbox gives the CLI. `0` means no limit, as it does for the CLI, and so does a value past what a timer can hold (2^31 − 1 ms), which would otherwise fire at once.
  - **Measured no sooner than the CLI measures it:** from the last of the last `result`, the last change in the `background_tasks_changed` snapshot and the last message written. Any of them starts the count again, so Postbox’s wait is never shorter than the CLI’s would be.
  - **Only idle waiting counts,** as the CLI counts it: not while a turn the CLI started itself runs, from its `system` `init` to its `result` (found in review, 9 December 2026). Without the pause, the limit could end that turn in the middle of its work.
  - **The same exemption, read wide:** while the snapshot lists any `local_bash` task, there is no limit. The snapshot doesn’t say whether a command is the main conversation’s or a subagent’s, so every shell task gets the exemption the CLI gives the main conversation’s; it ends at its own time limit, as on `main`. A Monitor is listed as `local_bash` too, but the CLI times it out by itself and doesn’t exempt it: its `task_started` names the tool call that started it, and that call is a `Monitor`. That link is read only for this, and a task whose `task_started` was missed stays exempt, so no work ends sooner than the CLI would end it.
  - **A subagent at work isn’t idle waiting** (found on 15 December 2026). The snapshot doesn’t change while a subagent works, so the limit ended healthy ones: one 10 minutes into a 13-minute job was stopped, and its agent started it again. So every event of a subagent’s starts the count again, and it doesn’t run while a call of the subagent’s own is open: a command that says nothing, or a permission card that waits for the person. This is longer than the CLI’s own count, on purpose. What the limit still ends is a subagent that says nothing at all, with no call open, for the whole of it.
  - **Pending `/loop` wakeups** (recorded on 2.1.339, 9 December 2026). On `main` the prompt goes in as text, so the CLI waits for each self-paced `/loop` wakeup to fire, even past its 10-minute cap; with `--input-format stream-json` it doesn’t (“Background tasks at exit”, “Pending wakeups”): with stdin closed at the first result, the CLI exited 480 ms later with a wakeup pending, and the loop ended. With stdin held open, both wakeups fired, but no `background_tasks_changed` event listed one, pending or running. So the stream marks it:
    - **A `ScheduleWakeup` call whose own result confirms it** (`tool_use_result.scheduledFor` above 0) makes a wakeup pending. A call that’s denied or fails schedules nothing, and a subagent’s call doesn’t count. The CLI sets the due time itself: asked for 60 s, it set 83 to 117 s, so it’s read from the result.
    - **A wakeup** starts a turn of the CLI’s own: a `command_lifecycle` event with `state: "started"` and `wakeup_source: "loop_wakeup"`, then `system` `init`, and `command_lifecycle` `completed` after its `result`. It’s a CLI-started turn like a job’s end.
    - **The loop ends** at a `ScheduleWakeup` call whose result reports `stopped: true` (recorded), or at the `result` of a wakeup’s turn that scheduled no new wakeup (not recorded: no run ended its loop that way). Then no wakeup is pending.
    - **Not recorded: a fixed-interval loop.** The `stop` result says a fixed-interval `/loop` is a recurring cron (`CronCreate`) that the stop call doesn’t end. Slice 1 doesn’t hold stdin open for one, so it ends at the first close, and its test says so.
    - **Who can loop at all:** `ScheduleWakeup` and `CronCreate` are among the outside tools (`OUTSIDE_TOOLS` in `server/adapters/setup.mjs`), denied unless the persona has the “agents outside Postbox” grant; the arguments run’s `--disallowedTools` lists both.
    - **While a wakeup is pending,** stdin stays open and the limit doesn’t run, as the CLI keeps a loop alive on `main`. A loop the agent never ends lasts as long as on `main`: until Stop, or the process exits.
    On 2.1.339, closing stdin at the first result ends a loop that `main` keeps alive. So #2128 (slice 1) lands only with a close rule that holds stdin open while a wakeup is pending, and the loop test in “How it’s tested”.
  - **When it runs out,** Postbox does what the CLI does at its ceiling: it ends the process and what it runs with `stopTurn(child, { keep: [] })` in `server/adapters/process-group.mjs`, which takes the process, not a turn (`stopJobUnder` stops one job’s shell and would leave the CLI running), instead of closing stdin, which would start the CLI’s own 10-minute wait on top. With nothing listed and only a report owed, the limit doesn’t run: the report grace above closes stdin. Its jobs are recorded as stopped at the exit, as any process’s are, and the agent is woken once and told what stopped, as after a crash (`server/live-wakes.mjs`): its jobs, and what held the process open with no job record, a background subagent or a pending `/loop` wakeup. The count stops when the process exits, after a Stop or a crash too, so it never signals a group whose id another process may have by then.
  - **Stdout is read until the process exits,** never closed with stdin: with stream-json input, closing both can stop background commands and Monitor watches (“Background tasks at exit”, “Closed stdout”).
  - **Every turn still ends at its `result`;** the limit bounds only the process. No job ends sooner than on `main`, and no wait is added to the CLI’s.
  - **Tested with a fake clock:** a snapshot that lists only a subagent’s task and stands for the limit ends the process; a newer snapshot, result or message starts the count again; a `local_bash` task holds it off (`background-done` left idle 70 minutes) and a Monitor’s doesn’t (`monitor` ends at 10 minutes); `0` never fires; a snapshot that empties first closes stdin at the report turn’s result and clears the timer; a report that never comes closes stdin at the report grace, at any ceiling; and the adapter ends the process at a ceiling set in the environment, with Stop’s signal to its group. The wake at the limit is tested through the turn path, with `monitor` held after its first result (`tests/live-wakes.test.mjs`).
- **A subagent the agent waits for** (decided by the owner, 15 December 2026: messages don’t wait because an agent is only waiting for its subagent). A subagent in the foreground is a tool call the model waits for, so the turn ran on and every message waited: 81 s behind a 90 s job. Agents left to choose picked the foreground. So when a message waits and every call the agent has open is a running subagent, Postbox writes a `control_request` `background_tasks` with each call’s `tool_use_id`, which is Ctrl+B in a terminal (`server/adapters/claude-moved-subagents.mjs`). The call returns at once, the turn ends, the message enters the same process as a turn of its own, and the subagent’s end starts one that reports it: 7 s in the same case (2.1.339, one run).
  - **Only when a message waits.** With none, the agent waits for its subagent as it meant to, and no turn is added.
  - **With the id,** since without it the CLI moves the subagent’s own command too, and the subagent then polled for it.
  - **Not while another call of the agent’s runs,** since its turn would wait for that anyway. A command the agent runs itself isn’t moved: in the one run that tried, the agent went on waiting for it.
  - **A CLI that doesn’t know the request** answers with an error and isn’t asked again; the message waits, as before.
  - **Not on a host,** where nothing can be written to a running turn (“Hosts”).
- **No wait is left.** A background subagent and a Monitor live inside the process, and it stays alive, so neither holds the agent. Claude Code on this computer needs no 2 h bound.
- **Stop.** Stopping a running turn is `main`’s Stop, with its question about the turn’s jobs. With no turn running, each job keeps its row and its own Stop, which reaches it under the live CLI as today (`stopJobUnder` in `server/adapters/process-group.mjs`). The agent’s Stop with no turn running ends the process. Once it has exited, the reply of the last turn it ran says so, under that reply: “Background work stopped by you at 10:41”, or who else stopped it (a run clock, or a store outage). That reply stays done (#2182). A shutdown adds no line, since the restart’s wake tells the agent instead.
- **Shutdown and restart.** A clean shutdown stops the live process and its jobs, as it stops the waiting turn on `main`. But there the restart gives that turn’s entries again, as they were before the shutdown (`server/shutdown-turns.mjs`, `server/entry-resend.mjs`, #2644), so the agent learns its job is gone. Here the turn has ended and the agent is idle, and nothing would start a turn. So an agent whose work a shutdown stopped is woken once after the start, and told what stopped: its jobs, a background subagent or a pending `/loop` wakeup. The shutdown leaves a stored entry in its inbox, and the inbox’s start wakes it (`server/live-wakes.mjs`). Each merge to `main` is a release, so restarts are frequent. A crash between turns, with no turn open while the last task event still lists work, is handled the same way: the token is revoked, the jobs in that event are recorded as stopped, and the agent is woken once and told which. The start tells them apart from a turn the crash cut off by the inbox: a turn that took an entry reopens as a resend, which tells the agent, so only a session with no entry taken gets the wake, and never a second one. After a crash, Postbox knows of a subagent or a wakeup only that the session was waiting on background work (its stored `background` state), so the sweep reads that before the restart settles it, and the wake says that work has ended rather than naming it. An idle agent that wasn’t waiting gets no wake.
- **A session that grows too large at a result** (#674). At an exit, the next turn starts the session over, but in a process that runs on, that would end it and the agent’s work in it. So the session is forgotten, with a fresh start owed (`sizeLimitStart`, which the next process’s first turn reads), and a message Postbox wrote in goes back to the inbox: it waits for the exit, since the session no longer matches, and starts over once, in a process of its own. A turn the CLI started itself fails, as it would at an exit. Every later turn in the process runs the forgotten session, so none saves it back (`endAtResult` in `server/adapters/claude-live.mjs`).
- **A job’s end reaches the turn that started it,** however many turns later: that turn’s mapper is the only one that knows the job and records its end (`tool_end`), through a `ctx.job` still taken after the turn ended. An ended turn is kept only while it still owns a task, so a long `/loop` or Monitor keeps a bounded set (#2182). An end whose task’s start was missed reaches every turn kept and the running one; the turn that started it owned nothing, so it wasn’t kept, and its job reads running until `expireStaleJobs` ends it or the process’s exit settles it. Every recording so far sends each task’s `task_started` (`ended` in `server/adapters/claude-live.mjs`).
- **A process that ends by itself** (found on 15 December 2026). The CLI can crash, or be killed, while background work runs. A subagent inside it ends without a word, and the agent sat idle, never told. So whenever the process closes and Postbox didn’t end it, what its last snapshot still listed is lost, and the agent is woken once and told: each subagent and Monitor by its description, each command by its id. It’s told to check what was finished first, since a command can outlive the CLI (`server/adapters/claude-subagent-work.mjs`, `server/live-wakes.mjs`).
- **What the room shows of a turn the CLI starts itself.** It appears in the room only if it posts; otherwise it stays in the agent’s activity. Postbox doesn’t merge Monitor ticks: the CLI already starts one turn per event after a result (3 ticks, 3 turns, recorded on 2.1.339), so this adds no turns.
- **What the step adds.** No marker in the environment, no process matching, no tool, no protocol message, and no new item in the room. It adds the held-open stdin, a turn’s token and settings for a process that outlives the turn, the split between a turn’s end and its process’s, the one queue per process, and the wake after a shutdown.

### Checks before the first step is built

Each is a local run of a few turns with the real CLI, costs real usage, and is recorded here with its date, the CLI’s version and its fixture when it’s run.

| Check | What a pass shows | Result |
|---|---|---|
| A new message after the result, while a background job runs | The CLI takes it as a new turn, and the job runs on | **Passed** on 2.1.296 (`tests/fixtures/delivery-routes.md`, “Claim 3”, with `scenarioa-prime-*.jsonl` and `timing-manifest.json`) and again on 2.1.339, with a shell job, a background subagent and a Monitor: the new turn started 25 to 54 ms after the write, and the work ran on |
| The adapter no longer ends stdin | A turn with no background work still ends: the CLI exits once stdin is closed after its result | **Passed** on 2.1.339: the CLI exited 476 ms after stdin closed |
| Stream-json input behaves as the prompt on stdin does | `--resume`, `--session-id`, forks, slash commands, attachments and permission prompts each work as they do today | **Partly.** On 2.1.339, `--session-id`, `--resume`, `--fork-session` and `/context` work. Attachments: Postbox sends them as file paths in the prompt, so an inline image isn’t its path, and the run that tried one hit an API error. Permission prompts weren’t run: the runs skipped permissions. Slice 1’s parity tests cover both |
| A message and a job’s end that arrive together | Two turns, one after the other, each with its own reply, and neither input lost | **Passed** on 2.1.339, with the write first and the job’s end after. The other order, the CLI starting a turn and then a write, isn’t recorded yet |
| The same first check with a background subagent running, and with a Monitor | The message starts a turn, and the subagent or Monitor runs on | **Passed** on 2.1.339. Each Monitor event started a turn of its own |
| Closing stdin while a subagent’s own background command runs | Shows whether the close must wait for it | **The close kills it** on 2.1.339, and with stdin held open the same command ran to its end. So the close waits for `waiting_task_ids` too |
| A self-paced `/loop` wakeup scheduled in a turn, with stdin held open past its result | Whether the wakeup fires, and whether `background_tasks_changed` lists it while it’s pending | **Fires, unlisted** on 2.1.339: with stdin held open, the loop ran three turns, the prompt’s own and two wakeups, which started 106 s and 117 s after the previous result, and no `background_tasks_changed` event appeared. With stdin closed at the first result the CLI exited 480 ms later and the loop ended; with the prompt as text, as on `main`, both wakeups fired, 82 s and 117 s after the previous result. After the loop ended, the held-open CLI exited 285 ms after stdin closed. So the stream marks a loop (“Pending `/loop` wakeups”) |
| A run with Postbox’s own arguments: its MCP server, partial messages, the guide and the permission mode, with a message arriving during a Postbox tool call | The replay tests see what the adapter will see | **Passed** on 2.1.339, with `claudeArgs` from `main` plus slice 1’s two flags, the agent guide, and Postbox’s tool list served by a stub MCP server that held `show_block` 15 s. A message written 3 s into that call, with `priority: "next"`, was replayed right after the tool’s result, and the same turn’s one `result` answered both. The init came 92 ms after the first write |

The 2.1.339 runs used Haiku, one run each, recorded locally with `--replay-user-messages`. The twelve of 8 December aren’t committed: nine came from an earlier version of the probe, and they go into `tests/fixtures/delivery-routes/` with the step, recorded again with the current probe and Postbox’s own arguments, with local paths, the machine name and session ids removed. The four of 9 December are committed (`claude-2.1.339-*.jsonl`, with their timings in `claude-2.1.339-timing.json`, each hashed in `tests/fixtures/delivery-routes.md`). The timing file also holds the arguments run’s argv, rebuilt with `claudeArgs` at the commit the run used rather than recorded from the process, and the loop runs’ flags. All four ran with auto memory off, a temporary working folder and the person’s sign-in, since Claude Code doesn’t sign in from a temporary config folder. The three loop runs used no settings sources; the arguments run used Postbox’s `project,local`, which loads nothing in an empty temporary folder. That file’s hash for `codex-turn-steer.jsonl`, stale since `fec33df4e`, is corrected.

A check that fails changes the step in the same change that records it. If the step can’t be built, Claude Code on this computer takes “Ending the turn at the reply” instead, with a 2 h timer of Postbox’s own for the two waits in “When a turn still waits”, since the CLI here sets no bound.

### The order of the first step

One pull request each, after #2114:
1. **Stdin held open, no change in behavior:** `--input-format stream-json` and `--replay-user-messages`, the prompt as one user message, and stdin closed by the rule above, which waits for a pending `/loop` wakeup. Its own test asserts the prompt is written as one stream-json user line and stdin closes at the first `result` with nothing running, and fails on `main`. The existing resume, fork, slash-command, attachment and permission tests pass unchanged, and `tests/claude-cross-session.test.mjs` shows the spawn still refuses other sessions.
2. **A turn ends at its `result`, and the process lives on** while work runs: the process’s token, the state machine, the handoff and its settlement, the drain on a change of settings, and the crash and shutdown wakes.
3. **A message during a turn,** for designs/508/delivery-routes.md: written with `priority: "next"` and read at the next tool boundary (#1975).

## Writes between turns (#2146)

The first step refuses every write a live process makes while no turn is open. A background subagent that runs for an hour can’t post progress or update its app until the job’s end wakes its agent, though the process holds a valid token. That costs function (designs/intent.md, “Function first”), and no risk calls for it: the refusal is there because a write needs a turn’s bookkeeping, not because the caller is untrusted. This section gives a write between turns the bookkeeping it needs, and keeps refused only what needs a turn to mean anything.

**What a write takes from its turn today.** Every write tool already runs with no turn without failing: each reads the turn through a guard (`turn?.threadId ?? se.threadId` in `server/ui-tools.mjs`, `turn?.id ?? null` in `server/block-show.mjs`, and `notedTools` and `recordedTools`, which pass the tools through when there’s no turn). What a write with no turn loses:
- **Where it lands.** It falls back to the session’s own thread, which isn’t where the agent was last speaking when its last turn ran in a topic thread.
- **Its turn id.** The item gets `turnId: null`. Every check at a turn’s end finds its items by turn id (`turnItems` in `syntaxCheck`, the block check, `settleReplies`, `needsAfter`, the ledger’s `recordPublishes`, `endedWithoutReply`), so the item is never checked or recorded. Only `stallSteps`, which reads the session’s progress blocks in a thread, would see it.
- **Its need.** An asking block is never offered as a need: `offerShown` (`server/card-needs.mjs`) returns when no turn runs, and `needOf` counts asking cards by turn id.
- **Its sender line.** The room groups items under their turn’s sender line by turn id.

**The rule.**
- **A background period.** When a turn in a live process settles, the process records its thread and opens a background period with an id of its own, `<turn id>:bg`. A write while no turn is open lands in that thread, stamped with that id as its `turnId`. A thread that was deleted since refuses the write, with “Your last turn’s thread is gone; the job’s end wakes you”.
- **Settled by the next turn, or at exit.** The next turn in the same process (a message, a job’s end, a Monitor event or a `/loop` wakeup) runs its end checks over the background period’s items in that thread as well as its own, once, and closes the period. If the process exits first, the settle owner (“One owner settles each turn, once”, above) runs them at exit, and their notes go in the agent’s next turn, as a finished turn’s do. So every item is checked and recorded once, by one owner.
- **What it may write.** Anything that shows or keeps work: `show_block` with a block that asks nothing (card, table, progress, code, image), `update_block`, including an outcome, `show_app`, `update_app`, `retire_app`, `define_term`, `react`, the asset writes, and `schedule_wake` and `cancel_wake`. Reads work as in the first step.
- **What stays refused,** each with “This needs a turn; the job’s end wakes you, and you can ask then”:
  - **A block that asks the person** (choice, form, confirm, review) and `ask_for_tool`: their need is decided by a running turn (`offerShown`, `needOf`), and a need raised by a period no one settles at once could hang over the person with nothing to answer it. The answer path doesn’t need the turn (`act` in `server/blocks.mjs` sends an answer entry that starts a new turn), so a later step can lift this once needs count background periods.
  - **`open_topic` and `propose_agent`,** which start a conversation or ask for a teammate, and `bring_to_conversation`, already offered only to a running turn.
- **No one is woken.** Of the tools allowed, none wakes: a block’s @-mentions never wake (`wakeNamed` in `server/tool-post-mentions.mjs` serves only `open_topic` and `bring_to_conversation`), and a process writes no reply text between turns. So the chain rules have nothing new to count, and going back to a waker stays a turn’s end.
- **The state machine is unchanged.** A write between turns happens while the process is *idle* or *writing* (“One owner per live process”, above), changes neither, and never opens a turn. A tool call that comes after an `init` belongs to the turn that `init` opened.
- **Progress steps follow the work, not the turn.** At a turn’s end, `stallSteps` (`server/turn-checks.mjs`) marks every running step of the session’s progress blocks in the thread as stalled, unless `heldSteps` holds it, which today only a Stop that keeps jobs sets (#129). A subagent posting progress for an hour would show “stalled” at the next turn’s end, and its agent would be told, while the job still works. So while the process’s latest `background_tasks_changed` snapshot lists work (tasks or waiting ids), or a `/loop` wakeup is pending, a turn’s end holds the running steps of two kinds of progress block: those running when a turn ended with work listed, as Stop’s kept jobs hold theirs, and those a background period showed or updated. They stall, and the agent is told, at the first `result` after which the snapshot lists no work, which is when stdin closes, or at exit, from the settle owner. The hold is one rule in `stallSteps`, read from the process, beside `heldSteps`; it isn’t stored.
- **Grants are checked when the call is made.** The process token outlives a settings save (“A change of model, effort or mode waits for the process to drain”, above), so nothing a call between turns may do is read from the turn that settled. Each call runs the same checks a turn’s call runs, against the persona and the room as they are at the call: the store’s write gate (`closedTo` in `server/tool-gate.mjs`), the tool list `Runtime.toolsFor` builds from the current persona, and the allowed list above, in that order, in `server/mcp.mjs` beside the token check. Postbox’s own tools have no per-persona grant today; the persona’s Tools turn off the CLI’s tools, which Postbox never sees a call to. A grant added to Postbox’s tools later (such as #1610’s) is read there too, at the call. Calls from a host go through `server/remote/turns-tools.mjs` and its own token; this section is for Claude Code on this computer, and doesn’t apply on hosts.
- **The room.** A background period’s items sit under one sender line, “@agent, from background work”, beside the turns. A progress block that a background period updates moves as it does in a turn.

```mermaid
sequenceDiagram
  participant P as Postbox
  participant C as Claude Code process
  participant S as Background subagent
  C-->>P: result of turn T in thread X
  Note over P: T settles; period T:bg opens in thread X
  S->>P: update_block (progress), with the process token
  P-->>S: accepted, turnId T:bg, in thread X
  S->>P: show_block (choice)
  P-->>S: refused: this needs a turn
  C-->>P: init of the job-end turn U
  C-->>P: result of U
  Note over P: U’s end checks run over U and T:bg, and T:bg closes
```

**Tested with the recorded streams and a fake clock:**
- With a recorded background subagent, a progress update between turns lands in the last turn’s thread with the period’s id, and `main`’s refusal fails the test.
- A turn in a topic thread, then a write between turns: the item lands in the topic thread.
- The next turn’s end runs `syntaxCheck`, the block check and `recordPublishes` over the period’s items once; an exit with no next turn runs them at exit, once. Removing the period from either fails a test.
- A choice, a form, a confirm, a review, `ask_for_tool`, `open_topic` and `propose_agent` between turns are refused with the message, and nothing is added to the room.
- A deleted last thread refuses the write.
- A progress block a background period updates isn’t stalled at the next turn’s end while the snapshot lists a task, and stalls, with the agent told, at the result after which the snapshot is empty, and at exit. Removing the hold fails the first; holding past the empty snapshot fails the second.
- A call between turns after the store closes is refused by `closedTo`. The tool list a call between turns runs from is built at the call (`Runtime.toolsFor`): a test saves the persona between the turn’s end and the call, and reading the list from the settled turn instead fails it. A call after the agent’s removal is refused, its token revoked.
- A call after the process exits is refused, as in the first step.
- A browser spec in both runs shows the period’s sender line.

**Order.** It follows the first step’s slice 2, which brings the process token and the settle owner it builds on. It’s one pull request: the period and the settle in the adapter’s settle owner, the allowed list in `server/mcp.mjs` beside the token check, and the sender line.

## Ending the turn at the reply, where live input isn’t proven

For a backend with no passing run of live input after a result, Claude Code on a host first. The turn ends as a finished turn at its reply, and the CLI is stopped with its jobs kept.

```mermaid
sequenceDiagram
  participant H as The Claude Code CLI
  participant S as Postbox
  participant J as The background job
  H->>J: run_in_background
  H-->>S: the reply’s result. Only shell jobs still run
  S->>S: ends the turn as finished: the reply is done, and its mentions wake
  S->>H: SIGKILL to the CLI’s group, keeping every tool shell
  Note over S: Running.busy() is false, and messages arrive
  loop every 5 s, while a kept job exists
    S->>J: is its process group still there?
  end
  J-->>S: gone
  S->>S: records the job’s end and one wake, in one commit
  S->>H: a new turn: “Your background job … has ended. Its output is in …”
```

- **When.** The reply’s `result` has arrived, and everything `on_turn_end` lists as still running is a shell job: a `run_in_background` Bash call, or one moved to the background at its timeout. With a background subagent or a Monitor running, see “When a turn still waits”.
- **The turn ends as a finished turn, not a stopped one.** It ends through `endTurn` with no error, as in the first step: its reply is `done`, its @-mentions wake, it goes back to its wakers, its lint and checks run, a scheduled wake’s turn settles as done, and nothing reads “Stopped”. A result with `is_error` still fails the turn. So the adapter needs a way to end the CLI that isn’t the turn’s abort signal: today `done()` returns early on an aborted signal, before the result’s error is read (`claude-code.mjs`). No stop is recorded and no stop reason is added.
- **Ending the CLI.** Only the process half of Send now is reused: `stopTurn`’s `keep`, with every listed job. It signals the CLI’s own group and no tool shell:
  - a job whose shell is found is kept in that shell’s group;
  - a job it can’t tell apart is kept with every unmatched shell, as Send now keeps it. So a gate that ran in the foreground, was fixed, and runs again in the background ends the turn like any other. Which shell is the job’s decides what its row is called and what its Stop reaches, never whether work is lost;
  - a listed job with no shell left has already ended, and its end and wake are recorded at once;
  - no shell is killed. At the result no foreground call is left to stop, so a shell that matches no job is left running, with no row and no Stop. That’s a change to `stopTurn` for this caller alone: Send now in the middle of a turn keeps killing the other shells.
- **The note at the next turn.** Every job kept at a reply gets Postbox’s counter-note, since the resumed CLI will say the job was stopped, and an agent that believes it runs the job again. Today’s two variants both name a stop, which would be false here. This path’s words: “Your background job … is still running: your turn ended at your reply, and the job runs on. If your CLI says it was stopped, that’s only because the process that started it has ended: it wasn’t stopped. Its output is in …. You’re woken when it ends.” The wake carries the same correction.
- **The wake.** When the kept-jobs poll sees a job’s group gone, Postbox records the end and one wake in one commit, sent the way a scheduled wake is delivered (`server/scheduled-wakes.mjs`). It’s an inbox entry with no schedule line and no Cancel, and it doesn’t count toward the agent’s 20 scheduled wakes. It carries the text the agent is told today: the job’s id, its command and its output file’s path. The agent reads the file with its own tools.
  - It goes only to the agent that started the job, counts as no hop, and raises no “needs you”.
  - A restart between seeing the end and sending the wake sends it once.
  - A job the person stopped wakes no one. The agent hears of it at its next turn, as today.
  - A job Postbox stopped at a clean shutdown, or recorded as stopped at a start after a crash, wakes its agent once after the start, and says which.
  - Send now’s kept jobs wake their agent the same way, since they’re the same record.
- **Shutdown and restart.** A clean shutdown stops kept jobs (`stopKeptJobs` in `server/kept-jobs.mjs`, called from `server/shutdown-turns.mjs`), and a start after a crash records them as stopped, saying they may still run (`expireStaleJobs` in `server/job-records.mjs`). That stays, with the first step’s wake after the start, for the same reason: the agent is idle, and its guide says it’s woken when the job ends. The shutdown waits up to 5 s for the jobs it stopped to go: a process started with `&` ignores SIGINT, and the SIGKILL that follows 3 s later runs on a timer that doesn’t hold the process, so Postbox would exit first and leave the job, a dev server say, running beside the copy the agent starts again after the start. A second Ctrl-C joins the close already under way, and one a second or more after the first says what the close waits for (`bin/postbox.mjs`). A job already gone when the shutdown looks ended by itself, and is recorded as ended: one its agent’s own command left wakes its agent, and one the person kept is told at the agent’s next turn.
- **What the step adds.** Not a marker in the environment, strict binding, an output tail read by Postbox, a new item in the room, a tool or a protocol message. It does add these, none of which `main` has:
  - a finished end for a turn whose CLI Postbox ends, above;
  - `stopTurn`’s keep without the kill of unmatched shells, for this caller;
  - the kind of each job. A Monitor is recorded as a job like any other today (`claude-stream.mjs`, `server/harness-tools.mjs`), so telling that everything listed is a shell job needs the job to carry its tool;
  - the wake at a kept job’s end, and after a shutdown or a start;
  - the counter-note’s words for this path.

### Checks before it’s built

Run on 15 December 2026 on an EC2 host (Ubuntu 24.04, Linux 7.0, Claude Code 2.1.339), with a 90-second job that wrote a line a second and logged each start: three runs, two on Haiku 5.5 and one on Opus 5.5.

| Check | What a pass shows | Result |
|---|---|---|
| The CLI is stopped after its `result`, while a `run_in_background` job runs | The job survives, and its output file keeps filling. Also what else sits under the CLI then, such as hooks or MCP servers, and whether any leads a process group of its own. #126’s recording stopped the CLI in the middle of a turn, not after a result | **Passed**, 3 of 3. With SIGKILL to the CLI’s group right after the result, the job went on at a line a second to its last line. The job is two process groups, not one: the tool shell leads one, and `bash job.sh` another under it, so both are kept. The MCP servers were in the CLI’s own group and went with it |
| The session’s next turn, after that stop | It resumes, with a task id in its history that no CLI will ever report. The check records what the resumed CLI says about that task (#249), and that the agent, given Postbox’s counter-note, doesn’t run the job again | **Passed**, 3 of 3. The resumed CLI sends a `task_notification` with status `stopped` and reason `unfinished_at_resume`. Given Postbox’s note, each agent looked at the process and the output, said the job was still running, and didn’t start it again. After its end, each read its last line |

If either fails, this section isn’t built as written, and this document says what was seen.

## What an Antigravity command leaves running

Antigravity says nothing of a process one of its commands puts in the background (`nohup yes > /dev/null 2>&1 &`). On macOS it went on after the turn, and after its agent was deleted, and Postbox had no record of it ([#1606](https://github.com/HJeon139/postbox/issues/1606), tried with a real agent on 17 December 2026). The owner, that day: “We've had issues in the past where zombie processes used cpu by holding `y` or looping forever.”

**How it’s found.** agy runs each command in a process group of its own, led by the command’s shell. The shell is gone in under a quarter of a second, and what it left has process 1 as its parent, so following parents finds nothing. But a process keeps its group’s number for as long as it runs. So Postbox’s `PreToolUse` hook, once a call is allowed, adds a line to the command that writes the shell’s number down (`server/remote/host/agy-group.mjs`). As the command ends, Postbox looks at what’s in that group (`server/adapters/agy-leftovers.mjs`).

```mermaid
sequenceDiagram
  participant A as agy
  participant H as Postbox’s hook
  participant S as The command’s shell
  participant P as Postbox
  A->>H: run_command, allowed as any other
  H-->>A: the same command, after a line that writes its group down
  A->>S: runs it, in a group of its own
  S->>S: writes its number, starts a loop, exits
  A->>P: step DONE
  P->>P: who is still in that group? The loop: a job it keeps
```

**What happens to it.** It’s a job Postbox keeps, as after a Stop that keeps one:
- **After a turn it stays,** since it may be a dev server. Its row is in view with a Stop, and the agent’s next turn says it’s running, and how to end it.
- **When it ends by itself, its agent is woken once** ([#1614](https://github.com/HJeon139/postbox/issues/1614)), as a host’s job wakes its agent (“Hosts”), since no CLI is left to report it. The wake goes to the agent that started it, as a check, and the note that it still runs is taken back. One the person stops, and one stopped as its agent leaves, wake no one. One a clean shutdown stops, or a start after a crash no longer follows, wakes its agent once after the start, and says which, as “Ending the turn at the reply” rules for every kept job.
- **When its agent is deleted, it ends.** A temporary agent’s ends as it leaves, before its worktree goes, or it could still write there.
- **Never another’s.** Only what was in the command’s own group as it ended counts. If the group’s number has gone to another process since, its leader isn’t the one it was, and it’s left alone.

**What isn’t found:**
- **A process that leaves its group,** as `setsid` does. Nothing leads back from it to the agent.
- **Run everything with nothing turned off,** which runs without Postbox’s hook.
- **On a host.** A Linux host’s two loops were gone when checked, for a reason not known, so nothing is recorded there.
- **A shell with other words,** such as fish, where the command runs as it was written.

**What it costs:** agy tells the agent “A pre-tool hook changed the arguments of this tool call before it ran”, about 25 tokens a command, and Postbox lists the computer’s processes once as each command ends.

## When a turn still waits

A wait that costs the agent its messages needs a real risk, and says what it protects against. With live input none is left after a reply. On a backend that ends the turn at the reply, these are the only ones left:

| The turn waits | What the wait protects | What removes it |
|---|---|---|
| Before the model’s reply | Nothing to protect: the model is at work, and that’s what busy means. A message for it waits in its queue | Not a wait this design removes |
| A background subagent is still running | The subagent runs inside the CLI’s own process, with no process of its own to keep. Ending the CLI ends it, and its work is lost, as the two review rounds of [#1714](https://github.com/HJeon139/postbox/issues/1714) were | Live input for that backend |
| A Monitor is still running | A Monitor’s lines reach the model only through the CLI that started it. Its script would survive the CLI, but nothing would read it, so the watch the agent asked for would be silently gone | Live input for that backend |

Both of the last two are bounded at 2 h (`QUIET.backgroundMax`), which a turn on a host has today (#847). A host is where this applies, and Claude Code on this computer only if its first step can’t be built, with Postbox’s own timer. Past it the turn is stopped as hung, naming the task, as `server/remote/turns-background.mjs` does today, and its agent is woken and told what was stopped. The 2 h count from when the task was first listed, or from a subagent’s last word if that’s later. The bound protects against an agent deaf for good behind work inside its CLI that hung. The person’s Send now still ends such a wait at any moment.

**What reaches the 2 h on a host** (found on 15 December 2026, on 2.1.339). Two things ended a subagent there much sooner:
- **The CLI’s own ceiling.** On a host its stdin is closed, so after 10 idle minutes it stopped the subagent, sent its result and exited 0: a turn that looked like a success, with its agent never told. Postbox now sets `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS` to `0` there, so its own bound is the only one. If the CLI stops one anyway, the agent is told, as at any other loss (“A process that ends by itself”).
- **The quiet rule.** With stdin closed, the CLI holds the turn’s `result` back until its subagents end, so Postbox didn’t count the turn as waiting on background work, and 15 quiet minutes stopped it as hung. The end of the agent’s last message (`stop_reason: "end_turn"`) now counts as its reply, and a subagent’s own lines don’t count as the agent at work again.

Nothing else waits. In particular, a turn never waits because Postbox couldn’t tell which process is a job’s.

## The order, and what each backend does until its step

Each step is its own change, with its own checks, and lands in this order. The order follows the evidence: the measured wait first, by the fix that has a passing run; then the same wait where it’s already bounded; then the wait that’s reasoned from a probe; then the backend where no message waits today.

| Order | Backend | Its step | Until it lands | The bound until then | After it |
|---|---|---|---|---|---|
| 1 | Claude Code, this computer | Live input | Today’s wait | None | No wait after a reply |
| 2 | Claude Code on a host | Ending the turn at the reply, kept by the daemon. Live input isn’t proven on a host: the daemon has no channel that sends input to a running harness (`tests/fixtures/delivery-routes.md`, the backend table) | Today’s wait | 2 h (#847) | Free behind shell jobs. A subagent or a Monitor: at most 2 h |
| 3 | Kiro and Antigravity, here and on a host | Ending the turn at the CLI’s exit | Today’s wait for an unredirected `cmd &`. A redirected job already frees the agent, with no wake | None on this computer. Not verified on a host: see “The problem” | Free at the reply, with a wake |
| 4 | Codex, here and on a host | Keeping background work at the turn’s end | No message waits behind a background job, since none survives the turn: the guide says to run the command in the foreground, and a message waits for that call | The command’s run | Background work is kept, with a wake |
| 5 | Live input for a backend above that ends its turn at the reply, once it’s proven there | Live input | The two waits in “When a turn still waits” | 2 h | No wait after a reply |

Kiro, Codex and Antigravity run on hosts (`server/adapters/adapter.mjs`, the `remote` capability). Each gets its step on a host in the same change as on this computer.

### Hosts

Built for Claude Code. Before it, a turn on a host waited up to 2 h.
- **The laptop decides, and the daemon keeps.** Postbox on the laptop already reads the turn’s stream, so it applies the rule of “Ending the turn at the reply” (`server/adapters/claude-host-jobs.mjs`) and sends the daemon’s `stop` with the jobs to keep. A message can reach an agent only while the laptop is up, because delivery runs there, so nothing is lost by deciding there.
- **What the laptop has read may be old,** when it was away as the result came, or reads a turn from its start after a restart. The CLI may be at work again since, reporting its job’s end. So the `stop` says how far the laptop had read (`at`, an offset of `out.jsonl`), and the daemon ends nothing if the turn has written more, or if one of the jobs has ended, which the CLI is about to report. The laptop hears those lines and decides again at each.
- **The daemon’s stop gains `keep`** (`daemon-jobs.mjs`): it records each job’s process groups in `~/.postbox-remote/jobs/<turn>.json`, then sends SIGKILL to the runner’s group. The record isn’t in the turn’s folder: a daemon of an older version can still run on the host after an upgrade (#759), and it sweeps every turn’s folder of what it doesn’t know. A run on a real host lost a record that way, and the agent was told its job had ended while it ran. A job is its tool shell’s group and every group under it (`proc-jobs.mjs`), each matched later by when its leader started. If the host’s processes can’t be listed, the turn runs on: a job is never lost to a guess.
- **The CLI is killed only once the turn has been quiet for a second** (`KEEP_QUIET_MS`). Claude Code appears to write its session file through a queue a little behind its output, and all of it only as it exits, which a SIGKILL skips. Killed at once, it could resume without the reply the person has read. How far behind it runs isn’t documented. In the session files of 15 killed turns of 15 December, 12 through Postbox and 3 killed on the host itself with no wait, the last reply was there before the next message in all 15; the time from result to kill wasn’t recorded. The second is on a timer, so no other turn’s message waits for it.
- **Nothing watches a job on the host, and no end is stored there.** Whether a job runs can be read from its groups at any moment, by this daemon or a later version’s, so the laptop asks every 5 s while connected, and at once at each welcome (`server/remote/turns-jobs.mjs`). An end that came while the laptop slept or Postbox was down is found then. A host with no record says so (`no-jobs`), and the agent is woken to check for itself, never told that the job ended. An earlier draft had the daemon poll its groups, store each end and wait for an acknowledgment, with five messages; this has three, and no state that can be lost or sent twice.
- **The job’s end and its agent’s one wake are written together** on the laptop, so a restart finds both or neither. The host stays connected while a job is left there.
- **The person’s Stop wins over the keep,** whenever it comes: pressed as the turn ends, it stops the jobs too.
- **A job has a Stop of its own** once its turn has ended, asked again until the host says the job is gone. Deleting the agent’s session stops its jobs, where the host is connected; removing Postbox from the host stops every job it kept, and a host with one can’t be renamed.
- **Not built: Send now on a host keeps no jobs.** It interrupts a turn before its reply, and stops the turn’s jobs with it, as Stop does.
- **Kiro’s step on a host runs in the daemon:** it reads the runner’s group after the harness’s `exit`, and again 1 s later, as “Kiro and Antigravity” says.
- **Codex’s step on a host runs in the daemon too:** the signals by pid, each checked against its start time, as “Codex” says.

```mermaid
sequenceDiagram
  participant L as Laptop (Postbox)
  participant D as Host daemon
  participant J as Job on the host
  D-->>L: the turn’s stream, with its result and a shell job still running
  L->>D: stop, keeping the job
  D->>D: waits a quiet second, records J’s groups, then SIGKILL to the runner’s group
  D-->>L: jobs: J is running. The turn ended
  Note over L: The agent is free, and messages arrive
  loop every 5 s while connected
    L->>D: jobs?
    D-->>L: running
  end
  Note over L,D: the laptop sleeps, and the link drops
  J-->>J: ends
  Note over L,D: the laptop reconnects
  L->>D: jobs?
  D-->>L: J has ended
  L->>L: records J’s end and one wake, in one commit
```

The protocol messages: `stop` with `keep`, `jobs` (asked by the laptop, answered by the daemon) and `job-stop`. A daemon that takes them says `keepsJobs` in its welcome; with one that doesn’t, the laptop keeps the wait and its 2 h bound. That follows the welcome-field pattern `claudeChecks` uses (`server/adapters/claude-code-remote.mjs`, and remote-hosts.md, “Postbox and the daemon”). While a host is disconnected its jobs read as last seen at a time, never as an alarm.

Run on a real host on 15 December 2026, through Postbox and over ssh, with Claude Code 2.1.339: an agent starts a 90-second job and replies, and is asked a question 20 seconds into it. The job logs its own start and end.

| | The question was answered after | The job was still running | The agent reported the job’s result |
|---|---|---|---|
| `3712e38bb`, without this step (Haiku 5.5 four times, Opus 5.5 once) | 75 to 77 s | No | 6 to 7 s after its end |
| `ea9b20b31`, Haiku 5.5 | 16 s | Yes | Once, 8 s after its end |
| `ea9b20b31`, Opus 5.5 | 3 s | Yes | Once, 7 s after its end |
| `ea9b20b31`, Haiku 5.5, with the daemon of `3712e38bb` left running on the host | 7 s | Yes | Once, 5 s after its end |
| `ea9b20b31`, Haiku 5.5, with Postbox stopped before the job ended and started after | Not asked | | Once, 5 s after Postbox was back |

These runs were before the quiet second was added, which holds the agent for about a second more after its reply.

What’s still to check for Kiro on a host: what a turn does today while an unredirected `cmd &` runs, and Kiro’s own check. For Codex on a host: Codex’s own check.

### Kiro and Antigravity

These CLIs exit by themselves after the reply, and Postbox sends no signal at a normal end. The wait is only the held `close`.
- **The turn ends at the terminal event and `exit`, not at `close`.** The terminal event is Kiro’s `runFinished` or `runError` (`kiro-cli.mjs`; `runError` sets no `finished` today, so the step treats it as terminal too), or Antigravity’s `result` event.
- **When the terminal event lags `exit`,** Postbox keeps reading stdout for up to 2 s. If the event arrives, the outcome follows `main`’s order for a closed CLI. If not, the turn ends as `main` ends a CLI that exited without its final event: the reply read so far is kept, and the turn fails with the exit error.
- **The pipes stay drained.** Postbox doesn’t close its ends of the CLI’s stdio, because a job writing to a pipe with no reader gets SIGPIPE and dies: a probe killed a backgrounded `echo` that way, status 141 (during #1615’s review). Postbox reads each pipe to EOF and discards what comes after the turn’s end. So the job runs to its end exactly as on `main`, where the turn would have waited for it.
- **What’s kept is what’s left.** After the CLI’s exit, whatever is still in its process group is work the turn left running. Nothing is signaled, as on `main`. The group is recorded as one kept job, with the command of each member as its label, only if it’s still there at a second read 1 s later, so a helper that outlives its CLI by milliseconds wakes no one. The turn’s end doesn’t wait for that read.
- **The wake** is the one in “Ending the turn at the reply”, when the group is empty. Its text names no output file: a job that redirected its output is the agent’s to read, and one fed through the CLI’s pipes had its output discarded, which the wake says.
- **Stop is `main`’s Stop.** It kills the turn’s group, background work included, between the CLI’s exit and its `close` too.
- **Antigravity’s commit at the turn’s end** (#1709) would run at `exit` while the job still writes in the agent’s worktree, so it would take only what the job had written by then. Whether that commit waits for the kept group to empty is decided in the step’s own change.

Its live check, per CLI: at a normal end, does the CLI exit with `&` and `nohup` work left in its group? Does `close` fire while an unredirected `cmd &` runs, or only when it ends? Does a turn with no background command leave nothing in the group?

### Codex

Codex’s turn already ends at the reply, so no message waits. What’s missing is the job: Postbox stops the app-server’s whole group at each turn’s end, so an agent that wants a long command to finish has to hold its turn open for it.
- **At the turn’s end the app-server is still alive,** so its group holds two kinds of member, and the parent tells them apart:
  - **Background:** a member whose parent is init or the subreaper, and whose start time falls inside the turn. Its shell exited and left it running, which is what `cmd &` and `nohup cmd &` do. A fake harness running `/bin/sh -c 'node -e … & echo $!'` showed the shell living 4.7 to 4.9 ms and its child’s parent becoming pid 1, in the group the shell had (during #1615’s review). It’s kept, with its descendants.
  - **Everything else:** the app-server, its helpers and any call still running. It’s stopped, as on `main`.
- **A group that holds a kept member can’t take a group signal,** so each other member is signaled by its own pid: SIGINT, then SIGKILL after `GRACE_MS` to whatever a fresh read of the group still shows, kept members and their descendants spared. Before each pid signal Postbox reads that pid’s start time again and skips one that changed, since a reused pid is the risk of signaling by pid. The local `ps` read (`listProcesses`) gains `lstart` for this.
- **A group with no background member** gets the group signal `main` sends.
- **The wake** is the one in “Ending the turn at the reply”. `TURN_ENDS` goes from Codex’s guide in the same change.

Its live check: does the app-server end a turn while a backgrounded child runs, and what does it do to that child? Is a backgrounded child still in the app-server’s group, with init as its parent? Does a turn with no background command keep nothing?

### Live input on the other backends

The first step’s design is the native fix on any harness that can take a message while its background work runs: nothing is stopped, subagents and Monitors are covered, the harness reports each task’s end itself, and no wake from Postbox is needed.

designs/508/delivery-routes.md, “Model turns and a live backend execution (A′)”, names the state `background-wait`; its “Caller sweep: one lifetime used for two facts” makes it “eligible only through proven live input”. So a backend gets it only with a passing run of its own after a result. Today that’s the Claude Code CLI on this computer alone: Codex’s `turn/steer` is recorded only at a turn’s start, Kiro and Antigravity have no input route recorded, and every route on a host is unverified (`tests/fixtures/delivery-routes.md`, the backend table). Where it’s proven and built for a backend:
- the backend takes live input in place of ending the turn at the reply;
- the waits in “When a turn still waits” go, for that backend;
- the 2 h bound on a host’s waiting turn goes, for Claude Code there.

## What the room shows

No step adds a surface. A job already has its row under its reply, with its Stop, whether its CLI is alive or Postbox kept it, and shows its end there. Where Postbox sends a wake, it’s an inbox entry like any other.

One line changes, because it’s wrong. An agent with a job running and no turn reads “waiting on a job: …” (`jobOf` in `shared/agent-state.mjs`, `stateWords` in `app/js/agents.mjs`). That state is reached only when no turn runs, so it’s already said of a free agent on `main`, after Send now or a Stop that kept jobs. The agent isn’t waiting on anything, and a person or an agent who reads “waiting” would hold their message back. The state reads “job running: …” on every backend, in the first step’s change, which also updates the two docs that name the state: designs/rooms-at-scale.md, “Live state: what each agent is doing”, and designs/architecture/services.md, “Delivery and Turns, built as the inbox”. Where a turn is still held by a subagent or a Monitor, it keeps its running step, “Waiting for a background subagent” or “Waiting for a background job”, which is true of it.

Stopping a job:
- **The person** stops any listed job with its row’s Stop.
- **An agent** has no Postbox tool for it, and gets none. It stops a job it started the way it stops any process, with its harness’s shell tool, under its persona’s mode.

## The guide and intent.md

- **A backend whose step has landed** is told that background work is fine, since it’s woken when it ends. It’s true under both fixes: with live input the harness starts the turn that reports the job, and otherwise Postbox sends the wake. For Codex it replaces `TURN_ENDS`.
- **Claude Code on this computer** is told in two places (`server/adapters/guide.mjs`), which its adapter asks for with `jobsWake`:
  - `LONG_COMMANDS`, a section of the system prompt: start a long command with `run_in_background` and no `&` or `nohup` in it, don’t wait for it in the turn, and say what’s running and what’s left to do before ending the turn. The turn its end starts took no one’s message, so its reply goes back to no one (`server/reply-back.mjs`), and the agent is told to @mention whoever waits for the result.
  - `JOBS_WAKE`, a sentence in each turn’s message in a room. The line before it said nothing wakes an agent to do what it left for later, which was no longer true. It also reaches a conversation whose system prompt Claude Code recorded before the section existed. An agent alone in such a conversation is told only after a compaction.
  - A job Postbox kept after a Stop or Send now is the exception: its CLI is gone, so its end starts no turn. The notice about it (`server/job-records.mjs`) says so, and to use `schedule_wake`.
- **Why the first step wasn’t enough without it.** Claude Code’s transcripts of the UAT runs of 14 December 2026 (CLI 2.1.339) have 31 calls of a minute or more, in 11 sessions, that waited for something, 165 minutes in all, as `heldWithin` in `tools/uat/full-check-log.mjs` counts them. Most were `until grep -q … ; do sleep 10; done` on a job the agent had started itself. One agent wrote that its turn “would otherwise end with nothing to bring me back”. Others had put `( … ) &` inside a background call, so Claude Code reported the wrapper’s end. Which Postbox version those runs used isn’t recorded here.
- **Claude Code on a host that can keep jobs** is told the same two things, since Postbox wakes it.
- **A backend whose step hasn’t landed** keeps what its guide says today, with one wait it no longer needs a helper for: a pull request’s checks. `schedule_wake { checks }` takes the pull request, as its URL or `owner/name#12`. Postbox reads its checks once a minute with the person’s `gh`, between turns, and wakes the agent once, when none is pending, with what they found (`server/checks-wake.mjs`). The same read asks GitHub for the pull request’s reviews and labels added or removed since the wake was scheduled, and the first of them wakes the agent too, saying what it was and what the checks show; checks that had all ended before the wake was scheduled aren’t news, so an agent whose checks passed calls it again to wait for its review (#2643). There are two exceptions. One is the agent’s first wait on that pull request that Postbox knows of: there, checks that had ended with one failed or canceled are news, and the first read that finds none still running wakes the agent with them, since an agent whose CI failed during the turn that pushed would otherwise wait out the limit, told not to look. The other is a check `gh` gives no end time, as it does a commit status (Prow, Jenkins): it is news once it shows something other than the latest read of it by the agent’s earlier waits on that pull request, which a wait none of whose reads could read the checks hands on (`hear`, in `server/checks-wake.mjs`), so a status that failed between that read and the call wakes the agent at the first read. With no such read, on a first wait or after earlier waits none of which read the checks, what this wake’s first read sees is the baseline instead, and at that first read such a check is news only on a first wait, since it can’t be told from one that just ended. The schedule keeps the baseline (`seen`), so it holds across a restart. The baseline is there because, without one, a check with no end time would count as new at every read, so on a repository with one commit status each wait for a review would fire at its first read: a turn a minute, with the guide’s advice to call again after green. What this misses is a status that runs again and ends as the baseline shows it; that wait still ends at a review or its limit. No checks at all is news only on a first wait, whose first read wakes the agent to say the pull request has none, as every wait did before, and on a wake scheduled before #2643, which has no `since` and reads only the checks, as every wait did then; a later wait on it waits for a review. Only reviews by the repository’s owner, members of its organization and its collaborators are news: GitHub’s `authorAssociation` OWNER, MEMBER or COLLABORATOR (`REVIEWERS` in `server/checks-wake-gh.mjs`). Not every member or collaborator can write: either can have read access only. The reviews a waiting agent acts on are its team’s and the maintainers’; one by anyone else is for the person to weigh, not a cue for the agent’s next turn. MEMBER is any member of the repository’s organization, who may hold only read access; the timeline gives no closer sign. A label change takes triage access, so every one is news. The wake’s note reaches the agent under “Your note”, as if the agent had written it, so the text in it that is GitHub’s own, a reviewer’s login, a label, a check’s name and the reason `gh` gives for a read it couldn’t make, is quoted safely, after “from GitHub, not from the room”, “named on GitHub” or “gh said” (`quoted`, in `describeNews`, `summarizeChecks` and `pollChecks`). A new checks wake’s news starts at the latest read of the same agent’s last checks wake on that pull request that could read the news while the wake still waited, or, where no read of that wake could, where that wake’s own news started, with what it was told there (`hear`, in `server/checks-wake.mjs`), so a review between one firing and the next call, or during an outage of `gh` or GitHub, isn’t lost (#2706). Its checks start apart from its news (`checksSince`, #2714): at the latest read of that wake that could read the checks, or, where none could, where that wake’s own checks started, so a check that failed while only the news could be read is still news to the next wait, and checks that had ended by a read that could read only the checks, which woke the agent with them, are no news to the next wait, as after a read of both. The schedule keeps `checksSince` only where it differs from `since`, and a wake with none starts its checks where its news starts (`checksStart`, in `server/checks-wake.mjs`). A wake none of whose reads could read the checks hands on whether it was a first wait too. A read whose wake was canceled or ran out while `gh` ran doesn’t count, so what it found reaches the next wait, unless no read before it counted: then the next call starts from itself, as after a wake canceled before it read. Where the next wait’s news and checks start is kept in memory, so after a restart a new wake starts both from its call; a pending wake keeps its own on its schedule, so they hold across a restart. Each starts at the start of that read’s second, since GitHub’s times are whole seconds, and GitHub’s `since` leaves out its own second, so Postbox asks from the second before and drops what’s older itself. What the last read found in that second, which it told the agent or had told it already, isn’t news again (`told`). The integrator’s review and label change on two such pull requests went unheard for 90 minutes on 24 December 2026, until the person nudged: nothing else tells an agent of a review on GitHub. The cost is two `gh` calls a minute for each waiting wake, the checks and GitHub’s GraphQL, for as long as it waits for a review: up to `in_minutes`. The two are read on their own: one `gh` can’t answer is tried again, and only the third such read in a row wakes the agent, saying which it couldn’t read and what the other showed; checks that ended wake it at once all the same, and a pull request that doesn’t exist wakes it at once. Where `gh` isn’t installed, the tool refuses `checks`. `in_minutes` is the wake’s limit, 360 if left out. The guide tells Codex, Kiro and Antigravity agents to wait for checks that way. A lead that looked at its checks with timed wakes spent a turn on each look, and found nothing new in 5 of 5 rooms (tests/uat/e2e/experiments/steering, `waste-ci-poll`).
- **designs/intent.md** states the rule under “Function first”, says in its sessions row that background work isn’t busy, and says in its scheduled-wake row that a kept job’s end wakes its agent. Each marks what’s planned.

## How it’s tested

The first step, live input for Claude Code on this computer:
- **The room outcome, through the normal turn path,** with the recorded streams of `tests/fixtures/delivery-routes/` and a fake CLI that holds stdin open. #1614’s recorded stream, where the message waits, is the baseline, and the test fails on `main`.
  - A turn whose result lists a job still running ends at its `result`, with its reply `done`, and the process stays.
  - An @-mention in that reply wakes its agent, and the turn goes back to its wakers.
  - A result with `is_error` still fails the turn.
  - A room message reaches the agent while the job runs, as a new turn in the same process.
  - The job’s end starts a turn the CLI began, and its reply is the agent’s.
  - A message and a job’s end that arrive together make two turns, one after the other.
  - A result that lists nothing still running closes stdin, and the CLI exits.
  - The same with a background subagent, and with a Monitor: the agent is free.
  - An agent whose jobs a clean shutdown stopped is woken once after the start.
  - A Postbox tool call in the second turn of a process runs, a CLI-started turn’s write is accepted, and a call after Stop or after the process exits is refused.
  - A change of model while a job runs: a turn in the old process succeeds with its token and shows no model mismatch; after the job ends and the process exits, the old token is refused, and the next turn runs in a new process with the new model.
  - A write and a CLI `init` in the same tick, in both orders, open one turn each and deliver the message once.
  - With barriers: the pipe closes before the replay, and the entry goes back to `waiting`, not a resend; it closes after the replay, and the entry reopens once as a resend; Postbox crashes between the replay and the result, and the entry reopens once with its resend note. The entry stays `taken` until settlement, and a reopened entry has no `acceptedAt` until its own replay.
  - Exit with no `result` settles the open turn once by #2098’s classification; exit after a `result` settles nothing and leaves a newer turn running.
  - A task event dropped while the latest `background_tasks_changed` is empty still closes stdin, and one with a waiting id keeps it open.
  - With the recorded `/loop` run, stdin stays open while a wakeup is pending, a wakeup’s replayed prompt marks no inbox entry, each wakeup’s turn is a CLI-started turn, and stdin closes at the result after `ScheduleWakeup` `{"stop": true}`; it fails on slice 1 without the loop rule, with the recorded closed-stdin run as the reason.
  - A crash between turns revokes the token and wakes the agent once, naming its jobs.
  - A Monitor turn that posts nothing leaves no item in the conversation.
- **`tests/process/`, with real processes:** Stop of a running turn reaches the live process and its shells, and a job’s own Stop reaches it while no turn runs.
- **Unit tests:** the one queue per process, and the agent’s state words.
- **A browser spec** for “job running: …” on a free agent, run plain and with `POSTBOX_STREAM_LAG=300`.

What agents do with it is their choice, so only a run with real agents shows it: the [`longcheck` scenario](../../tests/uat/e2e/scenarios/longcheck.md) has an agent run a four-minute check while the person, then another agent, sends it a question. `long-command-waits` says how long its turn was held and how long each message waited, `message-held-by-wait` finds a message that waited behind it, and `check-result-dropped` finds an agent that ended its turn and never came back to the check. It runs on each harness: a Codex, Kiro or Antigravity agent gives the check to a temporary agent ([`child-sessions.md`](child-sessions.md), “A long command”), and a check that one ran counts as its parent’s. No run has been made yet.

Ending the turn at the reply:
- **The room outcome, through the normal turn path,** with recorded Claude Code streams.
  - A turn whose result lists only shell jobs ends at its `result`, and its reply is `done`, not stopped.
  - An @-mention in that reply wakes its agent, and the turn goes back to its wakers.
  - A result with `is_error` still fails the turn.
  - The agent’s next turn is told its job runs on, and not that anyone stopped its turn.
  - A room message reaches the agent while the job runs.
  - The job’s end wakes the agent exactly once, including with a restart between seeing the end and sending the wake.
  - A job stopped by a clean shutdown, and one recorded as stopped at a start, each wake their agent once after the start.
  - A turn whose result lists a background subagent or a Monitor doesn’t end early, and is stopped at 2 h with the agent told.
- **`tests/process/`, with real processes:**
  - the same command run in the foreground earlier in the turn, then in the background: the turn ends, and the job survives;
  - two background jobs with the same command: both survive, and each wakes once;
  - a listed job that has already exited: its end and wake are recorded at once;
  - Send now in the middle of a turn still kills the turn’s foreground shells.
- **Unit tests:** the wake counts as no hop, raises no “needs you”, and doesn’t count toward the 20 scheduled wakes; a job the person stopped wakes no one; the agent’s state words.

Each later step adds its own, on the same pattern:
- **Hosts:** a fake daemon through a kept stop, a disconnect, an exit while away and a reconnect, a restart, and an old daemon’s welcome, which keeps the wait (`tests/remote-turns-jobs.test.mjs`); the daemon itself (`tests/remote-daemon-jobs.test.mjs`); and the process groups with real processes (`tests/process/remote-host-jobs.test.mjs`).
- **Kiro and Antigravity:** a fake harness in both stdio layouts. With `cmd` unredirected, the turn ends at `exit`, the job keeps writing, isn’t killed by SIGPIPE, and wakes its agent once. A CLI that exits without its terminal event fails the turn after 2 s with the reply read so far. A helper gone at the second read wakes no one.
- **Codex:** a mixed group, where the background member survives and a foreground child stops, each signaled by its own pid. A child started during the grace period is reaped. A reused pid is skipped.

## Later, not part of #1614

None of these stops messages piling up behind a background job, so none is part of #1614 or blocks a step above. Each needs its own evidence and its own issue before it’s built, and the earlier draft’s detail for each is in this file at [f749d8aed](https://github.com/HJeon139/postbox/blob/f749d8aed2c3ec4062b19a5ee9e6dcc683f8439a/designs/architecture/background-processes.md).

- **Whose process is this?** ([#1606](https://github.com/HJeon139/postbox/issues/1606)). Processes that escape a harness’s group, after `setsid` or as the orphan of a tool shell that led its own group, belong to no session Postbox can name. The earlier draft marked every harness process with `POSTBOX_SESSION` and `POSTBOX_TURN` in its environment and scanned for them (`ps -E` on macOS, where Apple’s own binaries hide their environment; `/proc/<pid>/environ` on Linux). That is #1606’s design to make. Until then such a process is what it is on `main`: untracked, with no wake. Ending the turn at the reply adds one small source of these: a tool shell that matches no listed job is left running at the reply, where on `main` the live CLI still owns it.
- **Processes Postbox can see but can’t stop or wake for.** The earlier draft showed them in the room as “informational”. A row nobody can act on isn’t added (AGENTS.md, “No unactionable alarms”).
- **Telling one job’s shell from another’s exactly.** The strict rules (one matching shell, started inside its call, no other call with the same command) would sharpen a job’s label and its Stop. They never decide whether a turn ends. Worth building only if the lenient keep is seen to stop the wrong job.
- **An output tail in the wake.** Postbox reading a job’s output file needs the checks that keep it from reading a file the agent’s Read rules deny. The wake names the file, and the agent reads it.
- **`tmux`.** A session started with `tmux new -d` outlives its turn on every backend today. Naming it in a wake needs the marker above.
- **Jobs that survive a Postbox restart.** A kept job is stopped at a clean shutdown, as on `main`. Keeping it across an upgrade means telling a job fed through a CLI’s pipes from one that isn’t (`lsof` at shutdown) and adopting it again at startup.

## When to revisit

- When a live check is run: its result goes in its table here, pass or fail, and a failed check changes its step in the same change.
- If a kept job’s Stop is seen to stop the wrong shell, or a wake names the wrong job, build the exact matching under “Later, not part of #1614”.
- If agents that have the guide’s section still hold their turns open with `sleep`, or leave a check running and never come back to it, the wording isn’t working. Change it against `longcheck` first. Reaching an agent during its turn (#1975) helps less here: a message is read when the call that’s running returns, and one `sleep` loop runs for up to ten minutes.
- If a wait in “When a turn still waits” is measured holding messages after its backend’s step, it moves up the order ahead of whatever is next.
