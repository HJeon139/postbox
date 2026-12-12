# Review threads: a paged store with no cap

Part of [the architecture](../architecture.md). Where a review block’s threads and comments live once they leave the block, how a page of them is read, and what stays bounded. It is the architecture decision [`review-experience.md`](../review-experience.md) asks for before #2217’s code lands (its decision 2, “How many comments a review holds”). Its sibling, [`review-media.md`](review-media.md) (#2227), decides a review’s files and the `media` part of a thread’s place.

**Status:** proposed, 11 December 2026 (#2228). The owner answered its three questions the same day (“Decided by the owner”). Nothing here is built. Stage 4 of the overhaul builds it (#2217), on stage 3’s thread model (#2213 to #2216, in #2231 to #2235), whose statuses, `review_block` fields, settling and Re-review rules it keeps.

## Why

The person decided on 10 December 2026 that a review’s threads and comments have no cap, and are read in pages, each at constant time, however many there are (#2217). Today a review can’t grow, and each comment costs more than the one before:
- **Caps.** A thread holds at most 50 comments (`shared/catalog.mjs`), a review 1,000 threads (`REVIEW_THREADS_MAX`), 200 of them open (`REVIEW_THREADS_OPEN`) and 2 MiB of comment text (`REVIEW_THREADS_BYTES`, all in `shared/limits.mjs`). In the 30-revision run, 3 of the last 12 replies were refused at the 50-comment cap with nothing shown to the person ([`review-experience.md`](../review-experience.md), “Commenting”).
- **Every comment rewrites the whole block.** `review_block` builds the block with every thread and patches the item with the whole block and its `reviews` list (`apps.threads.patchItem`, `server/review-comments.mjs`), and the person’s answer and a correction do the same (`server/review-person.mjs`, `server/review-correct.mjs`). One `item.patch` carries the content and the previous text (up to 200,000 characters each, `LIMITS.longText`) and every thread, and `threadsError` walks every comment to check it. So a comment’s cost in the log, on the stream and in its checks grows with everything said before it.
- **The item’s `reviews` list gains an entry a call,** each naming its threads, and never shrinks.
- **The whole review rides wherever the item goes:** a conversation’s item ranges (`server/items-routes.mjs`), each snapshot, a remote host’s conversation snapshot (up to 16 MiB, [`remote-hosts.md`](remote-hosts.md), “Postbox and the daemon”), and every agent’s read of the block (`server/item-lines.mjs` lists every thread).
- **Finding a block lists the conversation’s items:** `review_block`’s `find` (`server/review-comments.mjs`), `update_block`’s `shownBy` (`server/block-update.mjs`), `bringForward` (`server/threads.mjs`) and `read_message` by block id (`server/read-message.mjs`). So each comment’s cost grows with the room’s history too.

The review overhaul holds page cost to the scaling bound for live paths: constant in room history ([`review-experience.md`](../review-experience.md), “Tests that hold it”). A review’s finished threads and old comments are history.

## Words used here

- **Open thread:** one that is open or addressed: it can still change status, and it moves when a revision lands. **Finished:** resolved, outdated, or closed with its review. **Deleted:** removed by its starter; it never comes back.
- **Reopen:** a finished thread made open again, by a reply in it (the owner’s decision, “Decided by the owner”) or by a status (stage 3: the person’s Reopen, or a reviewer’s `reopen` on a thread it started). Decision 1’s addressed back to open is a status change of an open thread, not a reopen here.
- **Ref:** `{ at, len }`, the byte offset and length of one line in the review’s file. Reading one is one positioned read.
- **Head:** the small record of an open thread that stays in memory (“The records”).
- **Slot:** a finished thread’s 32-byte file, which names its latest log entry (“Where it lives”).
- **Card:** a thread as it’s drawn collapsed: its place, its quote, its first comment and its newest two, its count.
- **Cursor:** a short string an answer gives, which the next read hands back to go on from there.
- **Generation:** a number on the review that each revision raises.

## Decision

**A review’s comments, quotes and finished threads go to an append-only file of the review’s own, beside the event log, and each finished thread gets a slot named by its id that finds it in one read. The state keeps a bounded summary on the item and a private index of the open threads only. A page of anything is read from a cursor, in a fixed number of steps.**

```mermaid
flowchart LR
  subgraph State["In memory, in the snapshot"]
    SUM["the item’s review summary (public): counts, verdicts, generation, first page of cards"]
    IDX["reviewThreads (private): a head per open thread, the lists, the log’s newest entry"]
  end
  subgraph Files["The review’s files"]
    C["comments, each pointing at the one before in its thread"]
    Q["quotes and excerpts"]
    LOG["log entries, each pointing at the one before"]
    SL["slots: one per finished thread, named by its id"]
  end
  IDX -->|refs| C
  IDX -->|refs| Q
  IDX -->|"ref to the newest"| LOG
  SL -->|ref| LOG
  SUM -->|"built from"| IDX
  SUM -->|"cards read from"| Files
  P[The browser tab] -->|"GET …/review?cursor"| R[A page read]
  A[Agents] -->|"read_message { id, cursor }"| R
  R --> IDX
  R --> Files
```

It rests on three facts about a review:
- **Comments are append-only.** A reply, an agent’s comment and the person’s correction (#858, written after the comment it corrects) all add; nothing edits one. So a comment is written once and read by its ref.
- **A finished thread changes only when it reopens, takes a correction, or is deleted.** Resolved and outdated threads leave the column for the comment log ([`review-experience.md`](../review-experience.md), “Threads: states, collapse and the comment log”, whose state diagram shows each way back). So a thread that finishes is written once, whole, as a log entry; each later change appends a new entry and points its slot at it.
- **What changes is the open set.** Only open threads change status and move when a revision lands. They are the work in progress, not the history.

### Where it lives: one file and a folder of slots per review

- **The log file** is `reviews/<thread id>/<item id>.jsonl` in the data folder, where the thread is the one the review’s item is in (a conversation, a topic thread or a side thread), one JSON value a line, `0600` in folders made `0700`, as archive files are ([`305-archive-turns.md`](../305-archive-turns.md), I7, “Private”). Its path is built from the thread and item the state holds, each matched against the id pattern, never from a request (as I6, “Validated reads”). It is only ever appended to.
- **The slots** are `reviews/<thread id>/<item id>.slots/<the first 2 hex digits of the id’s SHA-256>/<the id in hex>`: one file of 32 bytes for each finished or deleted thread, made when it first finishes. Thread ids are letters, digits and `- _ . :`, up to 64 (`id()`, `shared/schema.mjs`), so the hex name is at most 128 characters, and it tells `A` from `a` on a file system that doesn’t. A slot holds two halves of 16 bytes, each a ref to one of the thread’s log entries: its offset (48 bits), its length (16 bits) and the entry’s nonce (64 random bits, which the entry’s line carries too), little-endian. All zeros is an empty half. A half is valid when its length isn’t 0, `at + len` is at most the committed `size`, and the line there checks as “Every line names itself” says, for this thread, with the same nonce. A read takes the valid half with the larger offset, falling back to the other when one fails: one file read of 32 bytes and at most two line reads. A write goes to the half that isn’t the newest valid one, so a torn write never loses the slot’s last good ref.
- **Slots are written after the commit that names them.** Each finish, reopen-ending change or delete puts the thread’s id, ref and nonce in its `review.thread`, so the log is the record of every slot. The queue writes the slots right after the commit, unsynced, and syncs them, and each folder that gained one, in the background, a few at a time (2: libuv’s pool has 4 threads, since Postbox doesn’t set `UV_THREADPOOL_SIZE`, and every commit’s `fsync`, page read and log append shares it), never holding a commit or a snapshot for them. So slots are rebuilt from the log rather than trusted to the disk: the index keeps `slotsFrom`, the offset of the oldest log entry whose slot may not be synced yet, and once the slots before it are synced, the queue commits a `review.thread` that moves it forward, with the review’s next change or on its own when none comes, as after a close. A slot write or sync that fails leaves `slotsFrom` where it was, and is tried again with the review’s next change or at the next load; meanwhile the commit’s own list keeps answering. A load reads the log file from `slotsFrom` to `size`, a run bounded by the slots still unsynced at the crash, never by the review’s history, and writes each entry’s slot again. That rewrite is `server/review-store.mjs`’s too, run as it first opens a review after a load, so it stays the one module that reads the index. Until a slot is written, that module answers from the commit’s own list. So a close or a revision that finishes thousands of threads costs one sync of the log file and its commit, and the slots follow behind it.
- **Every line names itself:** its kind (`comment`, `quote`, `excerpt` or `log`), its review’s item id, its thread’s id and its own offset. A read checks all four against what it was asked for, refuses a `len` of 64 KiB or more (the largest record, a log entry, is under it: “The records”), and refuses a ref past the log file’s committed length, `size`, kept in the index. A ref that points anywhere else gets a 404 and no bytes.
- **Written before it’s named** (as #305’s I1, “Order”): the queue appends the lines and `fsync`s the log file, and the folders it made, then commits the events that name them. A crash between the two leaves bytes no committed `size` vouches for. The queue keeps the log file’s end itself (each line holds its own offset, so the write can’t leave the offset to the system), and appends at exactly the committed `size`. On its first write after a load, a Retry, or a write or commit that failed or was refused, it reads the file’s length: when that’s above `size`, it cuts the file back to `size`, so bytes that were never committed can’t become committed when later appends grow `size` past them. When it’s below, see “Failure modes”.
- **One queue per review,** in `server/review-store.mjs`, the module that reads the index: every change to a review goes through it, so its appends and its commits are in one order. The queue reads what it decides on through `store.pending` (#601), and commits in the function form, as #305’s I8, “Checked where it is sequenced”, does: if the item is gone, the thread’s newest comment isn’t the one the new line points at, or `size` isn’t where the append began, the commit is `[]`, its bytes are left unnamed, and the change is tried once more from the start, after the file is cut back to `size`. A change to a finished thread always appends, so the `size` check covers it with no other read. These go through it: `show_block`’s and `update_block`’s threads and revisions, `review_block`, the person’s answer, correction and status changes, a delete, a close, the move of an old review, and a review file’s arrival (`item.file`, [`review-media.md`](review-media.md), “The copy runs in the background”), so a file that becomes ready is ordered with the revisions and comments around it. An agent hears of a change (`apps.delivery.send`, and a turn’s `named`) only after its commit.
- **Within one `update_block`,** a revision’s placement comes first and its thread changes apply to the new text, as today. A call with a change that can’t be made (a comment on a deleted thread, a delete of someone else’s thread) is refused whole, saying which, as `review_block` refuses today (“Nothing was added”).
- **Deleted with its thread.** Erasing a conversation, or a topic or side thread alone (`erasedWith`, `server/session-lifecycle.mjs`), drops `reviewThreads[thread id]` for each thread it erases in the same commit, then removes `reviews/<thread id>/`. A pass at load removes only folders set aside as `.erased` whose thread is gone; any other folder is kept, as a room’s asset is (`server/asset-orphans.mjs`). The first files there are the texts of older revisions ([`../review-experience.md`](../review-experience.md), “Older revisions”), which built these rules (`server/review-folders.mjs`), and a fresh start removes `reviews` too.

A change costs one `fsync` of the log file beside the commit’s, however many threads it touches: 4.2 to 4.6 ms each on the developer’s Mac ([`store.md`](store.md), “Commits, recovery and the writer”). Slots sync in the background after it, and nothing waits on them (above). This keeps the store’s data model, key/value and documents with no schema (`designs/508/requirements.md`, ST-1), and adds no dependency.

### The records

```mermaid
erDiagram
  ITEM ||--|| SUMMARY : "public"
  ITEM ||--o| INDEX : "reviewThreads, private"
  INDEX ||--o{ HEAD : "one per open thread"
  HEAD ||--|{ COMMENT : "first, newest, the person’s newest"
  COMMENT |o--o| COMMENT : "before"
  HEAD ||--o| QUOTE : "quote, excerpt"
  INDEX ||--o| LOG_ENTRY : "newest"
  LOG_ENTRY |o--o| LOG_ENTRY : "before"
  LOG_ENTRY ||--o{ COMMENT : "first, newest"
  LOG_ENTRY ||--o| QUOTE : "quote, excerpt"
  SLOT |o--|| LOG_ENTRY : "latest for its thread"
  SUMMARY ||--o{ CARD : "first page"
```

| Record | Where | What it holds | Its size |
|---|---|---|---|
| **Comment** | log file | `author`, `text`, `edited?`, its number in its thread, and `before`: the ref of the comment before it in the thread, or null | up to 4,000 characters of text (`COMMENT_MAX`) |
| **Quote** | log file | a selection’s quoted text, written once when its thread starts; for a line comment, its line’s text, written when it finishes, so a reopen can find the line again | up to 2,000 characters (`QUOTE_MAX`) |
| **Excerpt** | log file | a finished thread’s lines and two each side, from the text it was on when it finished: the revision’s that outdated it (decision 9), or the draft’s when it was resolved or closed | up to 1,000 characters |
| **Head** | index | an open thread’s id, starter (`by`), status, the revision it was made on, its place, its quote’s and excerpt’s refs, its comment count, how many comments each handle wrote in it, the refs of its first, newest and the person’s newest comments, short hashes of its newest 50 comments’ texts (“What agents send and get”), and the ids before and after it in each of its lists. Its place is `line`, `col`, `endLine` and `endCol`; or an app’s `anchor` and `region`; and, on a review’s file, `media` (a name of up to 64 characters, a SHA-256, or while its file copies its copy’s id, and a time, frame, line or region, [`review-media.md`](review-media.md), “Comments on a frame, a point or a box, and a line”) | fixed but for one count a commenter: ids, numbers, refs, hashes and `media`’s name, no comment text |
| **Log entry** | log file | a finished or deleted thread: its head’s fields as they were, `left` (resolved, outdated, closed or deleted) and the revision it left at, its nonce, and `before`: the ref of the log entry before it. Its quote and excerpt stay refs. A deleted thread’s entry keeps only its id, starter, the revision and its commenters’ counts | about 1,000 characters, and one count for each of its first 200 commenters, then a total for the rest, so it stays under 64 KiB |
| **Slot** | its own file | two halves, each a ref and a nonce, the newest valid one naming the thread’s latest log entry | 32 bytes |
| **Index** | state, private: `reviewThreads[thread id][item id]` | the heads; the newest-first list’s ends; for each line and each starter with open threads, its list’s ends; the log’s newest entry and count; the counters for the ids Postbox makes; the file’s committed `size` and `slotsFrom`. A closed review keeps only its remainder: `size`, `slotsFrom`, the log’s newest and count, and the counters, so its log can still be read and checked | linear in open threads, and in the lines and starters that have them; a fixed remainder once closed |
| **Card** | the summary, a page, an event | a head’s place and status, its quote, its excerpt if it has one, its first comment and its newest two, its count, and a cursor for the comments between | up to about 15,100 characters: a quote, an excerpt and three comments |
| **Summary** | the item, public: `item.review`, which the event of the same name sets, as `item.text` sets `text` | counts (open, addressed, resolved, outdated, closed, deleted, comments), the generation, each reviewer’s newest verdict with its revision and its comment count (one entry a reviewer, in place of the `reviews` list), and the **first page**: the cards of the 20 newest open threads | up to about 302,000 characters of cards, and one entry a reviewer |

The block itself (`it.block`) keeps only what its agent sent: content, previous, files, format and the rest. It holds no threads.

### Thread ids

A thread’s id is what names it to agents and the person, as today. The author names its own threads’ ids in `show_block` and `update_block` (`id`, required by the catalog), so no answer has to come back before it can name a thread again, which a remote host needs (“Remote hosts”). Postbox makes the others as today: a reviewer’s are `<handle>-<n>` (`review_block`), the person’s `you-<revision>-<n>` (`server/review-person.mjs`), each past any id the review has. Each id is unique within its review:
- **Is an id taken?** It is a head (one map lookup), or its slot holds a valid half (one file read of 32 bytes, and the line it names, read and checked). Nothing else is read.
- **The numbers Postbox makes** come from counters in the index, one for the reviewers and one for the person, tried upward until the id isn’t taken, as today’s loops do, so a review moved from the old shape goes on past its old ids.
- **An id the author sends** that isn’t taken starts a new thread with that id; one that is taken names that thread, open, finished or deleted, as today’s `threads` entries do. Today an author’s thread it leaves out goes, so an agent may reuse an id such as `t1` for a new thread. So an entry for a taken id that carries an anchor (a line, a selection, an app’s anchor or `media`) other than that thread’s is refused whole, rather than read as a reply that reopens the old thread somewhere else: “`t1` is already a thread (resolved at revision 4). To reply, send it without an anchor; to start one, use a new id.” A reply sends no anchor, and a thread sent back whole by the old guide carries its own, so both pass.

### What a page is, and how it’s addressed

A page is a fixed number of records read along one list from a cursor. Reading it follows that many links and reads that many refs, so its cost is its own size, never the review’s.

| Page | List | Size | Cursor holds |
|---|---|---|---|
| **Open threads, newest first** | every head, by when it became open (started, or reopened) | 20 cards | the generation, the next head’s id |
| **Open threads on lines** (the column) | each line’s heads, by when they became open; a line range is walked line by line | 20 cards, from at most 1,000 lines | the generation, the line, the next head’s id on it |
| **A starter’s open threads** (a reviewer’s, at re-review) | each starter’s heads, by when they became open, newest first | 20 cards | the generation, the starter, the next head’s id |
| **The comment log** | log entries, newest first, through `before` | 50 entries shown, from at most 500 read | the next entry’s ref |
| **A thread’s comments** (“Show N more replies”) | the thread’s comments, newest first, through `before` | 50 comments | the thread’s id, the next comment’s ref |

- **The comment log shows each thread once, as it is now.** A log entry is a record of one time a thread finished, took a correction, or was deleted. Reading one, the page reads its thread’s slot: it shows the entry only when the slot names it and the thread isn’t open again. So a thread reopened is shown in the column, not the log; one that finished twice shows its latest finish; a deleted one shows one line (“Deleting a thread”). Each entry costs one slot read, so a log page reads at most 500 entries and 500 slots. An answer with fewer than 50 entries, or none, and a cursor is a valid one: the tab asks again, up to 5 requests, until it has 50 to draw, then shows “Load more”. The bar’s count of the log is the summary’s resolved, outdated, closed and deleted counts, never the number of entries, which counts each finish.
- **Cursors are plain base64url JSON, not secret, and never trusted:** the review’s item id, the kind, and what the table says. They hold ids and offsets anyone reading the review could learn, so they aren’t signed. The route checks that a cursor’s item is the route’s, and `read_message` that it is the review its `id` names in the agent’s own conversation; every ref in it is checked as “Where it lives” says.
- **A list cursor survives a revision.** It goes on while its next head is open, and the answer says `changed: true` when the generation moved since the cursor was made, so the reader knows the list changed under it, and an agent reads on rather than starting over. A list cursor whose next head is no longer open, or for a line cursor no longer on that line, gets “That page has changed”, and the reader starts that list again; the browser tab keeps what it already drew and drops repeats by id, so a list that changes while it’s read can’t loop.
- **A thread’s comments cursor is checked by its thread:** served while the thread is open, or finished and its slot’s latest entry isn’t a delete, so a finished thread’s “Show N more replies” works from the log.
- **The first page** is the summary’s, already on the item. In the one 30-revision run measured, 2 of 135 threads were open at revision 30 ([`review-experience.md`](../review-experience.md), “Commenting”), so a review like it draws with no request at all.
- **A thread sits under the line its text starts on,** where the column draws its card, so a range read finds it once the view reaches that line. A comment on a review’s file sits under the draft line that names the file, as `media` says. An app review’s threads have no line: they sit under one list of their own, which the column reads as a line.
- **The line walk is bounded by the request:** at most 1,000 lines, each one lookup; a range with no open threads costs its lines, never the review’s threads.
- **A log page groups by revision as it reads:** entries are written in the order threads finish, and revisions only go up.
- **An agent’s page also stops at `READING.part`** (40,000 characters), the most one `read_message` returns, and its cursor goes on from there.

### Writes

Who may make each change is stage 3’s (#2231 to #2235); this table says what each costs the store.

| Change | Who | Files | Index | Events, in one commit |
|---|---|---|---|---|
| A new thread | anyone | its first comment, and its quote if it has one | a head at the front of the newest-first list, its line’s and its starter’s | `review.thread` and `item.review` |
| A reply or a correction, on an open thread | anyone | one comment, pointing at the thread’s newest | the head’s newest ref, count, hashes and commenters’ counts | the same |
| A reply on a finished thread: it reopens | anyone | one comment, pointing at the thread’s newest | a head again, at the front of its lists (“Reopening a finished thread”) | the same |
| A reopen by status: the person’s Reopen, or a reviewer’s `reopen` | the person, on any resolved thread; a reviewer, on one it started (stage 3) | none | a head again, at the front of its lists | the same |
| The person’s correction, on a finished thread | the person | one comment; a new log entry with the same status; its slot | none: it stays finished | the same |
| Open → addressed | the author, on a thread someone else started | none | the head’s status | the same, and a Re-review entry for its starter (#2235) |
| Addressed → open | the thread’s starter, or the person | none | the head’s status | the same |
| Resolved | the author on its own thread; its starter on its own open or addressed thread (stage 3’s `settle` and `resolve`); the person on any | one log entry, pointing at the log’s newest, with its excerpt (and a line comment’s line text); its slot | the head leaves its lists; the log’s newest and count | the same |
| An approval settles (stage 3’s `settle`) | a reviewer | one log entry, with its excerpt and line text, and a slot, for each of its addressed threads | those heads leave their lists | one commit for each batch of 500, the verdict with the last; a crash between leaves the rest addressed, and the approval sent again settles them, since resolving a resolved thread changes nothing |
| Deleted | the author, on a thread it started | one log entry, `left: deleted`; its slot (“Deleting a thread”) | the head, if open, leaves its lists and is dropped from the index | the same; `item.review` drops it from the first page and refills it |
| A revision | the author | a log entry, an excerpt and a slot for each thread it outdates | each open thread’s new place; each line’s list rebuilt; the generation up | with the content’s `item.patch`; a Re-review entry for each reviewer whose thread’s text changed or went (stage 3’s `rereview`) |
| A file of the review arrives | the copy | a log entry and a slot for each thread on it that it outdates: at `ready` when its SHA-256 differs from the one the thread was made on, and at `failed`; at `ready` it fills in the SHA-256 of each thread made on its copy | those heads leave their lists, or take their SHA-256; a Re-review entry for each reviewer it outdated, unless one from that revision still waits ([`review-media.md`](review-media.md), “Comments on a frame, a point or a box, and a line”) | with `item.file` |
| The person’s send | the person | its comments, in appends of 50 | as for each comment; the send’s id, how many of its batches are in, and their entries, until its last | one commit for each 50; its answer entries, one for each 50, become deliverable together with the last batch and its verdict, so the author never starts a turn on part of a send, and one turn takes them all (decision 7). A send left part-way (a closed tab) is delivered as it stands, without a verdict, once 60 seconds pass with no next request of it, the time a JSON body has (`server/request-body.mjs`), counted from its last batch’s commit, a request of it already arriving counting as the next; entries delivered so are not delivered again with a later batch, so nothing is held for good, and a load arms the same 60 seconds for any send its index holds part-way |
| A close (withdraw or dismiss) | the author or the person | a log entry, with its excerpt and line text, and a slot, for each open thread, `left: closed` | the heads and lists dropped; the remainder kept | with the close; its open and addressed counts move to `closed`, and the column empties |

```mermaid
sequenceDiagram
  participant A as @critic
  participant Q as The review’s queue
  participant F as The review’s files
  participant S as Store
  participant P as Tabs with the conversation open
  A->>Q: review_block, a reply in thread critic-3
  Q->>S: read the head through store.pending
  Q->>F: append the comment, before = the head’s newest, then fsync
  Q->>S: commit review.thread and item.review, checked as sequenced
  S-->>P: item.review with counts and critic-3’s card
  Q-->>A: Added 1 comment
```

- **`review.thread`** is a new private event: the heads it adds, changes or removes, the lists’ ends, the log’s newest and count, the counters, the file’s new `size`, and `slotsFrom` when it moves. Its reducer keeps each list, each change a fixed number of link updates, and drops `reviewThreads[thread id]` whole when the thread is erased.
- **`item.review`** is a new public event: the counts, the generation, the ids of the threads that changed (up to 20; past that, `many: true`, and a tab rereads what it loaded), and the first page’s change (cards to put, ids to drop, and the cards that refill it). It carries at most 20 cards, the first page’s size, however many threads its commit changed. A tab that loaded a later page, or the log, refreshes what it holds whose id is listed (moving a reopened thread from the log to the column, or drawing a deleted one’s line). Its `threadId` is the thread the item is in, as `publicFrame` matches it (#1155), so it reaches only tabs with that thread open; a review thread is named by `id` in a card and by `ids` in the list, never `threadId`.
- **Where item events are tracked, both are added:** the pending view’s item events (`LISTS` in `server/store-held.mjs`) gains `item.review`, and `reviewThreads` gets a pending read of its own, per head (below), not an entry in `LISTS`, whose view copies the whole list; its call sites go in `tests/store-held-guard.test.mjs`; the host snapshot’s dirty check (`onStoreEvent`, `server/remote/turns-snapshot.mjs`), the thread headers (`touched`, `server/thread-headers.mjs`) and the tab’s handlers (`app/js/thread.mjs`) take `item.review` as they take `item.patch`. The sweep is `git grep -n "'item.patch'" -- server shared app`.
- **A new data format.** Both are event types an older Postbox can’t replay, so `DATA_FORMAT` goes up by one in the release that adds them, once whatever else that release adds is counted ([`store.md`](store.md), “Which data format it holds”, and `tests/store-format-events.json`).
- **Six writes are linear, each in a bounded part of one review, never in its history.** A revision and a close are linear in open threads; an approval’s settle in that reviewer’s open threads; a file’s arrival in the threads under the draft line that names it; the person’s send in its comments; and the move of an old review in that review, which the old caps bound. Each runs in batches of 500 that yield the event loop between them. The owner accepted this for revisions (“Decided by the owner”).
- **A revision** builds one map of the new text’s lines once, places each open thread by its quote or its line’s text as stage 3’s `follow` does (#2213, `findQuote` and `findLine`), and leaves a comment on a file open on the hash it was made on until that file’s `item.file` decides, or outdates it at once when the revision names no file of that name ([`review-media.md`](review-media.md)). It commits once, with the content, each head whose place or status changed: its id, place and status. Finished threads aren’t read at all. This departs from stage 3, whose `follow` places resolved threads too and marks one whose text went `outdated` while it stays resolved, so `setThreadStatus` refuses to reopen it (#2233). Here a finished thread keeps the place it had when it finished, and a reopen places it then (“Reopening a finished thread”): the person’s or its starter’s Reopen of one whose text is gone succeeds, on its old line with its excerpt and the sign, and stage 4 drops that refusal. Other changes to the review wait in its queue meanwhile. Revisit when a measured revision, close, settle, arrival or send holds the event loop more than 50 ms at once, the stall the store’s own snapshot is held to (`designs/508/storage-design.md`, “Snapshots and pruning”, S2), or its commit does.
- **Finding a block is a fixed step:** by item id through the item index (`positionOf`, `shared/item-index.mjs`), and by block id through a map beside it, kept by the reducer for each conversation across its topic and side threads (`conversationThreads`), from each block id to every valid block item with that id, in order. It keeps duplicates, so `review_block` and `read_message` still refuse two blocks with one id and name both; it holds every block, reviews with no threads and old-shape reviews among them, and drops a thread’s entries when that thread is erased alone. `review_block`’s `find`, `update_block`’s `shownBy`, `read_message` by block id and `bringForward` (by the item index) all use it. It lives where the item index does, outside the state and never in a snapshot (`shared/item-index.mjs` keeps its index in a `WeakMap` keyed by the list), one map per list, in that list’s item-index entry, and a lookup asks each of `conversationThreads`, as `read_message` does: built on its first lookup after a load or a Retry, once, linear in that conversation’s items as the item index is, and kept up to date by each item event after that. A held view’s copy of a list (`store.pending`) is indexed on its first lookup the same way, as the item index is today.
- **The pending read of `reviewThreads` stays constant.** It never copies a review’s heads: for the head or list end it is asked for, it applies the held `review.thread` changes that name it over the committed one, so a reply’s read while a commit is held costs those changes, never the review’s open threads. It lives in `server/review-store.mjs`, reading the store’s held log, as does the 60 seconds’ delivery of a part-way send.

### Reopening a finished thread

A reply in a resolved or outdated thread reopens it, so the person and agents keep talking where they were (“Decided by the owner”). Anyone who may reply may: the person, any agent in the conversation through `review_block`, and the author through `update_block`’s comments. A status reopens a resolved one too, as stage 3 allows: the person’s Reopen (the `@status` act, `setThreadStatus` in `server/review-status.mjs`, added by #2233) and a reviewer’s `reopen` on a thread it started. An outdated thread reopens only by a reply, as stage 3 keeps its status otherwise. A comment sent back by an agent on an older guide is not a reply, and never reopens a thread (“What agents send and get”).
- **What it costs:** one slot read and one log entry read to find the thread as it finished, one comment appended for a reply, a head made again from the entry’s fields and put at the front of its lists, and one search of the draft (up to 200,000 characters, `LIMITS.longText`): a fixed number of steps, however long the log.
- **Its status is open,** whoever reopens it. From there it runs as any open thread: the author resolving one someone else started makes it addressed, which asks its starter to re-review (#2235), and its starter or the person settles it (decision 1). So an author that replies on a reviewer’s finished thread only to thank it reopens it, and resolving it again costs the reviewer a Re-review turn; the guide tells authors to reply on a finished thread only when there is something to discuss. As for an open thread today, an author’s reply alone wakes no one; an author that wants its starter to read the reply sends it with `status: "resolved"` in the same entry, which makes the thread addressed and sends its starter a Re-review entry (#2235).
- **Its place.** Revisions may have landed since it finished, and stage 3’s “within 20 lines of where it was” means nothing across them, so a reopen uses only the unique match: a selection reopens where its quote appears exactly once in the current text, and a line comment where its line’s text (kept as its quote when it finished) does. Otherwise it reopens as a comment on the line it was on when it finished (cut to the draft’s length), and its card shows its excerpt under “Its text changed since”, so it never sits on other text without a sign. An app review’s thread reopens on its `anchor` and `region` as they were. A comment on a review’s file reopens on the draft line that names that file; if its file changed, or the draft no longer names one of that name, it reopens without its frame, time or region, on the line that named it or the line it was on, showing its old `media` the same way.
- **The log keeps its entry.** The entry stays in the file, and the log page stops showing it, since its thread is open (“The comment log shows each thread once, as it is now”). If the thread finishes again, its new entry becomes its slot’s latest. The counts move: its finished count down by one, and open up by one.
- **Re-review** (decision 8) sees it as any open thread of its starter. Reopening isn’t a revision, so it makes no Re-review entry.
- **Who hears it:** as for a reply or a status in an open thread today: a reviewer’s reply reaches the author as its review event, and the person’s reply or Reopen as their answer.
- **A correction is not a reopen.** The person’s correction (#858) of their comment in a finished thread is appended, and the thread stays as it was, with a new log entry and its slot pointing at it, so fixing a typo doesn’t bring a settled thread back.

### Deleting a thread

The author may delete a thread it started, open or finished, while its review isn’t closed (“Decided by the owner”). No one may delete a thread someone else started, and the person and reviewers have no delete, as nothing asked for one. A thread the author started may hold others’ replies; deleting it takes them too, and the log says whose.
- **What the store does:** it appends a log entry, `left: deleted`, with the thread’s id, starter, the revision, and how many comments each handle wrote, and points the thread’s slot at it. An open thread’s head leaves its lists. That is a fixed number of steps, however long the thread.
- **What readers see:** the log shows one line in its place, “Deleted by @author at revision 7, with 3 comments from @critic and 1 from you”, so nobody’s words vanish without a sign (“Nothing fails silently”, [`intent.md`](../intent.md), “Dynamic UI”). Its comments cursor is refused, and no card or page names it again. The counts lose its comments and its status, each reviewer’s count loses that reviewer’s comments, and `deleted` goes up by one. A reply to it is refused: “@author deleted this thread. Start a new one.” The person’s unsent reply on it stays as their draft, with that note, so nothing they typed is lost.
- **A delete hides; it doesn’t erase.** Its comments stay in the review’s file, unread, until the thread the review is in, or its conversation, is erased. Copies stay elsewhere too: in the cards earlier `item.review` events carried, in the event log until its segments are pruned after a snapshot, and sent in the backlog to a tab that reconnects from before the delete; in the inbox entries that carried them to agents; in each backend’s own session files; and in a remote host’s conversation snapshot until its turn ends. No Postbox delete removes those. The delete’s answer to the author says its words are hidden, not erased, and the person’s view of the deleted line does too.
- **Who is told:** the author’s answer says what went, as `deleted: [{ id, comments }]`. A reviewer who commented in it isn’t woken, since there’s nothing for it to do (`developing.md`, “Design habits”: no unactionable alarms); its next read of the block shows the line.

### What reaches the browser

- **The summary is public,** on the item like the rest of the block, so item ranges and the stream carry it. `/api/state` carries no items (`server/page-state.mjs`), so it carries none of it.
- **The index is private,** beside `published` (#1478), `appNotes` (#1488), and #2227’s `mediaCopies`, `reviewMedia` and `reviewMediaReleases`: it grows with open threads, and the tab never needs it whole. Its event, `review.thread`, reaches a tab only as a stream cursor frame (its `seq`, no data). One module reads it, `server/review-store.mjs`, as only `server/app-notes.mjs` reads `appNotes`; a test holds that, as `tests/app-notes.test.mjs` does, leaving out the generic pending view (`server/store-held.mjs`) and the shared reducer, as that test does. Everything else, the route below included, asks that module for a page. The root `AGENTS.md`, “Security boundaries”, lists the private keys, and changes when this lands.
- **The tab reads past the first page with a route:**
  - `GET /api/threads/:id/items/:itemId/review?cursor=…` answers one page, and `?lines=12-80` the first page of the column’s lines. It answers `{ seq, epoch, generation, cards | entries | comments, cursor }`, with `cursor` null at the end; the tab applies the stream’s `item.review` after `seq`, as it does for item ranges.
  - It goes through a projection in `server/public-state.mjs` that answers nothing while `items` isn’t a public key, as `publicItems` does, and takes the page from `server/review-store.mjs`. It carries only cards, log entries and comments, the fields the summary and the comment log show. It passes the same request gate as the other item routes; once a hosted Postbox checks room membership on item routes ([`hosted.md`](hosted.md), “Who may reach a room”, proposed), it checks this one the same way.
  - [`security-boundaries.md`](security-boundaries.md), “What reaches the browser”, gains the key, and `tests/published-kept-out.test.mjs` a case for the route.
- **The person’s own changes** (comments, a correction, a status) go through the review’s answer route (`POST …/items/:itemId/act`): a correction as the `@correct` act (`server/review-correct.mjs`), a status as stage 3’s `@status` act (`server/review-status.mjs`, #2233).

### What agents send and get

| Tool | Accepts | Returns |
|---|---|---|
| `show_block` (review) | as today, with `threads` the author’s own new threads, each with its id, anchor and comments, at most 50 comments in all a call (new: today a block takes 1,000 threads of 50) | as today |
| `update_block` (review) | `threads` as today, read as **changes**: an entry names a thread by its id and may set a status the author may set (stage 3), add the agent’s own comments (which reopens a finished thread), or, new, `delete: true` on a thread the author started; an entry whose id isn’t taken starts a new thread. A thread it doesn’t name is unchanged (new: today the author’s own threads it leaves out go). At most 50 new comments a call | as today, with the counts, and what each delete removed |
| `review_block` | as stage 3 makes it: `comments` (0 to 50), `verdict`, and `resolve` and `reopen`, lists of ids of threads the reviewer started; a reply names any thread that isn’t deleted, and reopens a finished one | as stage 3 makes it, with the counts, and which threads its replies reopened |
| `read_message { id }` on a review | | its content in parts, as today with `from`; after the last part, its counts, each reviewer’s verdict, and the first page as cards, each with “N more replies” and its cursor; then a cursor for more open threads and one for the comment log |
| `read_message { id, cursor }` | a cursor a read gave, for the review `id` names | that page, and the cursor that goes on |

- **What an agent sends back is never added twice,** as today. An agent on an older guide still sends its threads whole, as `server/adapters/guide.mjs` asks today (“keep it in update_block’s threads? with status: "resolved"”). A thread sent back whole always starts with the thread’s first comment, which every card shows, so that is where an echo is recognized. An entry whose first comment’s text matches the thread’s first (under any name, as #1208 matches by text, `ownComments`, `server/review-person.mjs`) is a thread sent back: Postbox lines the entry’s comments up with the thread’s, from the first: the run ends at the entry’s last comment that matches the thread’s at the same place, and what follows it is new, as is any comment inside the run, among the thread’s newest 50, whose text differs from the thread’s there (an echo with edits, which `keepReviewThreads` in `server/review-comments.mjs` adds as new today). The answer counts the entries read as sent back that added nothing (“2 threads were sent back whole, so nothing was added to them”), so a reply that only repeats a thread’s first comment isn’t dropped without a word. The run’s end is found without reading the thread: its last comments must match the thread’s newest, by the head’s hashes of the newest 50 (or the log entry’s, for a finished thread), so a copy that is up to 50 comments behind the thread still lines up. A copy more than 50 behind is refused, saying to send only the new comments, or, if its first comment is new, to word it differently from the thread’s first, rather than guessed at. Any other entry, the guide’s ordinary reply among them, is all new. So `["Done."]` adds “Done.” however recently it was said; a thread of 500 comments sent back whole adds nothing; and the same thread sent back with “Done.” after it adds only that “Done.”. Only a new comment reopens a thread, and a status of resolved on a finished thread changes nothing. The 50-a-call bound counts only new comments.
- **A comment on a deleted thread is refused,** saying who deleted it and to start a new thread.
- The block’s line in an agent’s history and `read_conversation` (`server/item-lines.mjs`), the catch-up (`server/catch-up.mjs`) and `read_message` (`server/read-message.mjs`) give the counts and the first page’s threads, cut as an item is now, and name the cursor that reads on.
- The author’s review or answer entry carries the threads it is about, at most 50, as one send makes one entry for each 50 (“Writes”). A Re-review entry names the reviewer’s newest 20 open threads and a cursor of its starter page for more.

### Remote hosts

Only the agent’s process is on the host; the files and the index stay on the laptop ([`remote-hosts.md`](remote-hosts.md)). Remote hosts are a core use case, so an author there revises, resolves and deletes while the laptop is away:
- **`show_block` and `update_block` stay `queue`** (`TOOL_ROUTES`, `shared/remote-protocol-constants.mjs`), as #2227 also keeps them: they return once the daemon has taken them, and Postbox tells the agent of its own refusal at its next turn ([`remote-hosts.md`](remote-hosts.md), “Postbox and the daemon”, #827). Since the author names its own threads, nothing it needs comes back in their answer. `review_block` stays `ask`, as today.
- **The host checks an update with its own catalog** (`hostUpdateRefusal`, `shared/block-updates.mjs`), which must take `delete`, an entry with no `comments` and no `status` (both required today, `shared/catalog.mjs`), and drop the per-review caps. A daemon with the old catalog would refuse them, so `PROTOCOL_VERSION` goes up by one in the release that changes the catalog, once whatever else that release changes is counted, and a host updates its daemon before its next turn ([`remote-hosts.md`](remote-hosts.md), “Keeping a host up to date”).
- **Reading:** the host’s conversation snapshot carries items, and so each review’s summary: a fixed size, and smaller than today’s whole review. `read_message` with a cursor asks Postbox while the link is up, as every `read` tool does. While it’s down, the snapshot answers a review with its first page, and says the rest needs the link, as the asset tools’ error does ([`remote-hosts.md`](remote-hosts.md), “Postbox’s tools on the host: a stdio shim”).

### What stays bounded, and why

A cap on a total is gone everywhere. What’s bounded is each record, each request, each event and each page, so no one read, write or answer grows with the review:

| Bound | Size | Why |
|---|---|---|
| A comment | 4,000 characters (`COMMENT_MAX`, as now) | one comment is read whole |
| A quote | 2,000 characters (`QUOTE_MAX`, as now) | one read places it |
| An excerpt | 1,000 characters | decision 9 |
| New comments a call adds | 50 (`MAX_COMMENTS`), for `review_block` as now, and for `show_block` and `update_block` new | one call is one write; more are more calls |
| The person’s send | any number: the tab sends it in requests under the 4 MB a JSON body may be (`server/request-body.mjs`), each with the send’s id and its number, and the queue commits 50 at a time and delivers them with the last | the person is never told to split a review, and the author hears every comment |
| The first page | 20 cards | an item’s size stays fixed |
| A page | 20 cards, 50 comments, or 50 log entries from at most 500 read; for an agent, also `READING.part` | one read is one page |
| The column’s line range | 1,000 lines a request | one walk is bounded by its request |
| `item.review` | 20 cards, the counts and up to 20 changed ids | one event is bounded by the first page, plus the call’s own changes |
| A log entry’s commenters | 200 counted by name, the rest as a total | a log entry stays under the 64 KiB a ref may be |
| A ref’s length | under 64 KiB | a forged cursor can’t make a large read |
| A linear write’s batches | 500 threads or comments between yields | the event loop is never held for the whole of one |

The catalog’s caps go: 50 comments a thread, `REVIEW_THREADS_MAX`, `REVIEW_THREADS_OPEN` and `REVIEW_THREADS_BYTES`, with `threadsError`, `personNext` and the guide’s “Up to 200 can be open at once”. The new sizes live in `shared/limits.mjs` beside `READING`, as `REVIEW_PAGE`.

## Existing rooms

A review stored before this holds its threads in `block.threads`, within the old caps (1,000 threads and 2 MiB of text), and its `reviews` list. Nothing blocks a start, and no stored event is changed: new events supersede the old shape, as #305’s archive pass does ([`305-archive-turns.md`](../305-archive-turns.md), “Existing data”), which ST-1 allows since no value is rewritten in place.
- **Read as the new shape.** Each reader that serves an item turns an old-shape review into the summary on the way out: the item routes on the slice they answer (`rangeOf`, `server/items-routes.mjs`), never on the whole list `publicItems` hands them; the host’s snapshot; and the agents’ readers (`server/item-lines.mjs`, `server/catch-up.mjs`, `server/read-message.mjs`). The old caps bound each conversion, so it’s a fixed size, and the tab and agents read one shape.
- **Moved on its first write, and in the background.** The review’s queue moves it before its first change: it lifts it as `revisedReview` does today (comments that lived only in the answer, `answerThreads`, and old authors, `ownedAuthors`, #1208). Open and addressed threads become heads. Resolved threads become log entries with a slot, left at the current revision, since the old shape never recorded one, with an excerpt from the current draft, and a line comment’s line text from it too, as stage 3 keeps placing resolved threads at each revision. Outdated ones (stage 3’s status `outdated`, or a resolved thread with `outdated: { revision, excerpt }`) become log entries with their own revision and excerpt. It `fsync`s, then commits one move: a `review.thread` that adds the heads and the counters past the old ids, and an `item.patch` that drops `block.threads` and `reviews` and sets the summary. The change itself is the next commit. A crash before the move’s commit leaves the old shape and unnamed bytes, and the next write starts again. After a load, a pass moves a few old reviews a tick, as #305’s pass does, so the code for the old shape can be deleted once a release has moved them all.
- **An old event replays as it was.** The log’s `item.patch` events from before carry whole blocks with threads, and the reducer applies them as now.
- **A Postbox from before can’t open the folder** once the new events are in it: `DATA_FORMAT` refuses it, naming the version to run ([`store.md`](store.md), “Which data format it holds”).

## Failure modes

| What fails | What’s left | What happens next |
|---|---|---|
| A crash after the append, before the commit, or a commit refused | bytes no committed `size` vouches for | nothing reads them; the next write cuts the file back to `size` first |
| A crash after the commit, before its slots are synced | slots older than the log says, or torn | the load reads the log from `slotsFrom` to `size` and writes those slots again; a torn half fails its check and its other half, or the rewrite, answers |
| A crash during the append or a slot’s write | a torn line at the end, or a torn slot half | the same: a torn half fails its check |
| The log file shorter than the committed `size` (a restored or copied folder) | refs past its end | Postbox pads the file up to `size` with one filler line that names no thread, and appends after it, so no offset is ever used twice; each comment, card or entry past the cut reads as “This comment was lost from the disk”, in its place, and so does what lies behind it in its chain, since each chain starts at its newest; the person sees that on the review once |
| A slot missing or unreadable (the same causes) | a finished thread it can’t find | its id isn’t taken, so a reply to it starts a new thread with the same id; its old log entry, which no slot names, reads as lost |
| A crash, or a closed tab, in the middle of the person’s send | some of its batches committed, without the verdict, and not yet delivered | the tab sends the rest with the same send id, and the queue skips any batch it already has, so none is added twice; the verdict commits with the last, and its entries go then. With no next request in 60 seconds, the batches in are delivered as they stand. A load starts that wait again for any send left part-way. |
| A revision lands between two batches of the person’s send | the next batch refused as stale (`refuseStale`, `server/blocks.mjs`); the batches in stay, undelivered | the tab keeps the send id and drops from its draft the comments already in, so answering again sends only the rest; the verdict lands only on a revision the person saw (#123), and the 60 seconds still deliver what’s in |
| A full disk on the append | no commit | the store’s outage message and Retry ([`store.md`](store.md), “Commits, recovery and the writer”); the agent is told nothing was added |
| The item changed while its bytes were written | the commit’s check fails | the bytes stay unnamed, and the change is tried once more from the start |
| A forged or stale cursor | nothing read | 404, “That page has changed. Read the review again.” |
| A crash between a thread’s erasure and its folder’s removal | a folder with no thread | the pass at load removes it |

## Tests that hold it

Each fails on `main` first where it can: the scaling ones do, because a comment’s cost grows there.
- **A page reads in constant time** (`tests/review-threads-pages.test.mjs`): a review at 100 and at 100,000 threads, and a thread at 100 and 100,000 comments. Each page kind reads the same number of refs, slots and bytes at both sizes, counted through the files’ read seam, exactly; and its median time over 50 reads, after a warm-up, is within 1.5 times the 100’s. The count is the gate; the time is decision 2’s claim.
- **A write is a fixed size:** a reply’s commit is the same length at 100 and 100,000 threads, give or take its ids’ digits, and reads no other thread’s records; finding a block, by `review_block`, `update_block`, `read_message` and `bringForward`, reads no other item; reopening the first of 100,000 finished threads reads one slot and one entry.
- **No finished thread is in the state:** after 100,000 threads resolved, the index holds only the open heads, and a snapshot doesn’t grow with them. A closed review’s index holds no heads, and its log still reads.
- **The lists hold:** a random run of adds, replies, reopens by reply and by status, corrections, status changes, settles, deletes, revisions and closes, checked after every step against a plain list: each list, the counts, the generation, the first page, and the log showing each thread once as it is now.
- **Reopening:** a reply on a resolved selection brings it back where its quote still is, at the front of its lists; a resolved line comment comes back on its line’s text, with no sign, when that line is untouched; an outdated one comes back on its old line with its excerpt shown; an app review’s thread on its anchor; a file comment whose file changed, or is no longer named, on its line with its old `media`; the person’s Reopen and a reviewer’s `reopen` do the same with no comment; a correction on a finished thread leaves it finished; a sent-back comment from the old guide reopens nothing; a thread reopened and finished 1,000 times shows once in the log, and the log’s count stays the summary’s.
- **Deleting:** only the author, on a thread it started, and not on a closed review; the log shows its one line with each commenter’s count; no page serves its comments, its comments cursor included; each reviewer’s count drops by its comments; a reply to it is refused with who deleted it.
- **Ids:** an author’s own id is taken once and names its thread open, finished or deleted, across a restart and a moved review; an entry reusing a finished thread’s id with another anchor is refused, and the old thread stays as it was; the reviewer’s and the person’s ids Postbox makes are never taken twice.
- **Sent back, never twice:** on a thread of `["Line 4 is wrong.", "Done.", "Also line 9."]`, an entry `["Done."]` adds “Done.”, `["Fixed line 9, see r5.", "Done."]` adds both, and the whole thread sent back with “Done.” after it adds only that “Done.”; `["Line 4 is wrong.", "Done!", "Also line 9.", "Fixed."]` adds “Done!” and “Fixed.” only; a review’s threads sent back whole, open and resolved, one with 500 comments, add nothing and reopen nothing; a copy more than 50 comments behind is refused.
- **Crash points:** a crash between a commit and its slots’ sync, then a load, leaves every slot it named on the disk, rebuilt from `slotsFrom`; an append with no commit, a torn last line, a torn slot half, and a commit whose check fails each leave every read as it was, and the next write works; a delete whose commit was dropped, followed by later appends past its offset, leaves the thread not deleted; a log file cut short reads as lost where it was cut, takes appends after its padding, and never gives a comment a `before` that names itself; a send cut off after two of its batches, then sent again, adds each comment once.
- **Cursors fail closed:** one naming another review, another kind, an offset inside a line, a `len` of 64 KiB or more, or a place past `size`, gets a 404 and no bytes; `read_message` with a cursor for a review other than its `id`’s gets the same; a list cursor across a revision goes on and says it changed.
- **What reaches the browser:** `review.thread` reaches a tab only as a stream cursor frame; nothing of the index is in a frame, an item range or a host’s snapshot (`tests/published-kept-out.test.mjs`, with the route’s case); only `server/review-store.mjs` reads the key.
- **Agents:** `update_block` changes only what it names and deletes only its own; `review_block` resolves and reopens its own threads and reopens a finished one by replying; an approval settles its addressed threads in batches; `read_message` pages to the end, stopping at `READING.part`; on a host, `update_block` is queued while the link is down, and a refusal reaches the agent at its next turn; a cursor read asks Postbox, and with the link down answers the first page with its note.
- **Linear writes:** a revision at 10,000 open threads, a close, a settle, an arrival on a line with 10,000 threads and a send of 1,000 comments of 4,000 characters each never hold the event loop over 50 ms at once, and a close of 10,000 open threads syncs the log file once, holds no other room’s commit or the snapshot for its slots, and a commit in another room during its slots’ syncs waits at most one slot sync, and after a crash before its slots are synced rebuilds them from `slotsFrom`; other changes to the review wait for them, then apply; the author hears all 1,000 comments of the send.
- **Existing rooms:** an old-shape review at 1,000 threads and 2 MiB reads as the summary in an item range’s slice, a host snapshot and an agent’s history; it moves on its first write or in the background with nothing lost (comments from its answer, old authors, addressed and outdated threads included); a crash mid-move leaves the old shape.
- **The browser** (on the fixture #2205 builds on `tests/browser/review.mjs`): a 60-comment thread draws three comments until “Show 57 more replies”, which loads them in pages; a review with 100,000 threads opens with one request at most; the column asks only for the lines in view, and reloads them after a revision; a reply in the log’s thread moves it to the column.

Stage 4 also changes every reader of a review’s threads: the tab’s review drawing (`app/js/review-threads.mjs` and its neighbors, where `reviewersOf` reads each reviewer’s comment count from the summary), `server/block-update.mjs`, `server/review-authors.mjs`, `server/item-lines.mjs`, the mock agent (`server/adapters/mock.mjs`), `tools/demo-showcase.mjs` and `tools/readme-gif.mjs`.

## Alternatives

| Option | Why not |
|---|---|
| **Keep threads in the state, as a key of their own,** with one event a comment | Each comment’s event becomes a fixed size, but every comment ever made stays in memory and in every snapshot, which grows with history: the reason the review doc gives for not keeping 30 revisions of content ([`review-experience.md`](../review-experience.md), “Threads: states, collapse and the comment log”) |
| **SQLite (`node:sqlite`)** | A relational schema is what the person ruled out on 28 October 2026 (ST-1), and its synchronous writes block the event loop (`designs/508/design.md`, its storage alternatives) |
| **Immutable blobs, a page each** (#305’s archive files) | Fits finished threads, but a page that changes (an open thread’s newest comments, a status) becomes a new blob each time, leaving the old ones to collect, and finding the current one needs an index the size of this one |
| **Pages by number** (page 7 of the log) | A thread that finishes moves every page after it, so a number reads a different page each time; a cursor follows the list instead |
| **Find a finished thread through the state** (a map of every id to its log entry) | It grows with every thread ever finished, in memory and in each snapshot; a slot file per finished thread gives the same in one read from disk. The slots cost a file each, 100,000 small files for 100,000 finished threads, removed with their thread’s folder |
| **Ids Postbox issues for the author’s threads too** (this doc’s first proposal) | An author on a remote host would need each call’s answer before it could name a thread, so `show_block` and `update_block` would have to wait for Postbox, and fail while the laptop is away |
| **Place threads lazily** (on read, not at a revision) | The revision becomes a fixed size, but the outdated count and re-review (decision 8) need each thread placed at the revision, so they’d be late or wrong |
| **Refuse a reply on a finished thread** (this doc’s first proposal) | The owner chose reopening, so the talk stays where it was |

## Decided by the owner

The owner answered this design’s three questions on 11 December 2026, on #2229:
1. **An author may delete a thread it started:** `update_block` takes `{ id, delete: true }`, for that author’s own threads only. What the store, the log, the counts and other readers see after it is in “Deleting a thread”.
2. **A revision is linear in open threads,** placed in batches that yield, and revisited if a measured revision holds the event loop past 50 ms (“Writes”).
3. **A reply on a finished thread reopens it** where it was, rather than being refused. How it is found, placed and settled, and how re-review sees it, is in “Reopening a finished thread”.

## Revisit when

- A measured linear write holds the event loop, or its commit stalls the store, past 50 ms: split it into a commit a batch, with the generation raised once at the end.
- The store moves onto another engine ([`store.md`](store.md), “Revisit when”): the files become that engine’s records, and refs and slots its keys.
- A log page often reads its 500 entries to show few, because threads reopen and finish many times, which the 1,000-finish test measures: compact the log, or index it by thread.
