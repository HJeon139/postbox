# Review threads: one journal a review, no cap

Part of [the architecture](../architecture.md): where a review block’s threads and comments live, how they’re written and read, and what stays bounded.

**Status:** proposed, 12 December 2026, for #2217. Built so far: the journal, with no caller yet (pull request 5 in “The order it’s built in”). “Today” is stage 3 of the review overhaul (#2232 to #2234), whose rules for who may change a thread stay ([`review-experience.md`](../review-experience.md)).

## Why

A review’s comments have no cap, and a page costs the same however many there are (“Decided by the owner”). Today:
- **Caps:** 50 comments a thread (`shared/catalog.mjs`), 1,000 threads, 200 of them open, 2 MiB of text (`REVIEW_THREADS_*`, `shared/limits.mjs`), and 200 comments a send (`shared/events.mjs`).
- **Every comment rewrites the whole block,** text and threads (`patchItem`, `server/review-comments.mjs`), so it costs more the longer the review runs.

## Decision

**A review’s threads and comments live in one append-only file, its journal, their only record. An index in memory is derived from it. The item keeps counts and the newest open threads.** `server/review-store.mjs` owns all three.

```mermaid
flowchart LR
  C["A change: a tool call, or the person’s act"] --> Q["The review’s queue"]
  Q -->|"1. append, fsync"| J["The journal, on disk"]
  Q -->|"3. apply"| X["The index, in memory"]
  Q -->|"2. item.patch"| I["The item: counts, first page, size"]
  Q -->|"4. delivery.send"| D["The other agent’s inbox"]
  J -->|"read once after a load"| X
  I --> T["The browser and agents"]
  X -->|"any other page, its words from the journal"| T
```

### The journal

`reviews/<thread id>/<item id>.jsonl` in the data folder, `0600` in folders made `0700`. One JSON value a line, each ending in `z`, 8 hex digits of a CRC-32 of the rest of the line, started from its own offset, so no other place gives the same one (`server/crc32.mjs`: Node’s came in 22.2, and Postbox runs on 22.0): a line that’s damaged, or a copy of one in another place, doesn’t match and counts as lost. The kinds:

| Line | Fields |
|---|---|
| **A comment** | `k: "c"`, `t` thread id, `a` author (`you` or `@handle`), `x` words, `e` if it’s the person’s correction, `i` the person’s comment’s own id, made by the page with its draft. A thread’s first also has `p`, its place (line, columns and quote, or an app’s anchor and region, or a file’s `media`, [`review-media.md`](review-media.md)), and `on`, the revision whose text that place is on |
| **A change of threads** | `k: "s"`, `r` revision, `ch`: up to 500 of `[thread id, { s: status, p: place, on: revision, x: old text }]`, with only what changed. Each that finishes a thread on the draft, resolved or outdated, carries `x`, its excerpt then and which of its lines is the thread’s own, as `excerptOf()` gives them (`shared/review-diff.mjs`) |
| **A revision** | `k: "r"`, `r` its number, `kept`: what `keptLines()` gives (`shared/review-follow.mjs`), moved blocks included, as runs of `[old line, new line, count]`. Every revision writes one: unchanged text is one whole run, a text with no line kept is one run of no lines, and a change of format is `[]` |

A status is `open`, `addressed`, `resolved`, `outdated` or `deleted`. For an outdated thread, `on` is the revision before its text went, as `outdated.revision` is today. A finished thread is shown on the revision it was started on, which its first line says.

### The index

For each thread: its starter, the revision it was started on, status, place, old text, a key, and each comment’s offset, length, author and text hash; and the ids of the person’s comments. The **key** is a number that goes up by one each time a thread opens, finishes or is deleted, so the open and the finished lists are each in key order. It’s outside the state, as `shared/item-index.mjs` keeps its own. Each comment’s author and text hash come with the move, their first reader.

### What the item keeps

| Key | Holds |
|---|---|
| `review` | `size`, the journal’s bytes that count; `lines`; counts of comments and of threads in each status; and the **first page**: the 20 newest open threads, each with its place, first comment, newest two and count |
| `reviewers` | for each reviewer: `handle`, `personaId`, `reviewed` (the revision it last reviewed), its last `verdict` and that one’s revision, `unheard`, `unasked`, its comment count, and `waits`: how many threads it started are addressed, or went outdated since `reviewed` |

`reviewers` replaces `reviews` and `unasked`. Since [review-state.md](../review-state.md) an entry of `reviews` also has `awaits`, the threads its author still has to answer, and `personId`, and the item has `required` and `asked`: the move keeps all four, and only `shared/review-states.mjs` reads inside `reviews`. The verdicts given on an older revision, which the revision menu shows, go into that revision’s entry in `past` as it’s replaced, the person’s included; the move fills them in from `reviews`, or that history would be gone for good. Stage 3 needs its fields to resend past the chain’s cap, find the agent that reviewed, and skip a Re-review with nothing left (`spent`, `server/review-rereview.mjs`, which will read `waits`).

