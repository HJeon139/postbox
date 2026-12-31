# Codex app-server recordings

Where a recording here was made, and what was taken out of it. The rules every fixture follows are in `tests/fixtures/README.md`.

## `late-command.jsonl`

A command that ends after the turn that started it, for #2412: one `codex app-server` session, recorded on 16 December 2026 in a fresh temp folder with gpt-6-luna at low effort, a workspace-write sandbox and approvals set to `never`. `tests/codex-late.test.mjs` replays it.

A small Node script asked Codex to run `sleep 40; echo MARK-END; exit 3` once, and to end its turn as soon as the tool said it was still running. The turn completed at 8 s. The command’s `item/completed` came at 46 s, with its exit code and output, and no turn running. Asked then for the exit code in a new turn, Codex couldn’t say: the end reaches the client, not the model.

The file keeps the turn’s start and end, its messages and the command, 8 lines. Thread, turn, item and process ids are replaced, and the temp folder with `/work`.

## `compact-continue.jsonl`

One `codex app-server` session, codex-cli 0.167.0, recorded on 27 November 2026 for #425, in a fresh temp folder with a read-only sandbox and approvals set to `never`. `tests/codex-compact.test.mjs` replays it to show that a Codex thread goes on after `/compact`.

### What the driver did

A small Node script started the app-server, spoke to it over stdio, and stopped the process it started at the end. In order, it sent:
1. `initialize`, then `thread/start`.
2. A turn, “Remember the word heron. Reply with just OK.” Codex answered “OK”.
3. `thread/compact/start` on that thread. Codex ran it as a turn with one `contextCompaction` item.
4. A turn on the same thread, “What word did I ask you to remember? Reply with just the word.” Codex answered “heron”.

### How MCP servers were kept off

