# The remote protocol

The contract between Postbox on the laptop and its daemon on a host: the JSON lines they and the host’s own programs speak, and the layout of a turn’s folder on the host. It’s a child of [Remote hosts](remote-hosts.md), which says what the daemon, the runners and the shim do and why; this doc holds the choices that design left open, decided in the protocol. [`shared/remote-protocol.mjs`](../../shared/remote-protocol.mjs) and its `remote-protocol-*.mjs` parts beside it implement it, and their validators check every message where it enters a process, on both machines.

## Framing

```mermaid
flowchart LR
  P[Postbox, on the laptop] -->|postbox-to-daemon, over ssh’s stdio| D[Host daemon]
  D -->|daemon-to-postbox| P
  S[A turn’s shim] -->|shim-to-daemon, over the daemon’s socket| D
  D -->|daemon-to-shim| S
  D -->|daemon-to-runner, over the runner’s socket| R[A turn’s runner]
  R -->|runner-to-daemon| D
```

- **One JSON object per line,** ended by `\n`, in UTF-8. Every message has a `type`, and each channel above names the types it carries and checks their fields (`shared/remote-protocol-channels-postbox.mjs`, `shared/remote-protocol-channels-host.mjs`).
- **What a type doesn’t name is refused,** an unknown type and a field it doesn’t name alike, so a typo fails where the message enters instead of being ignored. The exception is a permission request (`permission.request` from the shim, `prompt.request` to Postbox): Claude Code owns its fields, so one it adds passes.
- **A bad line is reported and skipped.** A line over `REMOTE_LIMITS.lineBytes` (16 MiB), one that isn’t UTF-8 or JSON, and a refused message each go to the reader’s error handler, and the reader carries on with the next line (`shared/remote-protocol-framing.mjs`). A message its own sender’s check refuses throws as it’s built, since that’s the sender’s bug. Input that ends in the middle of a line is reported as `torn`, except a finished log’s last line, which a reader told it’s `trailing` delivers whole.
- **A connection’s messages are handled in the order they arrive,** so Postbox may send `read` right after `start` (`server/remote/host/daemon-conn.mjs`).

## Versions, tokens and turn folders

- **`hello.version` is the protocol’s version,** `PROTOCOL_VERSION`, an integer, not Postbox’s package version, and a mismatch is the `version` error ([remote-hosts.md](remote-hosts.md), “The daemon”, says what the person is told). The package version names the code’s folder, `~/.postbox-remote/<version>/`, which keeps the repository’s layout (`server/remote/host/`, `shared/`), so the host code’s relative imports work unchanged.
- **One token serves every version,** in `~/.postbox-remote/token`, since a turn can outlive the daemon that started it. Postbox’s `hello` carries it, and so does the daemon’s `who` to a runner, which checks it against that file. A turn’s shims carry the turn’s own token instead, `shim.token` in its folder (remote-hosts.md, “Security”). Each is read from a file, never from arguments, which other users on the host can read through `/proc`.
- **Turn folders are `~/.postbox-remote/turns/<turn>/`,** shared by every version, and `runner.json` names the version that started the turn.
- **A turn ID is at most 36 characters** (a UUID fits) and the runner’s socket is named `sock`, so its path fits in Linux’s 108-byte `sun_path` for a home folder of up to 43 bytes. The daemon checks with `socketPathFits` before it starts a turn, and so does the runner.

## Starting a turn