Today a send’s comments are also kept whole in the item’s answer, the conversation’s voice line (`answerItem`, `server/blocks.mjs`) and the inbox entry. Each will keep `bytes: [from, to]`, the part of the journal the send fills, the count, and the first 2,000 characters, all a history line shows (`READING.item`). Whoever needs the whole answer reads that part, 50 comments at a time (“Pages”). Bytes, not line numbers: after a damaged file, lines count differently and would name another comment’s words. One from before the move keeps its words.

## A write

```mermaid
sequenceDiagram
  participant A as @critic
  participant Q as The review’s queue
  participant J as The journal
  participant S as Store
  participant D as Delivery
  A->>Q: review_block, a reply in critic-3
  Q->>Q: check the store, load the index if needed, decide
  Q->>J: write the lines at size, fsync
  Note over Q,D: one tick from here
  Q->>Q: check again
  Q->>S: emit one item.patch
  Q->>Q: apply the lines to the index
  Q->>D: send the author’s entry
  Q-->>A: Added 1 comment
```

1. **One queue.** Every write of a review’s `review`, `reviewers`, `files`, `answer`, `closed` or `block` takes its turn in it: the tools, withdrawals and outcomes; the person’s answer, correction, status and dismissal; a stopped or capped turn (`unheard`, `unasked`); and a file’s copy ending. Each is decided on the result of the one before.
2. **Check** that the store is writable and not closing, and note its epoch, new at each load and Retry (`server/store-recover.mjs`).
3. **Decide** from the index and `store.pending.item`. A `review_block` with a part that can’t be made is refused whole. An `update_block` leaves that thread’s entry out and says so, so a revision is never lost for one bad entry ([`intent.md`](../intent.md), “Function first”).
4. **Write** the lines at `size` and `fsync`; for a new file, every folder down to it too, at each try until one lands, since an earlier try may have made them and not synced them.
5. **In one tick,** repeat the check, and that the item is there. Then emit, apply and send. If the check fails, nothing is emitted, and the sender is told.

**It emits; it doesn’t commit.** `store.pending` sees held emits, never a commit in flight (`server/store-held.mjs`). On the real store, a turn that started while the person’s second send was a commit overwrote that send. So a comment is as durable as a chat message: a power cut can take the last few, and never half of one.

**One event names any number of lines:** the `item.patch` (or `item.move`, when a revision comes forward) that raises `size` also carries the content, the answer and `reviewers`. So a revision lands with its threads’ places or not at all.

**The journal is never cut.** Bytes past `size` were never named, and the next write goes over them. But after the event log fails, only Retry’s read tells which lines were named, so nothing writes to the journal while the store is closed. A queue outlives a Retry, so a late write ends before the next begins. Shutdown waits for the queues before `store.close()`.

### The first use after a load

A load or a Retry drops every index. The first change, or the first read past the first page, reads the journal up to `size` in 256 KiB pieces, yielding between them.

| Review | Journal | First use | Longest hold | Index |
|---|---|---|---|---|
| 135 threads, the longest measured | 0.2 MB | 3 ms | 2.8 ms | 0.3 MB |
| 13,500 threads | 19.7 MB | 104 ms | 4.2 ms | 8.7 MB |
| 100,000 threads | 146 MB | 523 ms | 2.9 ms | 63 MB |

Measured with the prototype on the developer’s Mac on 12 December 2026, at 4 comments a thread of 300 characters. Finding a page took 0.4 ms at most, among 10,000 open threads, so no list by line or starter is kept. The module as built checks every line, so its first use takes longer: 2 to 5 ms, about 0.1 s and about 0.9 s, with no hold over 10 ms and an index of 0.3, 13 and 96 MB.

## The texts of older revisions

Built in stage 3, before the journal, which changes nothing of it: each replaced text is a file in the review’s own folder, and the item’s `past` names it ([`review-experience.md`](../review-experience.md), “Older revisions”; `server/review-revisions.mjs`). Two things matter here:

- **The journal takes over `past`’s list of threads,** since a thread’s first line says the same. The rest of `past` stays.
- **The texts decide nothing.** Where a reopened comment goes is read from the journal’s `kept` runs, which cost one read however long the texts are.

## Changes to a thread

