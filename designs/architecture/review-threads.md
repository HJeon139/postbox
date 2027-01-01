# Review threads: one journal a review, no cap

Part of [the architecture](../architecture.md): where a review block’s threads and comments live, how they’re written and read, and what stays bounded.

**Status:** decided 12 December 2026, for #2217. Built: pull requests 5 to 7 and 9 in “The order it’s built in”, so a review’s comments are in their journal ([`review-move.md`](review-move.md), which says how each change and read works, and where it differs from this), and every read of them is a page, with no cap (“Pages”). Next: deleting (8). “Why” says how it was before: stage 3 of the review overhaul (#2232 to #2234), whose rules for who may change a thread stay ([`review-experience.md`](../review-experience.md)).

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

A change’s answer waits until its journal line is synced, so an answer shown as done can’t be lost in a crash, though a slow disk holds it (the owner’s decision on #2602). The sync is awaited in the review’s queue, never on the server’s thread, and the review’s next change waits its turn behind it.

### The journal

`reviews/<thread id>/<item id>.jsonl` in the data folder, `0600` in folders made `0700`. One JSON value a line, each ending in `z`, 8 hex digits of a CRC-32 of the rest of the line, started from its own offset, so no other place gives the same one (`server/crc32.mjs`: Node’s came in 22.2, and Postbox runs on 22.0): a line that’s damaged, or a copy of one in another place, doesn’t match and counts as lost. The kinds:

| Line | Fields |
|---|---|
| **A comment** | `k: "c"`, `t` thread id, `a` author (`you` or `@handle`), `x` words, `e` if it’s the person’s correction, `i` the person’s comment’s own id, made by the page with its draft. A thread’s first also has `p`, its place (line, columns and quote, or an app’s anchor and region, or a file’s `media`, [`review-media.md`](review-media.md)), and `on`, the revision whose text that place is on; and `w`, the person who started it, where Postbox knows them by name (since pull request 9) |
| **A change of threads** | `k: "s"`, `r` revision, `ch`: up to 500 of `[thread id, { s: status, p: place, on: revision, x: old text }]`, with only what changed. Each that finishes a thread on the draft, resolved or outdated, carries `x`, its excerpt then and which of its lines is the thread’s own, as `excerptOf()` gives them (`shared/review-diff.mjs`) |
| **A revision** | `k: "r"`, `r` its number, `kept`: what `keptLines()` gives (`shared/review-follow.mjs`), moved blocks included, as runs of `[old line, new line, count]`. Every revision writes one: unchanged text is one whole run, a text with no line kept is one run of no lines, and a change of format is `[]` |

A status is `open`, `addressed`, `resolved`, `outdated` or `deleted`. For an outdated thread, `on` is the revision before its text went, as `outdated.revision` is today. A finished thread is shown on the revision it was started on, which its first line says.

### The index

For each thread: its starter, the revision it was started on, status, place, old text, a key, and each comment’s offset, length, author and text hash; and the ids of the person’s comments. The **key** is a number that goes up by one each time a thread opens, finishes or is deleted, so the open and the finished lists are each in key order. It’s outside the state, as `shared/item-index.mjs` keeps its own. Each comment’s author and text hash come with the move, their first reader.

### What the item keeps

| Key | Holds |
|---|---|
| `review` | `size`, the journal’s bytes that count; `lines`; counts of comments and of threads in each status; whom each starter’s threads wait on; and the **first page**: the 20 newest threads of the draft, each with its place, first comment, newest two and count |
| `reviews` | who said what, as [review-state.md](../review-state.md) has it, less what nothing reads any more ([`review-move.md`](review-move.md), “Who said what”) |

A send’s comments are also kept whole in the item’s answer, the conversation’s voice line (`answerItem`, `server/blocks.mjs`) and the inbox entry. With pages, each can keep `bytes: [from, to]`, the part of the journal the send fills, the count, and the first 2,000 characters, all a history line shows (`READING.item`). Whoever needs the whole answer reads that part, 50 comments at a time (“Pages”). Bytes, not line numbers: after a damaged file, lines count differently and would name another comment’s words. One from before the move keeps its words.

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

1. **One queue.** Every change of a review’s threads takes its turn in it: the tools, and the person’s answer, correction and status. Each is decided on the result of the one before. What else writes the item, as a dismissal or an answer being read, takes no turn: a change whose item was written meanwhile is decided again ([`review-move.md`](review-move.md), “A change”).
2. **Check** that the store is writable and not closing, and note its epoch, new at each load and Retry (`server/store-recover.mjs`).
3. **Decide** from the index and `store.pending.item`. A `review_block` with a part that can’t be made is refused whole. An `update_block` leaves that thread’s entry out and says so, so a revision is never lost for one bad entry ([`intent.md`](../intent.md), “Function first”).
4. **Write** the lines at `size` and `fsync`; for a new file, every folder down to it too, at each try until one lands, since an earlier try may have made them and not synced them. The folders sync beside the file, not after it, since its name is in its folder once it’s open, so a slow disk holds a first comment for about one sync, not four (`tests/review-answer-wait.test.mjs`). The change waits for every sync to end before its event, or before it’s refused when one fails.
5. **In one tick,** repeat the check, and that the item is there. Then emit, apply and send. If the check fails, nothing is emitted, and the sender is told. The person’s answer’s emits are held until the event log is synced through them (“The person’s answer waits for the log too”).

**It emits; it doesn’t commit.** `store.pending` sees held emits, never a commit in flight (`server/store-held.mjs`). On the real store, a turn that started while the person’s second send was a commit overwrote that send. So an agent’s comment, and the person’s correction, resolve or reopen, is as durable as a chat message: a power cut can take the last few, and never half of one. An agent’s call is answered once the log is synced (`unsaved`, `server/tool-gate.mjs`), though its page shows the comment before.

### The person’s answer waits for the log too

Its journal line synced isn’t enough: the event that names it reaches the page at once, and a power cut before the log’s next sync took both the answer and the event (#2602). So the emits of the person’s answer’s tick, its `item.patch`, its line in the conversation and its entry in the agent’s inbox, are held as emits behind a commit are, and `store.pending` sees them, so what’s decided next is decided on them. The writer numbers them in their turn, writes and syncs their line, and only then applies them and tells the listeners, the pages among them (`server/store-synced.mjs`, `writeSynced` in `server/store-commit.mjs`). The act is answered once they’re heard; the review’s next change doesn’t wait for that to be decided, but is held with it (“What waits behind it”). What else the answer does in that tick, such as releasing its agent’s need or ringing the person, is emitted there and held with them; whoever’s turn it is isn’t woken until they’re heard.

```mermaid
sequenceDiagram
  participant P as The person’s page
  participant Q as The review’s queue
  participant J as The journal
  participant W as The store’s writer
  participant L as The event log
  P->>Q: Submit review
  Q->>J: write the lines, fsync
  Q->>W: hold the tick’s emits: store.pending has them
  Note over Q: the next change may start
  W->>L: write their line, fsync
  W->>P: item.patch and the answer’s line
  Note over W: only now can a turn start from its inbox entry
  Q-->>P: the act’s answer
```

- **What waits behind it:** a change of the same review decided meanwhile, an agent’s comment or revision, or the person’s correction or status, names the answer’s bytes and threads, so it’s held until its own line is synced too, as the answer is, and answered once it’s heard (`server/review-store.mjs`). Its inbox entries start no turn before. Whatever else is emitted meanwhile, in any conversation, is held behind it as behind a commit, and heard right after it, with no sync of its own. A page drops an event numbered at or below one it has (`hear()`, `app/js/client.mjs`), so nothing later can pass it. A change that writes nothing, such as a part sent again that’s in already, is answered once the answer is heard, and refused with it. So is a read: the review’s page and `read_message` wait for it, outside the review’s queue, and never give words the log may still refuse (`tests/review-answer-log-reads.test.mjs`).
- **What it starts:** nothing, until it’s heard. Delivery reads an inbox through `store.pending`, so a turn would have started from the answer’s entry, the author idle or its turn ending meanwhile, and run on an answer the log could still refuse. So no turn takes an entry held for its sync, and its agent, with the reviewers it asks, is woken once it’s heard (`untilHeard`, `server/entry-held.mjs`). Dropped, it starts nothing (`tests/review-answer-log-turns.test.mjs`). An author’s `update_block` over it, refused since the author hasn’t read it, waits until it’s heard, then gives it whole, as it gives any unread answer (`server/block-unread.mjs`).
- **What it costs:** one sync of the log per answer, on top of the journal’s. With each sync at 150 ms, an answer to a review that has a journal is answered after about 320 ms, where it took 160, and three sent together after about 320, 640 and 800 ms, where they took 160, 320 and 480; the second is decided again once the first is heard, as any change whose item was written meanwhile is, and writes its lines again. A review’s first answer takes about 320 ms, where it took 625 before its folders synced beside its file (`tests/review-answer-log-sync.test.mjs`; measured on the developer’s Mac, 1 January 2027, median of 7). Its CPU doesn’t grow with the conversation: a pending read of its item applies only the held events, and never copies or indexes the conversation’s list (`pendingEntry`, `server/store-held.mjs`).
- **When the log’s write or sync fails,** the store closes, as at any failed write. The answer’s emits are dropped, never applied, and so are those of any change of the review held behind it, an agent’s comment or a second answer; each act is refused with the store’s cause, an agent’s call included, and the page keeps the draft. No turn started from it. What else was held is released onto memory, numbered on with no gap. Its journal bytes name nothing. After Retry it’s whole or absent, as the log on the disk has it. After a failed sync, the line may be there: then the answer is in, and a turn starts from its entry, as from any answer read back. The page kept the draft, so sending it again stores its comments a second time: they’re there twice, not lost.

**One event names any number of lines:** the `item.patch` (or `item.move`, when a revision comes forward) that raises `size` also carries the content, the answer and `reviews`. So a revision lands with its threads’ places or not at all.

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
- **An entry in `update_block`** is `{ id, status?, comments? }`, and what it does is [`review-updates.md`](review-updates.md)’s, built on today’s storage: which of its words are new, the status it leaves, and when it’s left out. A thread sent back whole, or as a page showed it, adds nothing. Here its words are compared by hash. A copy of a deleted thread changes nothing.

### Deleting a thread

`update_block` takes `{ id, delete: true }` on a thread its author started, in any state, and writes one `s` line. Its place there says “Deleted by @author at revision 7, with 3 comments from @critic and 1 from you”. Its id stays taken, a reply or a correction is refused, and no page gives its words. What the person wrote there unread still reaches the author at its next turn: a send’s page has those words, marked as deleted, and gives them to the review’s author alone. A delete hides: the words stay in the journal until the conversation is erased, and that line and the author’s answer say so.

## Pages

Built in pull request 9 (17 December 2026). A page is found in the index and reads only its own comments’ words, so it costs the same however long the review ran (`server/review-paged.mjs`).

| Page | Size | Asked for first by | Then by |
|---|---|---|---|
| The draft’s threads: the open and addressed ones, then those finished that were started on the revision now, each list newest first | 50 | nothing, or `read_message { id }` | its cursor |
| One older revision’s finished threads, newest first | 50 | `?revision=4` | its cursor |
| A thread’s comments, newest first, each with its number | 50 | `?thread=critic-3&before=57` | its cursor |
| One thread as it is now, with its first comment and its newest two | 1 | `?now=critic-3` | |

A page is the next ones below its cursor’s key, so a thread that changes meanwhile is never an error, and the page draws each once, by id. A cursor is what Postbox made: the review’s item id, its list, and a key, as base64url JSON (`server/review-cursor.mjs`). One that isn’t that, names another review, or names what the review hasn’t, is refused before anything is read: the route answers the same 404 as for any miss, and `read_message` says to send a cursor exactly as it was given.

- **The browser** gets the first page with the item, and the rest from `GET /api/threads/:id/items/:itemId/review`, with its `size` and `epoch`, through `publicReview` in `server/public-state.mjs`. The draft’s other pages come by themselves; an older revision’s first page when it’s opened, and each next 50 behind “Show 70 more comments” above the controls; a thread’s comments as “Show 57 more replies” shows the next 50 of them (`app/js/review-asks.mjs`). A page from before what the page heard since is added only where it lacks a thread or a comment’s words: the events heard carry every thread they changed.
- **Agents** use `read_message { id, cursor }`, in parts of `READING.part` as long text is. Without a cursor it gives the review, its draft’s first page, and a cursor for each other list: the draft’s next page, the rest of each long thread, and each older revision’s finished threads (`server/review-read.mjs`). Their history gives the counts and the first page, cut as any item is. A host with the laptop away gives the first page, and says a cursor’s page needs Postbox.
- **A turn** for the person’s sends gives their comments in full up to 50 and 16,000 characters of their words (`server/review-turn-text.mjs`), each comment’s words once, and for the rest names the answer line that keeps them, for `read_message`. The parts of a send past that are one line, but the newest, which says what to do next, so the turn is the same length however many parts the send has. A re-review gives its reviewer the newest 50 of its threads that wait, read from the open threads and its own outdated ones, and says how many more there are.
- **An app review** numbers a new region past `review.regions`, the highest “region N” any thread was ever on, since the page may not have every thread.

**The person’s send** is one request of up to 200 comments, one append and one event: it arrives whole or not at all. A longer send goes in parts of 200, in order, each its own request, with the verdict and what Approve settles on the last (`app/js/review-parts.mjs`). The owner ruled on 17 December 2026 that no turn acts on half a review: a part before the last is stored and told to no one. Its entry waits in each agent’s inbox, as one whose file still uploads does (`server/entry-held.mjs`), and it asks no reviewer and records no verdict. The last part lets them go, and one turn takes them together (`sameBlockAnswer`, `server/entry-groups.mjs`). A send whose last part never comes, as when the tab closes or a part is refused, wakes no one until the person’s next send or dismissal there, which takes it along; what wasn’t sent stays the draft, and a part that landed leaves it, so sending again adds none twice. A correction the person makes meanwhile waits with the parts. While a part waits, nothing says a message waits for the agent, and its `update_block`, outcome and withdrawal change nothing and give no part: they say the person is still sending, so the rest never answers a revision the page didn’t draw. A send that stops partway, as when the tab closes or a part fails, goes on by itself when the review is opened again on the revision it answers: the draft keeps the send’s id, its parts, the number of its next part and its verdict, and the page sends the rest as the same send, its parts numbered on to the same last part (`resumes`, `app/js/review-parts.mjs`). Comments written since go in its parts left while they hold them, so it still wakes its agents once; past that they go after it as a send of their own, with the verdict. If no part comes for 10 minutes (`STALL_MS`, `shared/review-parts.mjs`), its parts go to its agents as they stand, told which of how many they are and that the rest didn’t come; a wake is armed for it as each part waits, and again for each waiting part as the runtime starts (`server/review-stall.mjs`, from `server/inbox-listeners.mjs`). That ends the hold, so the author’s updates work again, and a part that comes after is a send of its own (the owner, 17 December 2026). A part the review already has, sent again as when two tabs resume the same send, is taken once and adds nothing: the item keeps which parts of its last 8 sends it has, each with a digest of its comments (`sendParts`, `server/review-send-parts.mjs`). One numbered as a part it has but with other comments is refused (`part-other`), never taken as in already, so no words are dropped as sent. Only the part a send stopped at can meet that, when it landed with its answer lost and its comments changed since; the page then sends what’s left as a new send, so the worst case is a comment stored twice.

## What stays bounded

| Bound | Size |
|---|---|
| A comment, a quote, an old text | 4,000, 2,000 and 1,000 characters, as today |
| New comments in one tool call | 50 |
| Entries in one `update_block` | 1,000 (`REVIEW_ENTRIES`) |
| Comments in one request of the person’s send | 200 (`SEND_PART`) |
| A page | 50 threads or comments |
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

A review moves on its first write, or in a background pass, one at a time. It’s read as its rules read it (`inlineReview`, `server/review-person.mjs`), with comments kept only in an old answer. Its turn writes the journal, then one `item.patch` that adds `review` and replaces `block` whole without its threads. Readers look for `review` first, so one that runs while the event is held reads the old shape, whole, or the new. A moved thread’s `on` is the current revision, or its `outdated.revision`. It’s filed under the revision `item.past` has it under.

`DATA_FORMAT` goes up by one, by hand, since a stored `item.patch` means something new (`server/store-format.mjs`). An older Postbox then refuses the folder, naming the version to run. A fresh start removes `reviews` too (`server/store-recover.mjs`).

## Remote hosts

The journal and the index stay on the laptop. On the host, `show_block` and `update_block` are queued while the laptop is away, and `review_block` asks (`TOOL_ROUTES`, `shared/remote-protocol-constants.mjs`), as today. The host’s snapshot has each review’s first page. Past it, a read needs the link, and says so.

The host checks an update with its own catalog (`hostUpdateRefusal`, `shared/block-updates.mjs`), so an older daemon would refuse `delete`. An update that sends changes left `PROTOCOL_VERSION` as it was ([`review-updates.md`](review-updates.md), “Remote hosts”): a host is updated by its version before its agent’s next turn, and a higher protocol cuts off the turns running at the upgrade. Deleting decides for itself, knowing that.

## The order it’s built in

The numbers are those of [`review-cases.md`](../review-cases.md), whose sheets 1 to 4 are the page’s.

| Pull request | What it does | Reverted once released? |
|---|---|---|
| 5. The journal, unused | `server/review-store.mjs`, reading every status, with its crash tests | Yes |
| 6. An update sends changes | On today’s store: a thread the author leaves out is unchanged, its own included | Yes, but agents used to it would then lose threads they leave out |
| 7. The move | The route gives every thread at once, within today’s caps | **No:** the data format is new |
| 8. Delete | `{ id, delete: true }` | Yes: 5 already reads `deleted` |
| 9. Pages, no caps | Every read a page; the caps go, and a send of more than 200 comments goes in parts. Built | **No,** once a review has passed one |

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