`compact.jsonl`’s session started this computer’s own MCP servers, because `-c mcp_servers={}` didn’t clear them (PR #1807). This one started none:
- The app-server ran with `--disable plugins --disable apps`, which turns off plugin servers and Codex’s built-in apps server.
- For each `[mcp_servers.<name>]` header in Codex’s `config.toml`, it added `-c mcp_servers.<name>.enabled=false`. The driver read the names from the headers alone, and copied no login and no other setting. Codex’s own sign-in was used as it is.
- The driver’s pattern for those headers skips a name that contains a dot or a quote, so such a server would not have been turned off. Its guard covers that case: after `thread/start` it waited 4 seconds, counting `mcpServer/startupStatus/updated` notices, and would have stopped before any model call had it seen one. It saw 0, and the whole session had none.

### What was dropped and replaced

The file keeps 34 of the 39 lines the server sent.
- **Dropped:** `account/updated` (the sign-in mode and plan), every `account/rateLimits/updated` (the account’s usage), and `remoteControl/status/changed` (the computer’s name and an installation id). No test reads them.
- **Replaced:**
  - the thread id with `thr-1`, the three turns’ ids with `turn-1` to `turn-3`, and the item ids (the user messages, the agent messages and the compaction) with `id-1` to `id-5`, each the same wherever it appears;
  - the temp folder with `/work`, and the home folder with `/home`;
  - `instructionSources` with an empty list;
  - the user agent’s operating system version and terminal, as in `compact.jsonl`;
  - the local time in the rollout file’s name, as below.
- **Kept:** both user messages, the agent’s words (“OK”, and “heron” in two deltas), the model’s name, the timestamps and the token counts.

`checkFilePrivacy` in `tools/privacy-check.mjs` finds nothing in the file as committed, and in a copy it caught each planted string: a macOS home path, a Linux home path and an email address.

## `compact-resume.jsonl`

The second part of the same recording, made the same day for #425: a new `codex app-server` process, codex-cli 0.167.0, that resumes the thread `compact-continue.jsonl` compacted. Postbox starts a new app-server for each turn, so its turn after `/compact` resumes the thread in a new process, which the first part, all in one process, didn’t show. `tests/codex-compact.test.mjs` replays it as that turn.

### What the driver did

A second small Node script started the app-server with the same guards as the first part: `--disable plugins --disable apps`, each `config.toml` server turned off by name, a read-only sandbox and approvals set to `never`. It waited 4 seconds after the resume, counting MCP startup notices, and saw 0; the whole session had none. In order, it sent:
1. `initialize`.
2. `thread/resume` on the compacted thread. Codex answered with the thread and its 3 turns: the first turn, the compaction and the turn after it.
3. A turn, “What word did I ask you to remember? Reply with just the word.” Codex answered “heron”.

The thread already held that answer: the first part’s turn after the compaction asked the same and got “heron”. So the first part shows the compacted thread keeps the word, and this part shows a new process resumes that thread and goes on; this part alone doesn’t show the compaction’s summary kept it.

The driver sent `thread/resume` without `excludeTurns`, so the answer holds the thread’s history, and Codex sent a `deprecationNotice` about it. Postbox asks with `excludeTurns: true` (#1705), so its answer would have no history; the turn reads only the thread’s id and model from it.

### What was dropped and replaced

The file keeps 16 of the 21 lines the server sent.
- **Dropped:** `account/updated`, `account/rateLimits/updated` and `remoteControl/status/changed`, as in the first part; `deprecationNotice`, Codex’s note about full-history hydration; and `thread/goal/cleared`, which Postbox doesn’t read. No test reads them.
- **Replaced:**
  - the thread id with `thr-1`, and its first three turns and their items with the same `turn-1` to `turn-3` and `id-1` to `id-5` as in `compact-continue.jsonl`, matched by the real ids in the first part’s stream. The new turn is `turn-4`, and its user message and agent message are `id-6` and `id-7`;
  - both temp folders (the thread’s first one, and this process’s) with `/work`, and the home folder with `/home`;
  - `instructionSources` with an empty list;
  - the user agent’s operating system version and terminal;
  - the local time in the rollout file’s name, as below.
- **Kept:** the resumed thread’s history, the user message, the agent’s words (“heron”, in two deltas), the model’s name, the timestamps and the token counts.

`checkFilePrivacy` finds nothing in the file as committed, and in a copy it caught each planted string: a macOS home path, a Linux home path and an email address.

## `auto-compact.jsonl`

One `codex app-server` session, codex-cli 0.167.0, recorded on 28 November 2026 (UTC) for #674, in a fresh temp folder with a read-only sandbox and approvals set to `never`. It shows what Codex does when a thread grows past its limit: it compacts by itself, inside an ordinary turn, before it answers, and goes on. `tests/codex-auto-compact.test.mjs` replays it.

### The limit was forced

Codex’s limits are far above what a short test reaches, so this session ran with `-c model_auto_compact_token_limit=1000`, set by hand: Codex compacts once a thread passes 1,000 tokens, which every turn after the first does. The compaction is Codex’s own; only the threshold was moved.

A second session, recorded the same day and not committed, ran with `-c model_context_window=21000` instead, and a first message of about 24,600 input tokens, over that window. Codex answered it, and the two turns after it each started with a compaction and answered, with no error and no `contextWindowExceeded`. Its stream also had three `warning` notifications that the skills’ part of the context was over its budget, which Postbox doesn’t read. No test needs that session, so it isn’t here.

### What the driver did

A small Node script started the app-server, spoke to it over stdio, and stopped the process it started at the end. The model was pinned to `gpt-6.2-sol` in `thread/start` and in each `turn/start`. In order, it sent:
1. `initialize`, then `thread/start`.
2. A turn, “Remember the word heron. Reply with just OK.” Codex answered “OK”.
3. A turn, “Reply with just OK.” Codex ran a `contextCompaction` item, then answered “OK”.
4. A turn, “What word did I ask you to remember? Reply with just the word.” Codex ran a `contextCompaction` item, then answered “heron”.

### How MCP servers were kept off

The app-server ran with `--disable plugins --disable apps`, and for each `[mcp_servers.<name>]` header in Codex’s `config.toml` the driver added `-c mcp_servers.<name>.enabled=false`, reading the names from the headers alone and copying no other setting. After `thread/start` it waited 4 seconds, counting `mcpServer/startupStatus/updated` notices, and would have stopped before any model call had it seen one. It saw 0, and the whole session had none.

### What was dropped and replaced

The file keeps 43 of the 50 lines the server sent.
- **Dropped:** `account/updated` (the sign-in mode and plan), every `account/rateLimits/updated` (the account’s usage), and `remoteControl/status/changed` (the computer’s name and an installation id). No test reads them.
- **Replaced:**
  - the thread id with `thr-1`, the three turns’ ids with `turn-1` to `turn-3`, and the item ids (the user messages, the agent messages and the two compactions) with `id-1` to `id-8`, each the same wherever it appears;
  - the temp folder with `/work`, and the home folder with `/home`;
  - `instructionSources` with an empty list;
  - the user agent’s operating system version and terminal, as `(Mac OS; arm64) unknown`;
  - the local time in the rollout file’s name, as below.
- **Kept:** the three user messages, the agent’s words (“OK”, “OK”, and “heron” in two deltas), the model’s name, the timestamps and the token counts.

`checkFilePrivacy` in `tools/privacy-check.mjs` finds nothing in the file as committed, and in a copy it caught each planted string: a macOS home path, a Linux home path and an email address.

Its entry in `tests/single-stream-reply-golden.json` is what the mapper wrote for it when it was added, since the golden holds every recorded turn.

## `network-disconnect.jsonl`

One `codex app-server` turn, codex-cli 0.174.0, recorded on 10 December 2026 (UTC) for #1924 against a local loopback SSE server on `127.0.0.1` that sent `response.created` and immediately destroyed the TCP socket. Nothing left `127.0.0.1`.
- **How it was made:** a standalone Node driver spawned `codex app-server` with `-c model_provider="localtest"`, `-c model_providers.localtest.name="Local"`, `-c model_providers.localtest.base_url="http://127.0.0.1:<port>/v1"`, `-c model_providers.localtest.env_key="OPENAI_API_KEY"`, `-c model_providers.localtest.wire_api="responses"`, `-c model_providers.localtest.stream_max_retries=2`, and `-c model_providers.localtest.request_max_retries=0`. It sent only `initialize` (id 1), `initialized`, `thread/start` (id 2), and `turn/start` (id 3), so the file does not include Postbox’s `mcpServerStatus/list` or `skills/extraRoots/set` exchanges.
- **What Codex emitted:** two `error` retries (`willRetry: true`) with `codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: null } }`, followed by a final `error` (`willRetry: false`) and `turn/completed` (`status: "failed"`), both downgraded to `codexErrorInfo: "other"`.
- **What was dropped and replaced:** non-essential startup, account, rate-limit, and MCP-status notices were dropped; the thread and turn ids were replaced with placeholder UUIDs (`00000000-0000-4000-8000-000000001924` and `...1925`), and paths were replaced with `/workspace` and `/home/user/.codex`. `checkFilePrivacy` finds 0 hits. `tests/codex-network-failure.test.mjs` replays it.

## The rollout file’s name

Codex names a thread’s rollout file for the local time it started, as in `rollout-<date>T<hh-mm-ss>-<thread id>.jsonl`, while every other time in a recording, such as `createdAt`, is in UTC. In every Codex fixture (this folder and `tests/fixtures/delivery-routes/codex-turn-steer.jsonl`), the time in that name is `00-00-00`, as in `/home/.codex/sessions/2026/11/27/rollout-2026-11-27T00-00-00-thr-1.jsonl`, so no fixture carries a local clock time. The date is left as recorded: in the three `compact` recordings and `auto-compact.jsonl` it’s also the UTC date of `createdAt`, and in some older ones it’s the local date, a day off. This keeps no secret a commit’s own date doesn’t already show (git records each with its time-zone offset), and older commits still hold the full names. No other field in those four recordings holds a local time: the rest are Unix times.

## `subagent.jsonl`

One turn, codex-cli 0.174.0 on GPT-6 Luna, recorded on 15 December 2026 for #2301: an agent starts two subagents at once, waits for both and answers. The agent’s thread ends in 01 and its subagents’ in 03 and 05. Kept are the item, turn and token-usage notifications; the thread and turn IDs are placeholders, and paths are `/work`. `tests/codex-subagents.test.mjs` replays it.

## `ask-config-read.jsonl` and `ask-isolated.jsonl`

What an advisor’s ask reads back from Codex, for #2506: two `codex app-server` sessions, codex-cli 0.179.0, recorded on 19 December 2026 with a throwaway `CODEX_HOME` and no sign-in, so no model was called. Its `config.toml` named two MCP servers with fake secrets: `stdio_one`, a `/bin/sh` command with `env = { API_TOKEN = "SECRET_ENV_VALUE_123" }`, and `http.two`, at `https://example.invalid/mcp?key=SECRET_QUERY_456` with `http_headers = { Authorization = "Bearer SECRET_HEADER_789" }`. `tests/model-try-ask.test.mjs` plays them as the host’s out.jsonl.

### What the driver did

A small Node script started the app-server over stdio, sent `initialize` and `initialized`, then:
- **`ask-config-read.jsonl`:** `config/read` with the session’s folder as `cwd`, then `thread/start` with an ephemeral read-only thread, as an ask did before #2506. `config/read` answered with each server’s env value, header and URL. The thread started both servers: the stdio one ran, and the HTTP one’s failed startup status gave its URL, twice.
- **`ask-isolated.jsonl`:** with `capabilities: { experimentalApi: true }` at `initialize`, `thread/start` with `isolatedDynamicTools: true`, `environments: []` and explicit base and developer instructions. Codex started neither server and sent no startup status. Its stderr, not kept here, had no secret either; the first session’s had the URL three times.

The same isolated thread’s turn, sent to a local stand-in for the model provider instead of OpenAI, asked the model with `tools: []` and no secret in the request.

### What was dropped and replaced

- **Dropped:** `initialize`’s answer (the user agent and the `CODEX_HOME` path). It had `userAgent`, `codexHome`, `platformFamily` and `platformOs`, and no capability, with or without `experimentalApi`: the version in `userAgent`, as in `postbox/0.179.0 (Mac OS …)`, is all an ask can check before its thread starts (`server/adapters/codex-try.mjs`, `ISOLATES_FROM`) and `remoteControl/status/changed` (the computer’s name and an installation id).
- **Replaced:** the thread id with `thr-1`, the session’s temp folder with `/work`, and the throwaway `CODEX_HOME` with `/codex-home`.
- **Kept:** the fake secrets, which the test looks for, and everything else as Codex sent it.

## `background-terminal.jsonl`

A new turn in an app-server whose earlier turn left a command running, for #1614: one `codex app-server` session (codex-cli 0.179.0), recorded on 31 December 2026 against a stand-in model on 127.0.0.1, with a Codex home of its own and a workspace-write sandbox. `tests/codex-live.test.mjs` replays it.

The stand-in model ran a 9-second script with `exec_command` and `yield_time_ms: 1000`, then replied, so the first turn completed with it running. A second `turn/start` on the thread completed while it ran. Its `item/completed` came at 9 s, with its exit code and output, and no turn running; Codex started none itself.

The file keeps the two `turn/start` answers, the turns’ starts and ends, their items and the command’s output. Thread, turn and item ids are replaced, and the temp folder with `/work`.

## `ended-unheard.jsonl`

A command that ends after its call returned and before its turn does, for #1614, recorded as `background-terminal.jsonl` was. The stand-in model ran `sleep 3; echo it-failed; exit 4` with `yield_time_ms: 1000`, and its next answer, the turn’s last, took 4 s. The command ended meanwhile, with exit code 4. The model was told “running” before that answer, and “exited; poll to collect” only at the next turn’s first request.

It keeps the `turn/start` answer, the turn’s start and end, its items, the command’s output and the token counts (`thread/tokenUsage/updated`), which Codex sent as each next request went out and after the last answer. IDs and the temp folder are replaced as in `background-terminal.jsonl`.