- **A revision** places each open and addressed thread by stage 3’s rule (`places`, `shared/review-follow.mjs`), in batches of 500 that yield. One whose text went is outdated. One with no line is on the whole text, so it stays where it is. Finished threads aren’t read.
- **A reply opens a finished thread,** and so does the person’s Reopen, or a reviewer’s on one it started, on a resolved one. A line comment is back on its line if every revision after `on` kept that line, by their `kept` runs. A quote goes where the draft has it exactly once, else on its line if that was kept and still has it. Otherwise it opens on the line it had, shown on the last one if the draft is shorter now (the line stored is never cut to fit, or the next reopening would count from the wrong one), tagged “Its text changed” with its old text quoted, so it’s never on other text without a sign. Over 12,000 random rooms this put line comments where placing them at each revision would, 180,470 of 180,470. It tagged 13% of quotes as changed that placing at each revision would have kept on their words, nearly all short ones that repeat; none landed on other text without the tag.
- **An Approve settles** the addressed threads its sender started, the person’s as a reviewer’s.
- **Closed is the review’s state, not its threads’.** Closing writes nothing to the journal. `update_block` opens the review again, with its threads as they were, when its content changes; any other is written on it, closed.
- **Echoes.** An entry whose first comment is the thread’s first is that thread sent back. Its texts are counted against the thread’s, by hash, and only what’s left over is new. So a thread sent back whole, or as a page showed it, adds nothing. Any other entry is all new words. An echo’s `open` never opens a finished thread.
- **An entry in `update_block`** is `{ id, status?, comments? }` for a thread there is; with neither, it’s left out. An echo’s place is ignored. Any other entry may repeat the thread’s place or leave it out; with another place it’s left out, saying to use a new id. An echo of a deleted thread changes nothing.

### Deleting a thread

`update_block` takes `{ id, delete: true }` on a thread its author started, in any state, and writes one `s` line. Its place there says “Deleted by @author at revision 7, with 3 comments from @critic and 1 from you”. Its id stays taken, a reply or a correction is refused, and no page gives its words. What the person wrote there unread still reaches the author at its next turn: a send’s page has those words, marked as deleted, and gives them to the review’s author alone. A delete hides: the words stay in the journal until the conversation is erased, and that line and the author’s answer say so.

## Pages

| Page | Size | Cursor |
|---|---|---|
| Open threads: all, on a range of lines, or one starter’s | 20 | the last one’s key |
| One revision’s finished and deleted threads, newest first | 50 | the revision and the last one’s key |
| A thread’s comments, newest first | 50 | the thread’s id and a comment’s number |
| One send’s comments, in the order sent | 50 | the answer line’s item id and a comment’s number |

A page is the next ones below its cursor, so a thread that changes meanwhile is never an error, and a tab draws each once, by id. A cursor holds no file offset, and a malformed one, or another review’s, gets a 404.

- **The browser** gets the first page with the item, and the rest from `GET /api/threads/:id/items/:itemId/review`, with its `seq` and `epoch`, as item ranges have (`server/items-routes.mjs`). It goes through a projection in `server/public-state.mjs` that answers nothing unless `items` is public.
- **Agents** use `read_message { id, cursor }`, up to `READING.part` characters. Their history gives the counts and the first page, cut as any item is.
- **A turn** for a review, an answer or a Re-review gets up to 50 comments and a cursor. Their words are read just before the adapter is called, where a host’s turn is already prepared (`server/turn-run.mjs`). A Re-review lists its reviewer’s open and addressed threads, and those outdated since `reviewed`.

**The person’s send** is one request, up to the 4 MB a JSON body may be (`server/request-body.mjs`), one append and one event: it arrives whole or not at all. Each comment has an id of its own, so a send repeated after a lost answer adds only the ones that aren’t in yet, and after a reload the page asks which of its draft’s ids landed. The tab splits a larger send into several, the verdict with the last; one turn takes them together (`sameBlockAnswer`, `server/entry-groups.mjs`). A reply to a thread deleted meanwhile stays a draft, and the rest is sent.

## What stays bounded

| Bound | Size |
|---|---|
| A comment, a quote, an old text | 4,000, 2,000 and 1,000 characters, as today |
| New comments in one tool call | 50 |
| The first page in an `item.patch` | about 25,000 characters at 300 a comment, 247,000 at most |
| A hold of the event loop | 50 ms, in the two linear ones: a revision (in open threads) and a first use (in that journal) |

## When something fails