remote-hosts.md, “Postbox and the daemon”, lists what `start` carries. These are the rules for its parts.
- **`argv` is the harness’s arguments without the program.** The daemon runs the program it found for `harness`, or the path the host’s settings give (`claudePath`, `kiroPath`, `codexPath`), so Postbox can start only a harness the daemon found.
- **`files` are text,** UTF-8, written to the turn folder with mode `0600`. Their names are plain, and none may be one of the folder’s own files (`TURN_FILES`, or `attachments`). A `file` stdin reads the turn’s message file, `message.jsonl`, which `files` must carry.
- **A Kiro agent file goes elsewhere.** `start.agentFile`, a name and its text, is written in the agents folder of the Kiro home the runner will use: `start.env`’s `KIRO_HOME`, which must be under `~/.postbox-remote`, else the daemon’s own, else `~/.kiro`.
- **`attachments` cross as base64,** so a binary file crosses whole. The daemon writes them to `attachments/<name>` in the turn folder, the folder `0700` and each file `0600`.
- **`env` names are checked for shape only.** Which names may go is the adapter’s `capabilities.remote.env`, checked on the laptop: whoever holds the token already runs any `argv` as the host’s user, so a list on the host would protect nothing.
- **`started` means the runner is up, or the turn has already ended:** the runner’s socket answers, or its `exit.json` is there because the harness ended at once. So a `write` sent right after `started` reaches the runner if it still runs, and is refused as `turn-ended` once the turn has ended (`server/remote/host/daemon-write.mjs`).

## Reading a turn’s log

