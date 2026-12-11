# Review threads: a paged store with no cap

Part of [the architecture](../architecture.md). Where a review block’s threads and comments live once they leave the block, how a page of them is read, and what stays bounded. It is the architecture decision [`review-experience.md`](../review-experience.md) asks for before #2217’s code lands (its decision 2, “How many comments a review holds”). Its sibling, `designs/architecture/review-media.md` (proposed in #2227), decides a review’s files and the `media` part of a thread’s place.

**Status:** proposed, 11 December 2026 (#2228). The owner answered its three questions the same day (“Decided by the owner”). Nothing here is built. Stage 4 of the overhaul builds it (#2217), on stage 3’s thread model (#2213, #2214, #2215, #2216).

## Why

The person decided on 10 December 2026 that a review’s threads and comments have no cap, and are read in pages, each at constant time, however many there are (#2217). Today a review can’t grow, and each comment costs more than the one before:
- **Caps.** A thread holds at most 50 comments (`shared/catalog.mjs`), a review 1,000 threads (`REVIEW_THREADS_MAX`), 200 of them open (`REVIEW_THREADS_OPEN`) and 2 MiB of comment text (`REVIEW_THREADS_BYTES`, all in `shared/limits.mjs`). In the 30-revision run, 3 of the last 12 replies were refused at the 50-comment cap with nothing shown to the person ([`review-experience.md`](../review-experience.md), “Commenting”).
- **Every comment rewrites the whole block.** `review_block` builds the block with every thread and patches the item with it (`apps.threads.patchItem(where, it.id, { block, reviews })`, `server/review-comments.mjs`), and the person’s answer and a correction do the same (`server/review-person.mjs`, `server/review-correct.mjs`). One `item.patch` carries the content and the previous text (up to 200,000 characters each, `LIMITS.longText`) and every thread, and `threadsError` walks every comment to check it. So a comment’s cost in the log, on the stream and in its checks grows with everything said before it.
- **The item’s `reviews` list gains an entry a call,** each naming its threads, and never shrinks.
- **The whole review rides wherever the item goes:** a conversation’s item ranges (`server/items-routes.mjs`), each snapshot, a remote host’s conversation snapshot (up to 16 MiB, [`remote-hosts.md`](remote-hosts.md), “Postbox and the daemon”), and every agent’s read of the block (`server/item-lines.mjs` lists every thread).
- **`review_block` finds its block by listing every item of the conversation** (`find`, `server/review-comments.mjs`), so each comment’s cost grows with the room’s history too.

The review overhaul holds page cost to the scaling bound for live paths: constant in room history ([`review-experience.md`](../review-experience.md), “Tests that hold it”). A review’s finished threads and old comments are history.

## Words used here

- **Open thread:** one that is open or addressed: it can still change status, and it moves when a revision lands. **Finished:** resolved, outdated, or closed with its review. A resolved or outdated thread **reopens by reply** when someone replies in it (not to be confused with decision 1’s reopen, addressed back to open); a closed review takes no comments, as today. **Deleted:** removed by its starter; it never comes back.
- **Ref:** `{ at, len }`, the byte offset and length of one line in the review’s file. Reading one is one positioned read.
- **Head:** the small record of an open thread that stays in memory (“The records”).
- **Card:** a thread as it’s drawn collapsed: its place, its quote, its first comment and its newest two, its count.
- **Cursor:** a short string an answer gives, which the next read hands back to go on from there.
- **Generation:** a number on the review that each revision raises, so a cursor or a page loaded before it is known to be stale.

## Decision

**A review’s comments, quotes and finished threads go to an append-only file of the review’s own, beside the event log, with a directory that finds a finished thread by its number. The state keeps a bounded summary on the item and a private index of the open threads only. A page of anything is read from a cursor, in a fixed number of steps.**

```mermaid
flowchart LR
  subgraph State["In memory, in the snapshot"]
    SUM["item.review (public): counts, verdicts, generation, first page of cards"]
    IDX["reviewThreads (private): a head per open thread, the lists, the log’s newest entry"]
  end
  subgraph Files["The review’s files"]
    C["comments, each pointing at the one before in its thread"]
    Q["quotes and excerpts"]
    LOG["log entries, each pointing at the one before"]
    DIR["directory: a slot per thread number, its latest log entry"]
  end
  IDX -->|refs| C
  IDX -->|refs| Q
  IDX -->|"ref to the newest"| LOG
  DIR -->|ref| LOG
  SUM -->|"built from"| IDX
  SUM -->|"cards read from"| Files
  P[The browser tab] -->|"GET …/review?cursor"| R[A page read]
  A[Agents] -->|"read_message { id, cursor }"| R
  R --> IDX
  R --> Files
```

It rests on three facts about a review:
- **Comments are append-only.** A reply, an agent’s comment and the person’s correction (#858, written after the comment it corrects) all add; nothing edits one. So a comment is written once and read by its ref for as long as its thread isn’t deleted.
- **A finished thread changes only when it reopens.** Resolved and outdated threads leave the column for the comment log ([`review-experience.md`](../review-experience.md), “Threads: states, collapse and the comment log”), and a reply brings one back (“Reopening a finished thread”), which [`review-experience.md`](../review-experience.md)’s state diagram shows. So a thread that finishes is written once, whole, as a log entry, and reopening it makes a head again without touching that entry.
- **What changes is the open set.** Only open threads change status and move when a revision lands. They are the work in progress, not the history.

### Where it lives: two files per review

- **The log file** is `reviews/<conversation id>/<item id>.jsonl` in the data folder, one JSON value a line, `0600` in folders made `0700`, as archive files are ([`305-archive-turns.md`](../305-archive-turns.md), I7, “Private”). Its path is built from the conversation and item the state holds, each matched against the id pattern, never from a request (as I6, “Validated reads”). It is only ever appended to.
- **The directory** is `reviews/<conversation id>/<item id>.dir` beside it: a slot of 32 bytes for each thread number, at offset 32 × n, holding two halves of 16 bytes, each a ref to one of the thread’s log entries: its offset (48 bits), its length (16 bits) and the entry’s nonce (64 random bits, which the entry’s line carries too), little-endian. All zeros is an empty half. A half is valid when its length isn’t 0, `at + len` is at most the committed `size`, and the line there checks as “Every line names itself” says and carries the same nonce. A read takes the valid half with the larger offset, falling back to the other when one fails; one slot read is one positioned read of 32 bytes, and at most two line reads. A write goes to the half that isn’t the newest valid one, so a torn or uncommitted write never loses the slot’s last good ref. It is written only when a thread finishes, is deleted, or takes a reply while finished.
- **Every line names itself:** its kind (`comment`, `quote`, `excerpt` or `log`), its review’s item id, its thread’s id and its own offset. A read checks all four against what it was asked for, refuses a `len` of 64 KiB or more (the largest record, a log entry, holds fixed fields and one count a commenter, under it up to about 1,000 agents in one thread), and refuses a ref past the log file’s committed length, `size`, kept in the index. A ref that points anywhere else gets a 404 and no bytes.
- **Written before it’s named** (as #305’s I1, “Order”): the queue appends the lines, writes any slot, and `fsync`s both files, and the folders when it made a file or a folder, then commits the events that name them. A crash between the two leaves bytes and a slot half no committed `size` vouches for. The queue keeps the log file’s end itself (each line holds its own offset, so the write can’t leave the offset to the system), and appends at exactly the committed `size`. On its first write after a load, a Retry, or a write or commit that failed or was refused, it reads the file’s length: when that’s above `size`, it cuts the file back to `size`, so bytes that were never committed can’t become committed when later appends grow `size` past them (and a slot half that named them fails its nonce, since whatever line is there later carries another); when it’s below (a copied or restored folder, a lost folder entry), it never appends below `size`, and refuses the review’s writes with the store’s outage message until the file is whole.
- **One queue per review** in the runtime: every change to a review goes through it, so its appends and its commits are in one order. The queue reads what it decides on through `store.pending` (#601), and commits in the function form, as #305’s I8, “Checked where it is sequenced”, does: if the item is gone, the thread’s newest comment isn’t the one the new line points at, or `size` isn’t where the append began, the commit is `[]`, its bytes are left unnamed, and the change is tried once more from the start, after the file is cut back to `size`. A change to a finished thread always appends, so the `size` check covers it with no other read. Within one `update_block`, a revision’s placement comes first and its thread changes apply to the new text, as today; a call with any change that can’t be made (a comment on a deleted thread, a delete of someone else’s thread) is refused whole, saying which, as `review_block` refuses today (“Nothing was added”). These go through it: `show_block`’s and `update_block`’s threads and revisions, `review_block`, the person’s answer, correction and status changes, a delete, a close, the move of an old review, and a review file’s arrival (`item.file`, `review-media.md` (#2227), “The copy runs in the background”), so a file that becomes ready is ordered with the revisions and comments around it. An agent hears of a change (`apps.delivery.send`, and a turn’s `named`) only after its commit.
- **Deleted with its conversation.** The delete commits first, then the conversation’s `reviews/<conversation id>/` folder is removed, and a pass at load removes any folder whose conversation is gone, the order the asset orphans pass keeps (`server/asset-orphans.mjs`). A fresh start must add `reviews` to what it removes (`server/store-recover.mjs` doesn’t yet).

Each write costs a second `fsync` beside the commit’s: 4.2 to 4.6 ms on the developer’s Mac ([`store.md`](store.md), “Commits, recovery and the writer”). This keeps the store’s data model, key/value and documents with no schema (`designs/508/requirements.md`, ST-1), and adds no dependency.

### The records

```mermaid
erDiagram
  ITEM ||--|| SUMMARY : "item.review, public"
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
| **Quote** | log file | a selection’s quoted text, written once when its thread starts | up to 2,000 characters (`QUOTE_MAX`) |
| **Excerpt** | log file | an outdated thread’s lines and two each side, written when it outdates | up to 1,000 characters (decision 9) |
| **Head** | index | an open thread’s id, starter (`by`), status, the revision it was made on, its place, its quote’s and excerpt’s refs, its comment count, how many comments each handle wrote in it, the refs of its first, newest and the person’s newest comments, short hashes of its newest 50 comments’ texts (“What agents send and get”), and the ids before and after it in each of its lists. Its place is `line`, `col`, `endLine` and `endCol`; or an app’s `anchor` and `region`; and, on a review’s file, `media` (a name of up to 64 characters, a SHA-256, and a time, frame, line or region, `review-media.md` (#2227), “Comments on a frame, a point or a box, and a line”) | fixed but for one count a commenter (linear in agents): ids, numbers, refs, hashes and `media`’s name, no comment text |
| **Log entry** | log file | a finished or deleted thread: its head’s fields as they were, `left` (resolved, outdated, closed or deleted) and the revision it left at, and `before`: the ref of the log entry before it. Its quote and excerpt stay refs. A deleted thread’s entry keeps only its id, starter, the revision, and how many comments each handle wrote. Each entry carries the nonce its slot half names | about 1,000 characters of fixed fields, and one count a commenter |
| **Slot** | directory | two halves, each a ref and a nonce, the newest valid one naming the thread’s latest log entry | 32 bytes |
| **Index** | state, private: `reviewThreads[conversation id][item id]` | the heads; the newest-first list’s ends; for each line and each starter with open threads, its list’s ends; the log’s newest entry and count; the next thread number; the file’s committed `size`; and the ids of a review moved from the old shape. A closed review keeps only its remainder: `size`, the log’s newest and count, the next number and the old ids, so its log can still be read and checked | linear in open threads, and in the lines and starters that have them; a fixed remainder once closed |
| **Card** | the summary, a page, an event | a head’s place and status, its quote, its excerpt if it has one, its first comment and its newest two, its count, and a cursor for the comments between | up to about 15,100 characters: a quote, an excerpt and three comments |
| **Summary** | the item, public: `item.review` | counts (open, addressed, resolved, outdated, deleted, comments), the generation, each reviewer’s newest verdict with its revision and its comment count (one entry a reviewer, in place of the `reviews` list), and the **first page**: the cards of the 20 newest open threads | up to about 302,000 characters of cards, and one entry a reviewer |

The block itself (`it.block`) keeps only what its agent sent: content, previous, files, format and the rest. It holds no threads.

### Thread ids

Postbox issues every thread’s id from the index’s next number, as `<starter>-<n>` (`critic-12`, `you-13`), so no two threads of a review share one, and an id never names two threads over time. An id whose number is below the next number but that isn’t a head is a finished or deleted thread’s, and its slot, at 32 × n in the directory, gives its latest log entry in one read. A review moved from the old shape keeps its old ids (at most 1,000) in a map of its own in the index, from each id to its slot number, and goes on from the next number above them.

### What a page is, and how it’s addressed

A page is a fixed number of records read along one list from a cursor. Reading it follows that many links and reads that many refs, so its cost is its own size, never the review’s.

| Page | List | Size | Cursor holds |
|---|---|---|---|
| **Open threads, newest first** | every head, by when it became open (started, or reopened by reply) | 20 cards | the generation, the next head’s id |
| **Open threads on lines** (the column) | each line’s heads, by when they became open; a line range is walked line by line | 20 cards, from at most 1,000 lines | the generation, the line, the next head’s id on it |
| **A starter’s open threads** (a reviewer’s, at re-review) | each starter’s heads, by when they became open, newest first | 20 cards | the generation, the starter, the next head’s id |
| **The comment log** | log entries, newest first, through `before` | 50 entries shown, from at most 500 read | the next entry’s ref |
| **A thread’s comments** (“Show N more replies”) | the thread’s comments, newest first, through `before` | 50 comments | the thread’s id, the next comment’s ref |

- **The comment log shows each thread once, as it is now.** A log entry is a record of one time a thread finished. Reading one, the page reads its thread’s slot: it shows the entry only when the slot names it and the thread isn’t open again. So a thread reopened is shown in the column, not the log; one that finished twice shows its latest finish; a deleted one shows one line (“Deleting a thread”). Each entry costs one slot read, so a log page reads at most 500 entries and 500 slots. An answer with fewer than 50 entries, or none, and a cursor is a valid one: the tab asks again, up to 5 requests, until it has 50 to draw, then shows “Load more”. The bar’s count of the log is the summary’s resolved, outdated and deleted counts, never the number of entries, which counts each finish.
- **Cursors are not secret and never trusted.** A cursor is base64url JSON of the review’s item id, its kind and what the table says. It holds ids and offsets anyone reading the review could learn, so it isn’t signed: the route checks that its item id is the route’s, and every ref in it is checked as “Where it lives” says.
- **A list cursor from before a revision** (its generation is older) or one whose head is no longer open gets “That page has changed”, and the reader starts the list again from its first page. The browser tab keeps what it already drew and drops repeats by id, so a list that changes while it’s read can’t loop. A thread’s comments cursor is checked by its thread instead: served while the thread is open, or finished and its slot’s latest entry isn’t a delete, so a finished thread’s “Show N more replies” works from the log, and a deleted one’s words are never served.
- **The first page** is the summary’s, already on the item. In the one 30-revision run measured, 2 of 135 threads were open at revision 30 ([`review-experience.md`](../review-experience.md), “Commenting”), so a review like it draws with no request at all.
- **A thread sits under the line its text starts on,** where the column draws its card, so a range read finds it once the view reaches that line. A comment on a review’s file sits under the draft line that names the file, as `media` says. An app review’s threads have no line: they sit under one list of their own, which the column reads as a line.
- **The line walk is bounded by the request:** at most 1,000 lines, each one lookup; a range with no open threads costs its lines, never the review’s threads.
- **A log page groups by revision as it reads:** entries are written in the order threads finish, and revisions only go up.
- **An agent’s page also stops at `READING.part`** (40,000 characters), the most one `read_message` returns, and its cursor goes on from there.

### Writes, each a fixed number of steps

| Change | Who (the thread model, #2216) | Files | Index | Events, in one commit |
|---|---|---|---|---|
| A new thread | anyone | its first comment, and its quote if it has one | a head at the front of the newest-first list, its line’s and its starter’s | `review.thread` and `item.review` |
| A reply or a correction, on an open thread | anyone | one comment, pointing at the thread’s newest | the head’s newest ref, count, hashes and handles | the same |
| A reply on a finished thread: it reopens by reply | anyone | one comment, pointing at the thread’s newest | a head again, at the front of its lists (“Reopening a finished thread”) | the same |
| Open → addressed | the author, on a thread someone else started | none | the head’s status | the same |
| Addressed → open | the thread’s starter, or the person | none | the head’s status | the same |
| Finished: resolved | the author on its own thread; the starter or the person on an addressed one | one log entry, pointing at the log’s newest; the thread’s slot | the head leaves its lists; the log’s newest and count | the same |
| Deleted | the author, on a thread it started | one log entry, `left: deleted`; the thread’s slot (“Deleting a thread”) | the head, if open, leaves its lists | the same; `item.review` drops it from the first page and refills it |
| A revision | the author | a log entry and a slot for each thread it outdates, and its excerpt | each open thread’s new place; each line’s list rebuilt; the generation up | with the content’s `item.patch` |
| A file of the review arrives | the copy | a log entry and a slot for each thread on it that it outdates: at `ready` when its SHA-256 differs from the one the thread was made on, and at `failed` | those heads leave their lists; a Re-review entry for each reviewer it outdated, unless one from that revision still waits (`review-media.md` (#2227), “Comments on a frame, a point or a box, and a line”) | with `item.file` |
| A close (withdraw or dismiss) | the author or the person | a log entry and a slot for each open thread, `left: closed` | the heads and lists dropped; the remainder kept | with the close |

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

- **`review.thread`** is a new private event: the heads it adds, changes or removes, the lists’ ends, the log’s newest and count, the next number, and the file’s new `size`. Its reducer keeps each list, each change a fixed number of link updates, and drops `reviewThreads[conversation id]` whole when the conversation goes.
- **`item.review`** is a new public event: the counts, the generation, the ids of the threads that changed, and the first page’s change (cards to put, ids to drop, and the cards that refill it). It carries at most 20 cards, the first page’s size, however many threads its commit changed. A tab that loaded a later page, or the log, refreshes what it holds whose id is listed (moving a reopened thread from the log to the column, or drawing a deleted one’s line), and reloads what it loaded when the generation moved. Its `threadId` is the conversation’s thread, as `publicFrame` reads it (#1155), so it reaches only tabs with that conversation open; a review thread is named by `id` in a card and by `ids` in the list, never `threadId`.
- **A new data format.** Both are event types an older Postbox can’t replay, so `DATA_FORMAT` goes from 2 to 3 with them ([`store.md`](store.md), “Which data format it holds”, and `tests/store-format-events.json`).
- **Four writes are linear, each in a bounded part of the review, never in its history.** A revision and a close are linear in open threads, a file’s arrival in the threads under the draft line that names it, and the move of an old review in that review, which the old caps bound. Each runs in batches of 500 that yield the event loop between them, and commits once. The owner accepted this for revisions (“Decided by the owner”).
- **A revision.** Each open thread has to be placed in the new text, and re-review needs, at that moment, which reviewers’ threads it touched (decision 8). So the queue builds one map of the new text’s lines once, places each open thread by its quote or its line’s text as stage 3’s rule says (#2213), and leaves a comment on a file open on the hash it was made on until that file’s `item.file` decides (`review-media.md` (#2227)). It commits once, with the content, each head whose place or status changed: its id, place and status. Finished threads aren’t read at all. Other changes to the review wait in its queue meanwhile. Revisit when a measured revision, close or arrival holds the event loop more than 50 ms at once, the stall the store’s own snapshot is held to (`designs/508/storage-design.md`, “Snapshots and pruning”, S2), or its commit does.
- **Finding the block is a fixed step too:** by item id through the item index (`positionOf`, `shared/item-index.mjs`), and by block id through a map of each review’s block id to its item in the index, where today’s `find` lists every item.

### Reopening a finished thread

A reply in a resolved or outdated thread reopens it by reply, so the person and agents keep talking where they were (“Decided by the owner”). Anyone who may reply may reopen: the person, any agent in the conversation through `review_block`, and the author through `update_block`’s comments. A comment sent back by an agent on an older guide is not a reply, and never reopens a thread (“What agents send and get”).
- **What it costs:** one slot read and one log entry read to find the thread as it finished, one comment appended, a head made again from the entry’s fields and put at the front of its lists, and one search of the draft for its quote (up to 200,000 characters, `LIMITS.longText`): a fixed number of steps, however long the log.
- **Its status.** A reply from the author on a thread someone else started reopens it as addressed: the author has answered, and its starter settles it as decision 1 says, so a thank-you wakes no one and needs no second resolve. Any other reply reopens it as open. From there it runs as any open thread: settled by decision 1, and re-reviewed by decision 8.
- **Its place.** Revisions may have landed since it finished, and “within 20 lines of where it was” means nothing across them, so a reopen uses only the first rule: if its quote appears exactly once in the current text, it reopens there. Otherwise it reopens as a comment on the line it was on when it finished (cut to the draft’s length), and its card shows its excerpt under “Its text changed since”, so it never sits on other text without a sign. From there it follows that line as any line comment does, and goes to the log again only when someone resolves it, or when a revision outdates it. A comment on a file whose file changed reopens on the draft line that names the file, without its frame, time or region, and shows its old `media` the same way.
- **The log keeps its entry.** The entry stays in the file, and the log page stops showing it, since its thread is open (“The comment log shows each thread once, as it is now”). If the thread finishes again, its new entry becomes its slot’s latest. The counts move: its resolved or outdated count down by one, and open or addressed up by one.
- **Re-review** (decision 8) sees it as any open thread of its starter: a later revision that touches it makes its starter a Re-review entry. Reopening isn’t a revision, so it makes none.
- **Who hears it:** the same as for a reply in an open thread today: a reviewer’s reply reaches the author as its review event, and the person’s reply as their answer.

### Deleting a thread

The author may delete a thread it started, open or finished, while its review isn’t closed (“Decided by the owner”). No one may delete a thread someone else started, and the person and reviewers have no delete, as nothing asked for one. A thread the author started may hold others’ replies; deleting it takes them too, and the log says whose.
- **What the store does:** it appends a log entry, `left: deleted`, with the thread’s id, starter, the revision, and how many comments each handle wrote, and points the thread’s slot at it. An open thread’s head leaves its lists. That is a fixed number of steps, however long the thread.
- **What readers see:** the log shows one line in its place, “Deleted by @author at revision 7, with 3 comments from @critic and 1 from you”, so nobody’s words vanish without a sign (“Nothing fails silently”, [`intent.md`](../intent.md), “Dynamic UI”). No read serves its comments again: its slot names the delete, so its comments cursor is refused, and no card names it. The counts lose its comments and its status, each reviewer’s count loses that reviewer’s comments, and `deleted` goes up by one. A reply to it is refused: “@author deleted this thread. Start a new one.” The person’s unsent reply on it stays as their draft, with that note, so nothing they typed is lost.
- **What stays on disk:** its comments stay in the review’s file, unread, and go with the conversation, as the event log keeps what any `item.review` carried. Overwriting them in place would break the append-only file’s guarantees for no reader, since nothing reads them.
- **Who is told:** the author’s answer says what went, as `deleted: [{ id, comments }]`. A reviewer who commented in it isn’t woken, since there’s nothing for it to do (`developing.md`, “Design habits”: no unactionable alarms); its next read of the block shows the line.

### What reaches the browser

- **The summary is public,** on the item like the rest of the block, so item ranges and the stream carry it. `/api/state` carries no items (`server/page-state.mjs`), so it carries none of it.
- **The index is private,** the third private state key after `published` (#1478) and `appNotes` (#1488): it grows with open threads, and the tab never needs it whole. Its event, `review.thread`, reaches a tab only as a stream cursor frame (its `seq`, no data). As with those keys, only the review store’s modules (`server/review-*.mjs`) read it, and a test holds that. The root `AGENTS.md`, “Security boundaries”, lists the private keys, and changes when this lands.
- **The tab reads past the first page with a route:**
  - `GET /api/threads/:id/items/:itemId/review?cursor=…` answers one page, and `?lines=12-80` the first page of the column’s lines. It answers `{ seq, epoch, generation, cards | entries | comments, cursor }`, with `cursor` null at the end; the tab applies the stream’s `item.review` after `seq`, as it does for item ranges.
  - It reads through a projection in `server/public-state.mjs` that answers nothing while `items` isn’t a public key, as `publicItems` does. It carries only cards, log entries and comments, the fields the summary and the comment log show. It passes the same request gate as the other item routes, so a hosted Postbox lets in only who may reach the room ([`hosted.md`](hosted.md), “Who may reach a room”).
  - [`security-boundaries.md`](security-boundaries.md), “What reaches the browser”, gains the key, and `tests/published-kept-out.test.mjs` a case for the route.
- **The person’s own changes** (comments, a correction, a status) go through the review’s answer route (`POST …/items/:itemId/act`), the status change as an act of its own beside `@correct` (`server/review-correct.mjs`).

### What agents send and get

| Tool | Accepts | Returns |
|---|---|---|
| `show_block` (review) | as today, and `threads`: the author’s own new threads, each with its anchor and comments, at most 50 comments in all a call (new: today a block takes 1,000 threads of 50) | as today, with each thread’s issued id |
| `update_block` (review) | `threads` becomes a list of **changes**, at most 50 new comments a call (new): `{ id, status }` sets a status the author may set, `{ id, comments }` adds the agent’s own comments (reopening a finished thread), `{ id, delete: true }` deletes a thread the author started (open or finished, while the review isn’t closed), and an entry whose id Postbox didn’t issue (or with none) starts a new thread, whose issued id the answer gives. A thread it doesn’t name is unchanged. | as today, with the counts, each new thread’s issued id, and what each delete removed |
| `review_block` | as today, 1 to 50 comments; a reply naming any thread that isn’t deleted, which reopens a finished one; and `threads: [{ id, status }]` for the reviewer’s own addressed threads, to resolve or reopen them at re-review (decision 1) | as today, with the counts, and which threads its replies reopened |
| `read_message { id }` on a review | | its content in parts, as today with `from`; after the last part, its counts, each reviewer’s verdict, and the first page as cards, each with “N more replies” and its cursor; then a cursor for more open threads and one for the comment log |
| `read_message { id, cursor }` | a cursor a read gave | that page, and the cursor that goes on |

- **What an agent sends back is never added twice,** as today. An agent on an older guide still sends its threads whole, as `server/adapters/guide.mjs` asks today (“keep it in update_block’s threads? with status: "resolved"”). A comment whose text matches one of the thread’s newest 50 (the head’s hashes, or the log entry’s for a finished thread, then the comment itself, read to confirm), under any name, is taken as sent back and skipped, as #1208 matches by text (`ownComments`, `server/review-person.mjs`). Only a comment past the thread’s newest that isn’t sent back is new, so a repeated “Done.” after other comments is still added, and only a new comment reopens a thread. A status of resolved on a finished thread changes nothing. The 50-a-call bound counts only new comments, so a whole thread sent back isn’t refused for its length.
- **A comment on a deleted thread is refused,** saying who deleted it and to start a new thread.
- The block’s line in an agent’s history and `read_conversation` (`server/item-lines.mjs`) gives the counts and the first page’s threads, cut as an item is now, and names the cursor that reads on.
- The author’s review event and a reviewer’s re-review entry carry the threads they’re about, at most 50 as now; a re-review names the reviewer’s newest 20 open threads and a cursor of its starter page for more.
- **On a remote host** `update_block` with `threads` waits for Postbox’s answer (`toolRoute`, `shared/remote-protocol-constants.mjs`), as `review_block` already does: only Postbox can say which id it issued. The host’s own check of an update (`hostUpdateRefusal`, `shared/block-updates.mjs`) takes the list of changes. Both are a protocol change, so `PROTOCOL_VERSION` goes from 3 to 4, and a host updates its daemon before its next turn ([`remote-hosts.md`](remote-hosts.md), “Keeping a host up to date”). A turn an older daemon relays sends whole threads on the old route; Postbox takes them as changes, by the rule above, so nothing is refused for its shape.

### Remote hosts

Only the agent’s process is on the host; the files and the index stay on the laptop ([`remote-hosts.md`](remote-hosts.md)). The host’s conversation snapshot carries items, and so each review’s summary: a fixed size, and smaller than today’s whole review. `read_message` with a cursor asks Postbox while the link is up, as every `read` tool does. While it’s down, the snapshot answers a review with its first page, and says the rest needs the link, as the asset tools’ error does ([`remote-hosts.md`](remote-hosts.md), “Postbox’s tools on the host: a stdio shim”).

### What stays bounded, and why

A cap on a total is gone everywhere. What’s bounded is each record, each request, each event and each page, so no one read, write or answer grows with the review:

| Bound | Size | Why |
|---|---|---|
| A comment | 4,000 characters (`COMMENT_MAX`, as now) | one comment is read whole |
| A quote | 2,000 characters (`QUOTE_MAX`, as now) | one read places it |
| An outdated thread’s excerpt | 1,000 characters | decision 9 |
| New comments a call adds | 50 (`MAX_COMMENTS`), for `review_block` as now, and for `show_block` and `update_block` new | one call is one write; more are more calls |
| The person’s send | any number, written in appends of 50 and committed once with the verdict, so the author hears it as one answer (decision 7) | the person is never told to split a review |
| The first page | 20 cards | an item’s size stays fixed |
| A page | 20 cards, 50 comments, or 50 log entries from at most 500 read; for an agent, also `READING.part` | one read is one page |
| The column’s line range | 1,000 lines a request | one walk is bounded by its request |
| `item.review` | 20 cards, the counts and the changed ids | one event is bounded by the first page, plus the call’s own changes |
| A ref’s length | 64 KiB | a forged cursor can’t make a large read |
| A revision’s, a close’s, an arrival’s and a move’s batches | 500 threads between yields | the event loop is never held for the whole of one |

The catalog’s caps go: 50 comments a thread, `REVIEW_THREADS_MAX`, `REVIEW_THREADS_OPEN` and `REVIEW_THREADS_BYTES`, with `threadsError`, `personNext` and the guide’s “Up to 200 can be open at once”. The new sizes live in `shared/limits.mjs` beside `READING`, as `REVIEW_PAGE`.

## Existing rooms

A review stored before this holds its threads in `block.threads`, within the old caps (1,000 threads and 2 MiB of text), and its `reviews` list. Nothing runs at startup, and no stored event is changed: new events supersede the old shape, as #305’s archive pass does ([`305-archive-turns.md`](../305-archive-turns.md), “Existing data”), which ST-1 allows since no value is rewritten in place.
- **Read as the new shape.** The projection that serves items (`publicItems` in `server/public-state.mjs`) and the host’s snapshot turn an old-shape item into the summary on the way out: counts, verdicts from `reviews`, and the first page. The old caps bound that, so it’s a fixed size, and the tab and agents read one shape.
- **Moved on its first write, and in the background.** The review’s queue moves it before its first change: it lifts it as `revisedReview` does today (comments that lived only in the answer, `answerThreads`, and old authors, `ownedAuthors`, #1208), writes its comments, quotes, and a log entry and a slot for each resolved thread (left at the current revision, since the old shape never recorded one), `fsync`s, then commits one move: a `review.thread` that adds the open heads and the old ids, and an `item.patch` that drops `block.threads` and `reviews` and sets `item.review`. The change itself is the next commit. A crash before the move’s commit leaves the old shape and unnamed bytes, and the next write starts again. After a load, a pass moves a few old reviews a tick, as #305’s pass does, so the code for the old shape can be deleted once a release has moved them all. The move is linear in the old review, bounded by the old caps, and runs once.
- **An old event replays as it was.** The log’s `item.patch` events from before carry whole blocks with threads, and the reducer applies them as now.
- **A Postbox from before can’t open the folder** once the new events are in it: `DATA_FORMAT` refuses it, naming the version to run ([`store.md`](store.md), “Which data format it holds”).

## Failure modes

| What fails | What’s left | What happens next |
|---|---|---|
| A crash after the append, before the commit, or a commit refused | bytes and a slot half no committed `size` vouches for | nothing reads them; the next write cuts the file back to `size` first, and the slot’s read takes its other half |
| A crash during the append or a slot’s write | a torn line at the end, or a torn slot half | the same: a torn half fails its check |
| The log file shorter than the committed `size`, or the directory missing | refs past its end, or no slots | reads of them get a 404; the review’s writes are refused with the outage message until the files are whole; no append ever goes below `size` |
| A full disk on the append | no commit | the store’s outage message and Retry ([`store.md`](store.md), “Commits, recovery and the writer”); the agent is told nothing was added |
| The item changed while its bytes were written | the commit’s check fails | the bytes stay unnamed, and the change is tried once more from the start |
| A forged or stale cursor | nothing read | 404, “That page has changed. Read the review again.” |
| A crash between a conversation’s delete and its folder’s removal | a folder with no conversation | the pass at load removes it |

## Tests that hold it

Each fails on `main` first where it can: the scaling ones do, because a comment’s cost grows there.
- **A page reads in constant time** (`tests/review-threads-pages.test.mjs`): a review at 100 and at 100,000 threads, and a thread at 100 and 100,000 comments. Each page kind reads the same number of refs, slots and bytes at both sizes, counted through the files’ read seam, exactly; and its median time over 50 reads, after a warm-up, is within 1.5 times the 100’s. The count is the gate; the time is decision 2’s claim.
- **A write is a fixed size:** a reply’s commit is the same length at 100 and 100,000 threads, give or take its ids’ digits, and reads no other thread’s records; finding the block reads no other item; reopening the first of 100,000 finished threads reads one slot and one entry.
- **No finished thread is in the state:** after 100,000 threads resolved, the index holds only the open heads, and a snapshot doesn’t grow with them. A closed review’s index holds no heads, and its log still reads.
- **The lists hold:** a random run of adds, replies, reopens, corrections, status changes, deletes, revisions and closes, checked after every step against a plain list: each list, the counts, the generation, the first page, and the log showing each thread once as it is now.
- **Reopening:** a reply on a resolved thread brings it back open where its quote still is, at the front of its lists; on an outdated one, onto its old line with its excerpt shown; on a file comment whose file changed, onto the file’s line with its old `media`; the author’s reply on a reviewer’s resolved thread makes it addressed and wakes no one; settlement and a later revision’s Re-review entry treat it as any open thread; a sent-back comment from the old guide reopens nothing; a thread reopened and finished 1,000 times shows once in the log, and the log’s count stays the summary’s.
- **Deleting:** only the author, on a thread it started, and not on a closed review; the log shows its one line with each commenter’s count; no read serves its comments, its comments cursor included; each reviewer’s count drops by its comments; a reply to it is refused with who deleted it.
- **Ids:** a finished thread’s id is known as finished, its slot finds its latest entry, and no id is issued twice, across a restart and a moved review.
- **Sent back, never twice:** a review’s threads sent back whole, open and resolved, from the old guide, add nothing and reopen nothing; a repeated “Done.” after other comments is added.
- **Crash points:** an append with no commit, a torn last line, a torn slot half, and a commit whose check fails each leave every read as it was, and the next write works; a delete whose commit was dropped, followed by later appends past its offset, leaves the thread not deleted; a file cut below `size` refuses writes and never takes an append below it.
- **Cursors fail closed:** one naming another review, another kind, an offset inside a line, a `len` of 64 KiB or more, or a place past `size`, gets a 404 and no bytes; one from an older generation says the page changed.
- **What reaches the browser:** `review.thread` reaches a tab only as a stream cursor frame; nothing of the index is in a frame, an item range or a host’s snapshot (`tests/published-kept-out.test.mjs`, with the route’s case); only `server/review-*.mjs` reads the key.
- **Agents:** `update_block` changes only what it names, gives new threads’ ids and deletes only its own; `review_block` settles its own addressed threads and reopens a finished one by replying; `read_message` pages to the end, stopping at `READING.part`; on a host, a cursor read asks Postbox, and with the link down answers the first page with its note; an older daemon’s whole threads are taken as changes.
- **A revision:** at 10,000 open threads it never holds the event loop over 50 ms at once, and other changes to the review, a file’s arrival among them, wait for it, then apply.
- **Existing rooms:** an old-shape review at 1,000 threads and 2 MiB reads as the summary, moves on its first write or in the background with nothing lost (comments from its answer and old authors included), and a crash mid-move leaves the old shape.
- **The browser** (on the fixture #2205 builds on `tests/browser/review.mjs`): a 60-comment thread draws three comments until “Show 57 more replies”, which loads them in pages; a review with 100,000 threads opens with one request at most; the column asks only for the lines in view, and reloads them after a revision; a reply in the log’s thread moves it to the column.

Stage 4 also changes every reader of a review’s threads: the tab’s review drawing (`app/js/review-threads.mjs` and its neighbors, where `reviewersOf` reads each reviewer’s comment count from the summary), `server/block-update.mjs`, `server/review-authors.mjs`, `server/item-lines.mjs`, the mock agent (`server/adapters/mock.mjs`), `tools/demo-showcase.mjs` and `tools/readme-gif.mjs`.

## Alternatives

| Option | Why not |
|---|---|
| **Keep threads in the state, as a key of their own,** with one event a comment | Each comment’s event becomes a fixed size, but every comment ever made stays in memory and in every snapshot, which grows with history: the reason the review doc gives for not keeping 30 revisions of content ([`review-experience.md`](../review-experience.md), “Threads: states, collapse and the comment log”) |
| **SQLite (`node:sqlite`)** | A relational schema is what the person ruled out on 28 October 2026 (ST-1), and its synchronous writes block the event loop (`designs/508/design.md`, its storage alternatives) |
| **Immutable blobs, a page each** (#305’s archive files) | Fits finished threads, but a page that changes (an open thread’s newest comments, a status) becomes a new blob each time, leaving the old ones to collect, and finding the current one needs an index the size of this one |
| **Pages by number** (page 7 of the log) | A thread that finishes moves every page after it, so a number reads a different page each time; a cursor follows the list instead |
| **Find a finished thread through the state** (a map of every id to its log entry) | Reopening and the log’s “as it is now” need it, but it grows with every thread ever finished, in memory and in each snapshot; the directory gives the same in one read from disk |
| **Place threads lazily** (on read, not at a revision) | The revision becomes a fixed size, but the outdated count and re-review (decision 8) need each thread placed at the revision, so they’d be late or wrong |
| **Refuse a reply on a finished thread** (this doc’s first proposal) | The owner chose reopening, so the talk stays where it was |

## Decided by the owner

The owner answered this design’s three questions on 11 December 2026, on #2229:
1. **An author may delete a thread it started:** `update_block` takes `{ id, delete: true }`, for that author’s own threads only. What the store, the log, the counts and other readers see after it is in “Deleting a thread”.
2. **A revision is linear in open threads,** placed in batches that yield, and revisited if a measured revision holds the event loop past 50 ms (“Writes, each a fixed number of steps”).
3. **A reply on a finished thread reopens it** where it was, rather than being refused. How it is found, placed and settled, and how re-review sees it, is in “Reopening a finished thread”.

## Revisit when

- A measured revision holds the event loop, or its commit stalls the store, past 50 ms: split it into a commit a batch, with the generation raised once at the end.
- The store moves onto another engine ([`store.md`](store.md), “Revisit when”): the files become that engine’s records, and refs and slots its keys.
- A log page often reads its 500 entries to show few, because threads reopen and finish many times, which the 1,000-finish test measures: write a reopened thread’s next finish over a compacted log, or index the log by thread.
