# The store: an event log with snapshots, not a database

Part of [the architecture](../architecture.md). How Postbox keeps its data, and how what agents do reaches it.

**Decision.** Postbox keeps its data as an append-only event log in JSON Lines, plus periodic snapshots of the state, in its data folder. Every read comes from an in-memory projection of that log. Binary files go to a separate content-addressed blob store. All of this sits behind one small storage interface (`server/store.mjs`).

**Commits, recovery and the writer** ([#508](https://github.com/HJeon139/postbox/issues/508), its steps 1a and 1b: `server/store-commit.mjs`, `store-held.mjs`, `store-recover.mjs`, `store-retry.mjs`, `store-lock.mjs` and `store-snapshot.mjs`).
- **A commit is written whole and fsynced.** `commit(events)` writes its events together (one event as a plain event line, several as a JSON array) and `fsync`s it, so a turn’s records and marker commit together or not at all. Streamed text keeps the fast path (`emit`), unsynced. Measured on the developer’s Mac: 4.2 to 4.6 ms per `fsync`.
- **What one run of code emits is one line too** (`server/store-run.mjs`), in the same form and unsynced: from its first `emit` until it ends or awaits. So a message and the entry that wakes its reader are both in the log, or neither is. Each emit used to be written as it came, and a kill between the two kept the message while its reader never heard it. A run that emits past 8 MiB, or commits halfway, is more than one line.
- **Nothing leaves the process before the sync:** a commit is applied to the public state, and so reaches the broadcast, `since()`, `/api/state`, the read tools and an adapter start, only after its line is fsynced. Emits made meanwhile are held and released in order. Server code whose read decides a write reads them before their release through `store.pending` (#601, `designs/508/601-held-view.md`); every outward reader sees them only once released.
- **An agent hears that its call went through once the change is on disk** (`unsaved`, `server/tool-gate.mjs`), here and on a host. A tool’s change is an `emit`, so the page shows it at once, but the call’s answer waits for the sync. If that fails, the agent is told to check. It used to be told “added” first, and Retry then loaded a conversation without the comment. One that wrote nothing waits for nothing, and calls that wait together share a sync.
- **Recovery:** an unterminated tail is cut; a bad line in the middle of a segment refuses to start and names the file, instead of silently dropping everything after it. A gap in the sequence starts, logs the range lost and shows it once.
- **When a write fails** (a full disk, a read-only folder, EIO), queued commits are rejected and writes close with the cause and Retry. Retry is a reload, the same recovery a restart runs, in the four steps of #508’s storage design, “When a write fails (ST-3)”: quiesce the old writer, recover a private candidate, sync its segment on a fresh descriptor and then the folder, then install the candidate, reconcile and reopen writes (`server/store-retry.mjs`). Reconciliation comes after the install, and Retry waits for it, so its lines are durable before writes reopen. Meanwhile `writable` stays false: the page’s writes, agents’ write tools and timers that write are still closed, and only the reload listeners commit, through a `reconcile()` bound to their Retry, so one that outlives it is refused. A listener that fails, or runs past `retryBoundMs`, leaves the store closed with it named; one still running is kept as `lateReconcile`, which the next Retry waits for within the same bound, so two reconciliations never overlap. Code and tests cite what Retry and failing closed keep by the labels of #508’s 1b plan, defined in “The 1b invariants” below.
- **Receipts,** not built yet: derived from the record events and checkpointed with the snapshot, so they outlive it (#508’s A2).
- **Snapshots** are written in pieces now (the block falls from about 37 ms to about 21 ms on a 13.85 MB copy). Old turns’ work entries and activity steps are about 73% of the file and move out of state before anything is sharded (#305). A snapshot sharded by conversation waits for a stall that still passes 50 ms.
- **One writer.** A lock file in the data folder (`store.lock`) refuses a second Postbox. Revisit when a second process is designed.
- **A history epoch** made at each load tells a tab on a lost timeline to resync.
- **Data model unchanged:** key/value and documents, never a relational schema; older shapes lifted on read, never rewritten.
- **A review’s threads** (proposed, #2217) go to an append-only file of the review’s own beside the log. Its lines are synced before the event that names them, and the item keeps how many of its bytes count, so a crash leaves only bytes nothing names ([review-threads.md](review-threads.md)).
- **Detail:** `designs/508/storage-design.md`, and requirements ST-1 to ST-4 and PF-9 in `designs/508/requirements.md`.

**What the design needs from a store**

| Need | Where it comes from |
|---|---|
| A numbered, append-only sequence of changes | Live updates over server-sent events must resume after a dropped connection with nothing lost or duplicated, so every change has a sequence number and clients ask for “everything after N”. |
| The current state, rebuilt from those changes | The browser and the server apply the same events with the same reducer (`shared/state.mjs`). The state is a projection, not a source of truth. |
| Durable across restarts | “The conversation survives a page reload: keep it in the app’s own store.” |
| Cheap writes during streaming | A reply streams as many small text events per second. |
| Binary attachments | Pasted images, uploads, and the files agents publish as assets. |
| No schema to maintain, no relational queries | One person, one machine, one process. Every read is “all of it” at startup, then live events. |

**Options considered**

| Option | Fit | Why not now |
|---|---|---|
| One JSON file, rewritten whole (Stage 2) | Simple | Each write serializes the entire state. That’s fine at tens of kilobytes; after months of use it blocks the event loop on every streaming reply. |
| **Event log (JSONL) + snapshots** | Matches the event model exactly. Appends are cheap and crash-tolerant. No schema beyond the event types. No dependencies. | **Chosen.** |
| Redis (Streams + AOF) | Streams are a good log, and AOF is itself an append-only file | Adds a server to install and run, a network hop and a runtime dependency, for one user in one process. It earns its place only with several server processes or users. |
| SQLite (`node:sqlite`, built into Node 22) | Transactions and durability in one file, still schema-light: one events table and one snapshot table holding JSON | Still marked experimental in Node 22, and it prints a warning. It’s the first candidate if we need transactions across files or queries. |
| A document or relational database (Postgres and so on) | — | Schema and operations work with no payoff for this use case. |

**How it works**

```mermaid
flowchart LR
  E["emit(type, data)"] --> R["reducer: shared/state.mjs"]
  R --> M[("in-memory state")]
  E --> L["events-&lt;seq&gt;.jsonl (append)"]
  E --> SSE[server-sent events]
  M -->|every 5,000 events| SN["snapshot.json (atomic write)"]
  SN -->|then| ROT["start a new log segment, delete segments the snapshot covers"]
  subgraph Startup
    SN2[snapshot.json] --> REPLAY["replay log lines with seq greater than the snapshot's"] --> M2[("state")]
  end
```

- **Writes** are batched and appended in order. A crash can lose unsynced events. While the writer is saving a snapshot, newly published events wait for their log append, so that window can last as long as the snapshot write. A truncated last line is detected on startup and dropped.
- **Snapshots** are written to a temporary file and renamed, so a crash mid-write leaves the old snapshot intact. A new log segment starts after each snapshot, and segments the snapshot fully covers are deleted. A snapshot is lines, one small JSON value each, so no string holds the whole state ([#1180](https://github.com/HJeon139/postbox/issues/1180)): a header line, a map’s entries and each conversation’s items one by one, then an end line that counts them, so a file cut short at a line boundary is refused rather than loaded as a smaller state. The write yields between pieces. Live events keep applying in memory and reaching listeners while the writer is on the snapshot ([#2115](https://github.com/HJeon139/postbox/issues/2115)). The snapshot reads the first value of each slot changed after its cut and reads the live value everywhere else. A commit keeps its place in the writer’s queue and still holds later events until its sync.
- **Schema.** Events carry plain JSON. If an event’s shape ever changes, the reducer upgrades old events as it reads them (an “upcaster”), so there are no migrations to run.
- **Which data format it holds** (#683). An older Postbox can’t replay an event type a newer one logged (the reducer throws on a type it doesn’t know), so it would start without what the newer one logged since its last snapshot, and its next snapshot would make that loss permanent. So each load, once it holds the lock and has read the folder, records in `format.json` its data format and its version (`server/store-format.mjs`), written to a temporary file, fsynced and renamed, and only when the record changes. The format, `DATA_FORMAT`, goes up only in a release that adds what an older Postbox can’t replay: a new event type, or a change to what a stored event means. Every other release reads and writes the same format, so a checkout a few merges behind, or a release rolled back, still opens the folder its newer sibling did (the owner’s decision on #1803). `tests/store-format-events.json` lists each format’s event types, and a test fails when `EVENTS` gains one and the format stays where it was; a change to what an event means no test can see, so it’s raised by hand. A load reads the record before it takes the lock, and again once it holds it: a newer format refuses the folder, naming the version that wrote it to run, or `--data` for a folder of its own, with nothing in the folder changed. A record from before formats, which names only a version, is format 1. The record only advises: one that’s missing (no Postbox since #683 has loaded the folder), or that can’t be read or read as a format, is read as none, with one warning. A record that can’t be written is a warning while the folder already says this format. While it says an older one, or none, the start is refused, saying why and what to do, with nothing changed: an older Postbox would open the folder later without what this one wrote there, and lose it (#2217). A fresh start empties the folder, so it doesn’t check. Reload and Retry read the folder under the lock the store already holds, so they don’t check.
- **Stage 2 data** in `store.json` is read once as the first snapshot, then renamed `store.json.migrated`.

**Revisit when** Postbox runs as more than one server process, serves more than one person, or needs queries across history (for example, search). Then move the same interface onto SQLite, Redis Streams or Postgres, and choose by the need then. Redis Streams was chosen on 28 October 2026 and recalled on 31 October: #565 and v1.3.0 fixed the slow room, which Redis was never chosen for, and the second writer it was chosen for has no user yet.

## The pending read

`store.pending` (`server/store-held.mjs`) is for in-process code whose decision would be wrong on a list that held writes have superseded; every outward reader sees only the published state. It applies the held emits without the commit in front of them, whose events don’t exist until its writer runs its builder, so it is exact only while no commit touches the list read ([`601-held-view.md`](../508/601-held-view.md), “The contract”). `turn.archive` is the one that does, and what the pending readers decide on reads the same before, during and after it ([`305-archive-turns.md`](../305-archive-turns.md), “Held emits and the pending read”). Each pending reader is placed in `tests/store-held-guard.test.mjs`.

**Which read a reader uses.** A reader whose result decides a write the turn or a sweep makes reads pending. A reader whose result leaves the process (the page, a read tool, a prompt, an HTTP answer), or a write the person aims at one item they can see, reads published. A person’s answer to a card reads both: the card as they saw it, published, and as written, pending, to refuse a second answer held behind a commit (#2003). Sessions and schedules have a pending read by id too, for their writes and a delivery’s wait (#796, #623), and threads follow the same rule for their writes (`tests/thread-write-guard.test.mjs`).

**The guard** (`tests/store-held-guard.test.mjs`) places every read of items, work, apps and schedules by file and enclosing function, the published ones too, so a new reader of either kind fails until it’s placed: a guard of pending sites alone let a new published reader through (#611). Production commits are placed too, with the lists they touch, since a commit in front of held emits that touches these lists makes a pending read inexact. It reads every script under `server/` but the store’s own two and `server/remote/host/`, the host daemon, which has no store, with the lines the formatter split joined and optional chaining read as a plain member.
- **Forms it can’t follow fail outright:** destructuring `pending`, `items`, `work`, `apps` or `schedules` out of the store or the state, reaching them by a string key, binding the store, its pending reads or the ledger to a local, and calling `items()`, `item()` or `work()` on anything but the store or its pending reads, or through `call`, `apply` or `bind`.
- **It reads source text, not the program,** so a form it doesn’t match passes, and review reads for it: an optional call (`rt.store?.items?.(t)`), an optional bracket (`rt.store?.["items"](t)`) and `Reflect.apply(rt.store.items, …)` are three.

**A view is kept per list and per collection,** so each held event is applied once, not once per read: while a commit is stuck in its fsync, a streaming reply holds an `item.text` per chunk, and its readers run per chunk. A view is rebuilt when the published state changes, and all of them are dropped once nothing is held (`views` in `server/store.mjs`).

## The 1b invariants

What failing closed and Retry keep, under the labels #598 (step 1b of #508) cites in its commits, body and tests. The list #598 was built to, “the 1b invariants, revision 4”, was never committed, so these definitions come from how #598 uses each label, and each names the code that holds it.

- **I1. Nothing is written while writes are closed.** After a failed write or fsync of the log, commits are rejected with the cause, the router refuses every write but Retry, Stop and `POST /mcp` with 503 (`server/index.mjs`), a tool called on `/mcp` that would write answers with the cause instead (`closedTo` in `server/tool-gate.mjs`), running turns stop and none starts (`server/store-outage.mjs`), and a timer that would write defers until writes reopen (`gated()` in `server/store-outage.mjs`; `tests/store-timers.test.mjs` counts each file’s timers against what it says each does while closed, and names what it can’t see). An emit made meanwhile reaches memory and the page only, and Retry’s reload discards it. The one exception is Retry’s reconciliation (I8): with `writable` still false, the reload listeners’ commits and every emit made then are written (`reconciling` in `server/store.mjs` and `server/store-commit.mjs`).
- **I2. The page stays readable and says why it can’t save.** `/api/state` carries `store.status` (`writable`, `cause`, `lost`, `warning`, `retrying` and `savedThrough`, the last fsynced seq), and the stream sends it as an unnumbered `status` frame when a stream connects, when writes close or reopen, when a Retry starts or ends, and when the snapshot warning is set or cleared (`stream()` and `bindStoreSignals` in `server/live-streams.mjs`, told by `tellStatus()` in `server/store-retry.mjs`). `savedThrough` moves on each sync without a frame of its own: the next frame or state load carries it. The page shows one line with the cause, Retry and how many changes shown aren’t saved, covering nothing (`app/js/store-line.mjs`).
- **I3. Nothing is visible before the disk is proven.** The candidate is installed only after its segment and the folder are synced, and writes reopen only after reconciliation, so nothing recovered is visible and nothing reconciled runs before the durability barrier has passed (`retry()` in `server/store-retry.mjs`).
- **I3a. The state object keeps its identity.** The install empties the store’s state object and fills it with the candidate’s collections, so the runtime and the ledger, which hold that object, see the recovered state, and a sub-object held across the install is stale (`install()` in `server/store-recover.mjs`).
- **I3b. A seq counts only within its epoch.** The recovered seq can be behind what a page saw, since emits made while closed are discarded, so the install starts the `since()` backlog over on a new epoch (`install()`), and every open stream is sent `epoch` then `resync` to load the state again (`server/live-streams.mjs`).
- **I3c. A write handed to the disk can’t be called back.** Fencing the old writer stops its completion from publishing in memory, but not its bytes from landing in the log, where a stale line for a seq the new writer has since acknowledged would displace the acknowledged one at the next load. So Retry waits for a write still in flight within `retryBoundMs` and refuses past it (`quiesced()` in `server/store-retry.mjs`), and `close()` past its bound keeps the lock and rejects (`server/store-recover.mjs`). A restart ends the write one way or the other before the next load.
- **I4. A failed barrier changes nothing.** If the sync on the fresh descriptor, or of the folder, fails, the candidate is dropped, the old view stays readable and writes stay closed. The sync uses a fresh descriptor because a reload reads through the page cache, and a second fsync on the failed one proves nothing (`retry()` in `server/store-retry.mjs`).
- **I5. One failure policy.** A failed write or fsync of the log closes writes with its cause (`fail()` in `server/store-retry.mjs`). A failed snapshot closes nothing: it sets a warning, and a stored time for its next attempt, doubled after each failure up to a cap, keeps it from being retried on every event (`snapshotFailed` in `server/store-retry.mjs`, read before each periodic snapshot in `server/store-commit.mjs`).
- **I6. Nothing from before a Retry acts after it.** Retry moves the writer to a new generation, so a late completion of the old writer publishes nothing, and installs a new epoch, so a stream send held back across it is dropped (`server/live-streams.mjs`).
- **I7. A commit rejected after its line landed is kept, once.** Retry recovers a line whose fsync failed, as a restart does, and rebuilds the operation ids from the log, so its caller, told it failed, finds it present, and a repeat of its `opId` resolves `duplicate` without a second append (`recover()` and `install()` in `server/store-recover.mjs`; the `ops` check in `server/store-commit.mjs`; T-10 in #508’s storage design).
- **I8. Reconciliation is durable before writes reopen.** The reload listeners run after the install with `writable` still false, and commit only through the `reconcile()` bound to their Retry. Retry waits for each listener to settle, so a commit the listener awaits has synced before anyone hears writes reopen; one it doesn’t await isn’t waited for. A listener that fails or outlasts `retryBoundMs` leaves the store closed, naming why (`reconciled()` in `server/store-retry.mjs`).
- **I9. The lock never takes a live holder for a stale one.** The owner and every later starter read a holder’s start time from one source: `/proc/<pid>/stat` on Linux, `ps -o lstart=` elsewhere, run as an argument array with `LC_ALL=C` and a timeout. A failure or an answer that isn’t a date counts the holder as live while its pid is running (`started()`, `psStart()` and `sameStart()` in `server/store-lock.mjs`). A refusal over a file that may be another start’s names that file to remove if no Postbox is running: the lock, when it’s unreadable or its holder is live, and the takeover file, when it’s unreadable or its maker stopped. A start refused while another’s takeover is under way says to wait for it or stop it, and one refused because the lock keeps coming back names the lock. Drafts a crashed start left are swept once stale (`sweepDrafts()`). The lock’s own invariants, L1 to L5, are in #508’s storage design, “The data-folder lock”.

## Turns while writes are closed

When writes close (I1), `server/store-outage.mjs` keeps the turns from writing what a reload would discard, since an emit made while the store is closed reaches memory and the page but not the disk.

- **Every running turn stops at once, in memory.** Its agent is told to stop, and why, and nothing more it says is taken. What the stop writes (its reply marked stopped by the store, its steps settled, the session idle) waits until writes reopen, and so does what the turn’s exit writes.
- **No turn starts.** A turn that would start (a wake, a queued message, a scheduled wake) waits, in order, and starts once writes reopen. The person’s own messages can’t be posted meanwhile, since the router refuses the write, so only what Postbox would start waits.
- **A backend’s session id is kept,** the latest per session, and saved once writes reopen, before any turn that waited, so the next turn resumes that session (`saveBackendState`).
- **Reopening is Retry** (I3, I8): the store installs the recovered state and tells its listeners, and only then does what waited run, so nothing reconciled starts before the durability barrier. On Linux that barrier proves only that no new writeback error occurred (#508’s storage design, “When a write fails (ST-3)”).
- **Held work has one owner,** the rule the code cites as S1. What waited is only what the reload doesn’t recreate: an entry a timer owns is dropped at the reload, and the re-arm, from the recovered state, is its one owner. An automatic scheduled wake’s held message is always dropped: its schedule, if the recovered state still holds it, is re-armed, and if not, the wake must not deliver at all. A manual Retry’s message is dropped while its schedule is there, for the re-arm owns it; with its schedule gone, the held message is its only owner, and the person’s own action, so it stays (`dropsAtReload`).
- **A second outage during the drain** can lose a stop’s own records, which were written into memory only. So after a reload, a session the recovered state shows mid-turn, with no turn running and no stop still waiting to be recorded, is reset as a restart resets it (`settleOrphanTurns`). A session whose stop record still waits keeps it, to run once writes reopen. Its exit alone can’t tell, since the drain may already have run the record, whose writes the second outage lost, while the exit still waits. A session whose process is still exiting reads as stopping, and its exit ends it.
- **A restart while writes are closed** starts again from what the disk holds, as any restart does.
- **Every timer in `server/` is placed** (`tests/store-timers.test.mjs`). A callback that writes to the store or kills a process does nothing while writes are closed (`gated`, `whenWritable`), and a timer in `rt.timers` is re-armed from the recovered state at Retry.
  - **What it counts:** each file’s mentions of `setTimeout`, `setInterval`, `setImmediate`, `queueMicrotask`, `process.nextTick`, `AbortSignal.timeout` and an injected `setTimer`, less its comment lines, against a table whose rows say what each file does while closed. A new call, or an alias bound to one, fails it. A call through an alias is counted once, where the alias is bound, and an injected timer at each mention, so a count is a fingerprint of the file, not of its calls. A file that imports the timers module (`timers`, `node:timers`, or either’s `/promises`) fails, since its timers couldn’t be counted.
  - **The gates:** each file whose row says gated must still carry the rule somewhere in its source, one pattern a file, so a removed gate beside another in the same file passes here; the `store-outage-*` specs catch that.
  - **What it skips:** the Store’s own files, which are reviewed with the Store, and `server/remote/host/`, the host daemon, another process with no store, where a new file isn’t counted. It doesn’t see a timer reached by a computed name, one inside a dependency, or a child process’s own `timeout` option, which kills the child and writes nothing.

## How agent data reaches the store

**Decision.** Everything an agent does arrives through the runtime, which validates it and emits events. Nothing writes to the store directly.

```mermaid
flowchart LR
  subgraph Agent
    Mdl[model]
  end
  Mdl -->|streamed text, tool activity, status| AD["adapter (in the Node process)"]
  Mdl -->|"UI tools: show_block, show_app, define_term, open_topic…"| MCP["MCP endpoint POST /mcp (JSON-RPC over HTTP)"]
  AD --> RT[runtime]
  MCP --> RT
  RT -->|validate against the catalog| RT
  RT -->|"emit(type, data)"| ST["store: event log + in-memory state"]
  ST -->|server-sent events| B[browser]
  B -->|"HTTP: messages, block actions, app events"| RT
  RT -->|"next message: { kind: 'event', event }"| AD
```

- **Text and activity** stream through the adapter, which runs inside the Node process and turns its harness’s own stream into the harness-event contract ([adapters.md](adapters.md)). It’s each CLI’s streaming output (Claude Code’s and the Kiro and Antigravity CLIs’ stream-json, Codex’s app-server JSON-RPC). An agent on a remote host streams through its host’s daemon ([remote-hosts.md](remote-hosts.md)).
- **UI tools** go over MCP, whether the agent is in-process or a separate process, here or on a host (through the host’s stdio shim). They’re validated and return at once.
- **Your actions** come back as HTTP requests and reach the agent as its next message.