- **Offsets are byte offsets** into `out.jsonl`, or into `in.jsonl` with `log: 'in'`, from which a Codex turn is rebuilt. A `line` carries its own `offset` and `next`, the offset just past its `\n`; `ack.upTo` and a later `read.from` are a `next`. A `read` from anything but 0, a line’s start or the file’s size gets `bad-offset`.
- **A read error names its log** (`log` is `in` or `out`, [#2811](https://github.com/HJeon139/postbox/issues/2811)). Only `bad-offset` for `in` can settle a look for a held line. An older daemon’s error with no log fails the read, since it could be for `out`.
- **After cleanup**, the daemon still knows the acknowledged size of `out.jsonl` from `.ack` ([remote-hosts.md](remote-hosts.md), “What the daemon deletes, and when”). It accepts a read of the cleared output from 0 or that size. It has no size for the cleared `in.jsonl`, so a read of it from any offset gets `caught-up`. A log still present keeps its own offset checks (`server/remote/host/daemon-read.mjs`).
- **A last line with no `\n`** is sent only once the turn has ended, with `next` equal to the file’s size.
- **A line the daemon can’t send whole is sent cut:** one over `REMOTE_LIMITS.streamLineBytes` (8 MiB), one that isn’t UTF-8, or one whose `line` message would encode to over `lineBytes`. It goes with `cut: true` and empty text, so the stream moves on and the adapter can say a line was lost (remote-hosts.md, “The link and the remote process on the laptop”).
- **`caught-up` follows a `read`’s first pass,** once per `read`. By then the daemon has sent every line the log had when that pass reached the file’s end, and `size` is the offset past the last of them: the file’s size then, less a last line still without its `\n`. A peer that rebuilds a turn from both logs, as Codex’s does, knows from it when it has seen what was there.
- **`ended` follows the turn’s last line** on a `read` of `out.jsonl` that follows it, once per `read`. Its `exit` is null for an interrupted turn, with no live runner and no `exit.json`, and `unkilled: true` says its runner hung past the silence ceiling and its process was still there after its SIGKILL, so it isn’t resumed on its own (remote-hosts.md, “The daemon”).
- **`welcome` gives the daemon’s home folder,** so Postbox builds absolute paths, such as the default `~/postbox-work/agent.<persona id>` folder and the shim’s path for `--mcp-config`, without the host’s shell expanding `~`. It also lists the turn folders it found, 10,000 at most (`REMOTE_LIMITS.turns`), each with its state, `running`, `ended` or `interrupted`, so a restarted Postbox knows what to replay, and `unkilled: true` on an interrupted one, as its `ended` says it.

## Prompts and tool calls

- **The conversation’s snapshot** is `snapshot`, the whole of it, replacing any before, and `snapshot-items`, items added or changed in one thread, by ID. Each item carries the line `read_conversation` shows and the full text `read_message` reads, so the daemon only pages them. Postbox sends `snapshot` before `start`, so the reading tools never find it missing: the daemon keeps it in memory for that turn ID until `start` makes the turn’s folder, then in `snapshot.json` there.
- **A shim’s tool call crosses to Postbox as `tool`** unless the daemon answers it itself (`TOOL_ROUTES`, where that’s `permission_prompt` alone). Postbox answers a `tool` with `reply`: for a queued call it’s an acknowledgment, since the shim already returned, and for an asked one the daemon passes its text to the shim. A queued call Postbox can’t save, or one from a turn another Postbox runs, gets no `reply`, so it stays waiting on the host. remote-hosts.md, “Postbox’s tools on the host: a stdio shim”, says which calls queue and which ask.
- **A shim call’s limit in the harness is the host’s `permissionWaitMax` plus an hour** (`PERMISSION_WAIT_MARGIN_MS` in `server/adapters/setup.mjs`). A call can wait on Postbox, through a dropped link say, until the daemon gives up on it at `permissionWaitMax`, so the harness’s own limit comes later, or the agent would get the harness’s timeout instead of the daemon’s answer. Claude Code takes it as the server’s `timeout` (remote-hosts.md, “Claude Code: the per-server `timeout` is the mechanism”). Codex cuts every MCP tool call at 60 seconds unless `mcp_servers.<id>.tool_timeout_sec` says otherwise, a number of seconds (Codex’s configuration reference, `mcp_servers.<id>.tool_timeout_sec`; `codex-rs/config/src/mcp_types.rs` reads it as an f64), so a host turn sets it with `-c`, whose value is parsed as TOML (`codex-rs/utils/cli/src/config_override.rs`): the shim’s `command` and `args` go as JSON strings and a JSON array of strings, which TOML reads the same (`codexRemoteConfigArgs` in `server/adapters/codex-remote.mjs`). The laptop’s HTTP server gets no such limit for Codex: Codex has no `permission_prompt`, and Postbox’s other tools answer at once.
- **What waits for Postbox is sent again after each `hello`:** each unreplied `tool`, unanswered `prompt` and unsent `prompt-expired`, except those of a turn another Postbox runs. A read that has waited past its limit is answered from the snapshot instead, and a prompt whose turn has ended, or that no shim waits for, is ended. `tools.jsonl` and `prompts.jsonl` in the turn folder hold that queue, so it survives a daemon restart, and Postbox can’t send a file of either name. So Postbox treats each as an identity: a writing tool’s repeat gets the reply Postbox kept and isn’t applied twice, and a reading tool’s runs again.
- **A prompt’s or a call’s identity is (turn, id),** never the ID alone: each turn’s shim picks its own `call` and `permission` IDs, which the protocol holds unique only within that turn. The daemon keys what waits by both, and every message between Postbox and the daemon that names one (`tool`, `prompt`, `prompt-expired`, `answer`, `reply`) carries `turn`.

## Drivers and relays

- **One Postbox drives a daemon at a time.** A second gets `busy` unless its `hello` says `takeover`, the one it replaces gets `taken-over`, and a `hello` with the driver’s own `instance` replaces that connection without either (remote-hosts.md, “Postbox and the daemon”).
- **A turn left running under an older Postbox version on the host** is relayed by this version’s daemon to that version’s daemon, as a Postbox of its own (`server/remote/host/relay.mjs`, [#759](https://github.com/HJeon139/postbox/issues/759)). The relay’s `hello` has an `instance` that starts `relay_` (`RELAY_PREFIX`). A daemon never relays from such a connection, and a relay’s takeover doesn’t settle the asked calls of the turns it carries.
- **`relay { turn, version, state }`** tells Postbox of a turn it couldn’t relay, `off`, or one that lost something on the way, `lost`: its relay ended after the older daemon welcomed it, or once the relay had carried a frame up or held an answer or reply, or the older daemon sent a frame for the turn that this daemon couldn’t read.

## Stop, and jobs kept past it

- **A `stop` for a turn the daemon doesn’t have answers `no-turn`,** and from then on a `start` for that turn is refused with `turn-stopped`, on any connection: a start written to a channel that dropped may still reach the daemon after the stop sent on the next one. A stop that comes while its turn’s start is under way waits for that start to answer, and the start launches nothing if its runner hadn’t launched yet. So `no-turn` to a stop means the turn won’t run there. The daemon keeps this in memory only, since a restart ends the old channels too. remote-hosts.md, “Turn states”, says how the laptop holds a stop until the host confirms it.
- **A `stop` with `keep`** ends a turn whose reply has come while the background jobs it names run on ([#1614](https://github.com/HJeon139/postbox/issues/1614)); [background-processes.md](background-processes.md), “Hosts”, says why and when. `stop { turn, keep, at }` gets no answer, and the turn runs on, if the turn has written past `at`, where Postbox had read to when it decided, or if one of the jobs has ended: the CLI is about to say so itself, and Postbox decides again from those lines. Otherwise each job’s process groups are recorded (`hostPaths().turnJobs`) before the CLI is killed, since once it’s gone nothing else says which processes were the turn’s jobs, and `jobs { turn, jobs: [{ id, state }] }` says which still run.
- **Postbox asks later with `jobs { turn }`,** answered from what runs at that moment, so an end that came while Postbox was away needs no message of its own; `no-jobs` says the host has no record to tell by. `job-stop { turn, job }` stops one, and a plain `stop` for a turn that ended so stops them all.
- **A daemon that takes these says `keepsJobs` in its welcome.** With one that doesn’t, Postbox keeps no jobs there, and the turn ends when its CLI exits.

## Host settings and checks

- **`hello.settings` carries only the settings the host enforces** (`HOST_ENFORCED`), with the names, units and ranges of `shared/remote-settings.mjs`, and `HOST_DEFAULTS` applies to any not sent. A host’s other settings stay on the laptop.
- **`check` runs the host’s sign-in check,** the `signInCheck` its driver’s `hello` sent, as an argument list with no shell and no stdin, for at most `SIGN_IN_CHECK_MS` (30 s). `checked { ok, code, at }` says how it exited: `ok` exactly when the exit code is 0, and `code` null when it couldn’t start, was killed or ran out of time. One `checked` answers each `check`, in the order they came, and a driver whose `hello` sent no `signInCheck` gets the `no-check` error instead. Postbox uses it to resume after Sign-in needed only when the check passes, and to warn before a turn (remote-hosts.md, “Open questions” and “Turn states”).
- **`models { harness }` asks which models the host’s own CLI for that harness offers:** the program the welcome reported, asked as the laptop’s adapter asks it (`server/remote/host/harness-models.mjs`), with the login shell’s `PATH`, by a listing that runs no model. `listed { harness, models }` answers each, with none when the harness isn’t there or couldn’t list.
- **`signins {}` asks whether each harness the welcome found is signed in,** and `signed` answers it (remote-hosts.md, “Postbox and the daemon”).

## Forgetting a persona

- **`forget { persona }` removes a deleted persona’s folders on the host:** its memory folder, `~/.postbox-remote/memory/<persona>`, and its Kiro home, `~/.postbox-remote/kiro-home/<persona>`, and nothing else. `forgotten` answers it, also when there was neither. remote-hosts.md, “Files and cleanup”, says when Postbox asks.
- **A `forget` refused for one persona’s folders is an `error` with `re: 'forget'` and its `persona`,** so Postbox settles nothing but that one and reads the rest of that connection’s answers ([#1683](https://github.com/HJeon139/postbox/issues/1683)). One whose `persona` isn’t a folder name gets an error that names none, and Postbox stops reading that connection’s answers and asks the rest again when it next connects.

## Temporary agents’ folders

`place` asks a host’s daemon to make or close a temporary agent’s copy of its parent’s folder, with `do` naming the ask, and `placed` answers the one with its `id` (`shared/remote-protocol-place.mjs`, [#1614](https://github.com/HJeon139/postbox/issues/1614)). [child-sessions.md](child-sessions.md), “On a host”, says why, and that the same id asked again is done once and gets the same answer; the daemon keeps its last 200 answers for that.
- **`open { folder, name, branch }`** makes a git worktree under `~/postbox-work/children`, answered by `placed { id, place }`, with `place` null where the folder isn’t in a git repository with a commit.
- **`close { place, message }`** commits what’s left, keeps what git ignores and removes the worktree, answered by `placed { id, left }`.
- **`drop { place }`** removes one whose agent never started.
- **`forget { harness, session }`** deletes what a harness keeps of a session that left ([#2426](https://github.com/HJeon139/postbox/issues/2426)), answered by `placed { id, kept? }`, with `kept` naming the folder of the agent’s own files that stays, when one does. Only Claude Code’s, Codex’s and Antigravity CLI’s can be told apart and deleted; Kiro’s can’t yet.
- **`forget-kept { conversation }`** removes a deleted conversation’s kept folders ([#2594](https://github.com/HJeon139/postbox/issues/2594)).
- **`observe { folder, commits }`** reads where at most 16 recorded commits stand in the checkout `folder` is in ([#718](https://github.com/HJeon139/postbox/issues/718)), answered by `placed { id, observation: { worktree, commits } }`, each commit with `pushed`, null when git can’t say, and `left` when no branch holds it, or with no `observation` outside a repository. It only reads, so its answers aren’t among the 200 kept. Postbox waits at most 3 s for all hosts together, then leaves one that failed alone for a minute, its commits’ push state unknown (`server/remote/hosts-observation.mjs`).
- `drop` and `forget-kept` are answered by `placed { id }`. **`placed { id, why }`** says why the daemon couldn’t do a `place` ask, whichever it was.

## Moving a temporary agent’s folder

More `place` asks move a temporary agent’s folder between computers (`shared/remote-protocol-move.mjs`, [#2592](https://github.com/HJeon139/postbox/issues/2592)); child-sessions.md, “On another computer”, says why and what each end checks. The bundles move as transfers (remote-hosts.md, “Postbox and the daemon”), and these asks name them by their ids.
- **Where the parent works, on a host:** `snapshot { folder, name, branch }` takes the snapshot, keeps it and reserves the child’s branch at it, answered by `placed { snap }`. `bundle { repo, name, base, have }` records a bundle of it without what the other end has, answered by `placed { bundle }`, null when the other end has all of it. `take { repo, name, base, branch, transfer?, keep? }` fetches the child’s branch from the bundle Postbox sent and lets the snapshot go; with no `transfer` it gives the reserved branch back and lets the snapshot go. `keep` keeps the snapshot, for another child of it still at work.
- **Where the child works, on a host:** `have { key }` names the snapshots the project’s cache holds, answered by `placed { have }`. `arrive { name, branch, key, base, prefix, settings, repos, without?, transfer? }` makes its worktree from the cache, with the bundle Postbox sent fetched first, answered by `placed { place }`. `close` with `back: true` also records a bundle of its branch, answered by `placed { left, bundle }`, and `taken { place }` drops the branch from the cache once its parent has it.

## Messages added without a new version

Some asks are new without a new version number. A daemon from before one refuses it as a message it doesn’t carry: an `error` with code `bad-message` and no `re`, worded as `refusesType` reads it, which is why daemons installed on hosts keep that wording. Postbox reads that refusal as a host whose Postbox is older and does what the table says, so none of these made every host unavailable until it updated, as a new protocol version does (remote-hosts.md, “The daemon”).

| Ask | What Postbox does when an older daemon refuses it |
|---|---|
| `models` ([#1304](https://github.com/HJeon139/postbox/issues/1304), [#1318](https://github.com/HJeon139/postbox/issues/1318)) | Suggests the last list it kept, with why there’s no new one (`outdated`) |
| `forget` ([#491](https://github.com/HJeon139/postbox/issues/491)) | Keeps the removal owed until the host runs this version |
| `signins` ([#1608](https://github.com/HJeon139/postbox/issues/1608)) | Reads each harness’s sign-in as unknown |
| `accounts` ([#2484](https://github.com/HJeon139/postbox/issues/2484)) | Knows no account there, so that host keeps quota bars of its own ([adapters.md](adapters.md), “Quota: each backend’s usage, in the composer”) |
| `place` ([#1614](https://github.com/HJeon139/postbox/issues/1614)) | Fails the ask, saying to update Postbox on the host. A daemon that has `place` but not the `do` asked refuses it with the place check’s own words, and Postbox reads that the same way |
| `file-put`, `file-read`, `file-end` ([#2592](https://github.com/HJeon139/postbox/issues/2592)) | For `file-put` and `file-read`, fails the transfer, saying to update Postbox on the host. `file-end` waits for no answer, so nothing reads its refusal |