| What fails | What happens |
|---|---|
| A crash or power cut during a write | Bytes past `size` name nothing, and the next write goes over them |
| The event log’s write | The store closes. Changes in the queue are refused, and the person’s words stay a draft. Retry reads what landed and the journal again, so each change is whole or absent |
| The journal’s write (a full disk) | That change is refused, saying why. The store stays open |
| A journal cut short, missing or damaged | Lines that can’t be read are skipped and counted against `lines`, and the review says how many were lost. If the byte before `size` isn’t a newline, the next write starts with one, so the damage can’t take a new line with it. One cut short or damaged while Postbox runs refuses that one change or page, and the next reads the journal again. A link, a folder or a pipe in its place is never read or written |
| Events older than the journal (a backup) | The review reads as it was then, and goes on from there |
| Deleting a conversation | Before anything is stopped or removed, its folders are renamed `<thread id>.erased`, for everything the delete covers: an agent’s or a project’s takes several. If one can’t be, all have their names back and the delete is refused, saying why. Then the threads are removed, and the folders once that is on the disk. A change sent meanwhile is refused, since its review is gone. A load or a Retry finishes a delete cut off by a crash if the thread is gone, and renames the folder back if not. Any other folder nothing names is kept, as an asset is (`server/asset-orphans.mjs`). A cleanup that fails there is logged, and tried at the next load: it never keeps Postbox from starting. |

The prototype ran 1,400 random rooms on the real store, with failed and half-written lines, Retry and copies taken mid-write. Every comment, status and order equaled a plain list’s. A second test cuts the power at 8,000 random points, on a simulated disk. Taking out step 5’s check, the closed store’s rule, the one queue or the newline fails a test. A third holds the `kept` runs against placing at every revision (“Changes to a thread”).

## Existing rooms

A review moves on its first write, or in a background pass, one at a time. The queue reads it as `revisedReview` does (`server/review-person.mjs`), with comments kept only in an old answer. It writes the journal, then one `item.patch` that adds `review` and `reviewers`, replaces `block` whole without its threads, and sets `reviews` and `unasked` to `null`: a key set to `undefined` isn’t in the event log’s JSON, so a restart would bring it back. Readers look for `review` first, so one that runs while the event is held reads the old shape, whole, or the new. Until then readers build the first page from the old shape. A moved thread’s `on` is the current revision, or its `outdated.revision`. It’s filed under the revision `item.past` has it under.

`DATA_FORMAT` goes up by one, by hand, since a stored `item.patch` means something new (`server/store-format.mjs`). An older Postbox then refuses the folder, naming the version to run. A fresh start removes `reviews` too (`server/store-recover.mjs`).

## Remote hosts

The journal and the index stay on the laptop. On the host, `show_block` and `update_block` are queued while the laptop is away, and `review_block` asks (`TOOL_ROUTES`, `shared/remote-protocol-constants.mjs`), as today. The host’s snapshot has each review’s first page. Past it, a read needs the link, and says so.

The host checks an update with its own catalog (`hostUpdateRefusal`, `shared/block-updates.mjs`), so an older daemon would refuse `delete`. `PROTOCOL_VERSION` goes up by one with each of the two contract changes below, and a host is updated before its agent’s next turn.

## The order it’s built in

The numbers are those of [`review-cases.md`](../review-cases.md), whose sheets 1 to 4 are the page’s.

| Pull request | What it does | Reverted once released? |
|---|---|---|
| 5. The journal, unused | `server/review-store.mjs`, reading every status, with its crash tests | Yes |
| 6. An update sends changes | On today’s store: a thread the author leaves out is unchanged, its own included | Yes, but agents used to it would then lose threads they leave out |
| 7. The move | The route gives every thread at once, within today’s caps | **No:** the data format is new |
| 8. Delete | `{ id, delete: true }` | Yes: 5 already reads `deleted` |
| 9. Pages, no caps | The caps go, the 200 comments a send too | **No,** once a review has passed one |

6 comes before 7 because from the move on an agent reads a first page, and can’t send back threads it never saw.

## Alternatives

- **Slots** (this doc on 11 December 2026): a private index in the state and a 32-byte file for each finished thread. It needs no first read, but keeps two records in step, and 10,000 slots take about 49 s to sync (from 1,000 measured).
- **SQL:** the owner ruled out a relational schema on 28 October 2026 (`designs/508/requirements.md`, ST-1).
- **Threads in the state:** every comment stays in memory and in each snapshot.

## Decided by the owner

- **10 December 2026:** comments have no cap, and a page costs the same at any size.
- **11 December 2026:** an author may delete its own thread; a revision may be linear in open threads; a reply opens a finished thread; a line comment follows only where the diff keeps its line.
- **12 December 2026:** an older revision shows its own text and the finished comments started on it; one read of a review’s file on first use after a restart is fine; an author may delete its thread with the person’s words in it unread; the person’s Approve settles their own addressed comments.

## Revisit when

- A first use takes over 250 ms in a real room: keep a checkpoint of the index.
- The indexes of a room in use pass 100 MB: drop the least used.
- Reviews’ `item.patch` events dominate the event log: send only the first page’s threads that changed.
