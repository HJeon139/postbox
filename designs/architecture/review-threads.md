# Review threads: a paged store with no cap

Part of [the architecture](../architecture.md). Where a review block’s threads and comments live once they leave the block, how a page of them is read, and what stays bounded. It is the architecture decision [`review-experience.md`](../review-experience.md) asks for before #2217’s code lands (its decision 2, “How many comments a review holds”).

**Status:** proposed, 11 December 2026 (#2228). Nothing here is built. Stage 4 of the overhaul builds it (#2217), on stage 3’s thread model (#2213, #2214, #2215, #2216). Three questions for the owner are under “Questions for the owner”; the design holds whichever way each is answered, and says where the answer lands.

## Why

The person decided on 10 December 2026 that a review’s threads and comments have no cap, and are read in pages, each at constant time, however many there are (#2217). Today a review can’t grow, and each comment costs more than the one before:
- **Caps.** A thread holds at most 50 comments (`shared/catalog.mjs`), a review 1,000 threads (`REVIEW_THREADS_MAX`), 200 of them open (`REVIEW_THREADS_OPEN`) and 2 MiB of comment text (`REVIEW_THREADS_BYTES`, all in `shared/limits.mjs`). In the 30-revision run, 3 of the last 12 replies were refused at the 50-comment cap with nothing shown to the person ([`review-experience.md`](../review-experience.md), “Commenting”).
- **Every comment rewrites the whole block.** `review_block` builds the block with every thread and patches the item with it (`apps.threads.patchItem(where, it.id, { block, reviews })`, `server/review-comments.mjs`), and the person’s answer and a correction do the same (`server/review-person.mjs`, `server/review-correct.mjs`). One `item.patch` carries the content and the previous text (up to 200,000 characters each, `LIMITS.longText`) and every thread, and `threadsError` walks every comment to check it. So a comment’s cost in the log, on the stream and in its checks grows with everything said before it.
- **The item’s `reviews` list gains an entry a call,** each naming its threads, and never shrinks.
- **The whole review rides wherever the item goes:** a conversation’s item ranges (`server/items-routes.mjs`), each snapshot, a remote host’s conversation snapshot (up to 16 MiB, [`remote-hosts.md`](remote-hosts.md), “Postbox and the daemon”), and every agent’s read of the block (`server/item-lines.mjs` lists every thread).
- **`review_block` finds its block by listing every item of the conversation** (`find`, `server/review-comments.mjs`), so each comment’s cost grows with the room’s history too.

The review overhaul holds page cost to the scaling bound for live paths: constant in room history ([`review-experience.md`](../review-experience.md), “Tests that hold it”). A review’s finished threads and old comments are history.

## Words used here

- **Open thread:** one that is open or addressed: it can still take comments and change status. **Finished:** resolved, outdated, or closed with its review.
- **Ref:** `{ at, len }`, the byte offset and length of one line in the review’s file. Reading one is one positioned read.
- **Head:** the small record of an open thread that stays in memory (“The records”).
- **Card:** a thread as it’s drawn collapsed: its place, its quote, its first comment and its newest two, its count.
- **Cursor:** a short string an answer gives, which the next read hands back to go on from there.
- **Generation:** a number on the review that each revision raises, so a cursor or a page loaded before it is known to be stale.

## Decision

**A review’s comments, quotes and finished threads go to an append-only file of the review’s own, beside the event log. The state keeps a bounded summary on the item and a private index of the open threads only. A page of anything is read from a cursor, in a fixed number of steps.**

```mermaid
flowchart LR
  subgraph State["In memory, in the snapshot"]
    SUM["item.review (public): counts, verdicts, generation, first page of cards"]
    IDX["reviewThreads (private): a head per open thread, the lists, the log’s newest entry"]
  end
  subgraph File["The review’s file, append-only"]
    C["comments, each pointing at the one before in its thread"]
    Q[quotes]
    LOG["log entries, each pointing at the one before"]
  end
  IDX -->|refs| C
  IDX -->|refs| Q
  IDX -->|"ref to the newest"| LOG
  SUM -->|"built from"| IDX
  SUM -->|"cards read from"| File
  P[The browser tab] -->|"GET …/review?cursor"| R[A page read]
  A[Agents] -->|"read_message { id, cursor }"| R
  R --> IDX
  R --> File
```

It rests on three facts about a review:
- **Comments are append-only.** A reply, an agent’s comment and the person’s correction (#858, written after the comment it corrects) all add; nothing edits or removes one. So a comment is written once and read by its ref for good.
- **A finished thread is final.** Resolved and outdated have no way back in the thread model ([`review-experience.md`](../review-experience.md), “Threads: states, collapse and the comment log”). So a thread that finishes is written once, whole, as a log entry.
- **What changes is the open set.** Only open threads take comments, change status, and move when a revision lands. They are the work in progress, not the history.

### Where it lives: one file per review

- **The file** is `reviews/<conversation id>/<item id>.jsonl` in the data folder, one JSON value a line, `0600` in folders made `0700`, as archive files are ([`305-archive-turns.md`](../305-archive-turns.md), I7, “Private”). Its path is built from the conversation and item the state holds, each matched against the id pattern, never from a request (as I6, “Validated reads”). It is only ever appended to.
- **Every line names itself:** its kind (`comment`, `quote` or `log`), its review’s item id, its thread’s id and its own offset. A read checks all four against what it was asked for, refuses a `len` over 64 KiB (the largest record, a log entry with its excerpt, escaped, is under it), and refuses a ref past the file’s committed length, `size`, kept in the index. A ref that points anywhere else gets a 404 and no bytes.
- **Written before it’s named** (as #305’s I1, “Order”): the queue appends the lines and `fsync`s the file, and the folders when it made the file or a folder, then commits the events that name them. A crash between the two leaves bytes no ref names. The queue keeps the file’s end itself (each line holds its own offset, so the write can’t leave the offset to the system). On its first write after a load, a Retry or a failed write, it reads the file’s length: when that’s below the committed `size` (a copied or restored folder, a lost folder entry), it never appends below `size`, and refuses the review’s writes with the store’s outage message until the file is whole.
- **One queue per review** in the runtime: every change to a review goes through it, so its appends and its commits are in one order. The queue reads what it decides on through `store.pending` (#601), and commits in the function form, as #305’s I8, “Checked where it is sequenced”, does: if the item is gone, the thread’s newest comment isn’t the one the new line points at, or `size` isn’t where the append began, the commit is `[]`, its bytes are left unnamed, and the change is tried once more from the start. These go through it: `show_block`’s and `update_block`’s threads and revisions, `review_block`, the person’s answer, correction and status changes, a close, and the move of an old review. An agent hears of a change (`apps.delivery.send`, and a turn’s `named`) only after its commit.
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
  HEAD ||--o| QUOTE : "quote"
  INDEX ||--o| LOG_ENTRY : "newest"
  LOG_ENTRY |o--o| LOG_ENTRY : "before"
  LOG_ENTRY ||--|{ COMMENT : "first, newest"
  LOG_ENTRY ||--o| QUOTE : "quote"
  SUMMARY ||--o{ CARD : "first page"
```

| Record | Where | What it holds | Its size |
|---|---|---|---|
| **Comment** | file | `author`, `text`, `edited?`, its number in its thread, and `before`: the ref of the comment before it in the thread, or null | up to 4,000 characters of text (`COMMENT_MAX`) |
| **Quote** | file | a selection’s quoted text, written once when its thread starts | up to 2,000 characters (`QUOTE_MAX`) |
| **Head** | index | an open thread’s id, starter (`by`), status, the revision it was made on, its place (`line`, `col`, `endLine`, `endCol`, or an app’s `anchor` and `region`), its quote’s ref, its comment count, the refs of its first, newest and the person’s newest comments, short hashes of its newest 50 comments’ texts (“What agents send and get”), and the ids before and after it in each of its lists | fixed: ids, numbers, refs and hashes, no text |
| **Log entry** | file | a finished thread whole: its head’s fields as they were, `left` (resolved, outdated or closed) and the revision it left at, for an outdated one its excerpt (its lines and two each side, up to 1,000 characters, decision 9), and `before`: the ref of the log entry before it. Its quote stays a ref | up to about 1,500 characters: the excerpt and fixed fields |
| **Index** | state, private: `reviewThreads[conversation id][item id]` | the heads; the newest-first list’s ends; for each line and each starter with open threads, its list’s ends; the log’s newest entry and count; the next thread number; the file’s committed `size`; and the ids of a review moved from the old shape | linear in open threads, and in the lines and starters that have them |
| **Card** | the summary, a page, an event | a head’s place and status, its quote, its first comment and its newest two, its count, and a cursor for the comments between | up to about 14,100 characters: a quote and three comments |
| **Summary** | the item, public: `item.review` | counts (open, addressed, resolved, outdated, comments), the generation, each reviewer’s newest verdict with its revision and its comment count (one entry a reviewer, in place of the `reviews` list), and the **first page**: the cards of the 20 newest open threads | up to about 282,000 characters of cards, and one entry a reviewer |

The block itself (`it.block`) keeps only what its agent sent: content, previous, files, format and the rest. It holds no threads.

### Thread ids

Postbox issues every thread’s id from the index’s next number, as `<starter>-<n>` (`critic-12`, `you-13`), so no two threads of a review, open or finished, share one, and an id never names two threads over time. An id whose number is below the next number but that isn’t a head is a finished thread’s: Postbox knows that without finding its log entry. A review moved from the old shape keeps its old ids (at most 1,000) in a set of its own in the index, and goes on from the next number above them.

### What a page is, and how it’s addressed

A page is a fixed number of records read along one list from a cursor. Reading it follows that many links and reads that many refs, so its cost is its own size, never the review’s.

| Page | List | Size | Cursor holds |
|---|---|---|---|
| **Open threads, newest first** | every head, by when it started | 20 cards | the generation, the next head’s id |
| **Open threads on lines** (the column) | each line’s heads, by when they started; a line range is walked line by line | 20 cards, from at most 1,000 lines | the generation, the line, the next head’s id on it |
| **A starter’s open threads** (a reviewer’s, at re-review) | each starter’s heads, newest first | 20 cards | the generation, the starter, the next head’s id |
| **The comment log** | log entries, newest first, through `before` | 50 entries, one line each until opened | the next entry’s ref |
| **A thread’s comments** (“Show N more replies”) | the thread’s comments, newest first, through `before` | 50 comments | the thread’s id, the next comment’s ref |

- **Cursors are not secret and never trusted.** A cursor is base64url JSON of the review’s item id, its kind and what the table says. It holds ids and offsets anyone reading the review could learn, so it isn’t signed: the route checks that its item id is the route’s, and every ref in it is checked as “Where it lives” says.
- **A cursor from before a revision** (its generation is older) or one whose head is no longer open gets “That page has changed”, and the reader starts the list again from its first page. The browser tab keeps what it already drew and drops repeats by id, so a list that changes while it’s read can’t loop.
- **The first page** is the summary’s, already on the item. In the one 30-revision run measured, 2 of 135 threads were open at revision 30 ([`review-experience.md`](../review-experience.md), “Commenting”), so a review like it draws with no request at all.
- **A thread sits under the line its text starts on,** where the column draws its card, so a range read finds it once the view reaches that line. An app review’s threads have no line: they sit under one list of their own, which the column reads as a line.
- **The line walk is bounded by the request:** at most 1,000 lines, each one lookup; a range with no open threads costs its lines, never the review’s threads.
- **A log page groups by revision as it reads:** entries are written in the order threads finish, and revisions only go up.
- **An agent’s page also stops at `READING.part`** (40,000 characters), the most one `read_message` returns, and its cursor goes on from there.

### Writes, each a fixed number of steps

| Change | Who (the thread model, #2216) | File | Index | Events, in one commit |
|---|---|---|---|---|
| A new thread | anyone | its first comment, and its quote if it has one | a head at the front of the newest-first list, its line’s and its starter’s | `review.thread` and `item.review` |
| A reply or a correction | anyone, on an open thread | one comment, pointing at the thread’s newest | the head’s newest ref, count and hashes | the same |
| Open → addressed | the author, on a thread someone else started | none | the head’s status | the same |
| Addressed → open | the thread’s starter, or the person | none | the head’s status | the same |
| Finished: resolved | the author on its own thread; the starter or the person on an addressed one | one log entry, pointing at the log’s newest | the head leaves its lists; the log’s newest and count | the same |
| A revision | the author | a log entry for each thread it outdates | each open thread’s new place; each line’s list rebuilt; the generation up | with the content’s `item.patch` |
| A close (withdraw or dismiss) | the author or the person | a log entry for each open thread, `left: closed` | the review’s index removed | with the close |

```mermaid
sequenceDiagram
  participant A as @critic
  participant Q as The review’s queue
  participant F as The review’s file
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
- **`item.review`** is a new public event: the counts, the generation, the ids of the threads that changed, and the first page’s change (cards to put, ids to drop, and the cards that refill it). It carries at most 20 cards, the first page’s size, however many threads its commit changed. A tab that loaded a later page refreshes a card it holds whose id is listed, and reloads what it loaded when the generation moved. Its `threadId` is the conversation’s thread, as `publicFrame` reads it (#1155), so it reaches only tabs with that conversation open; a review thread is named by `id` in a card and by `ids` in the list, never `threadId`.
- **A new data format.** Both are event types an older Postbox can’t replay, so `DATA_FORMAT` goes from 2 to 3 with them ([`store.md`](store.md), “Which data format it holds”, and `tests/store-format-events.json`).
- **A revision is linear in open threads, and only it is.** Each open thread has to be placed in the new text, and re-review needs, at that moment, which reviewers’ threads it touched (decision 8). So the queue builds one map of the new text’s lines once, places each open thread by its quote or its line’s text as stage 3’s rule says (#2213), in batches of 500 that yield the event loop between them, and commits once, with the content, each head whose place or status changed: its id, place and status. Finished threads aren’t read at all. Other changes to the review wait in its queue meanwhile. Revisit when a measured revision holds the event loop more than 50 ms at once, the stall the store’s own snapshot is held to (`designs/508/storage-design.md`, “Snapshots and pruning”, S2), or its commit does. See also “Questions for the owner”.
- **Finding the block is a fixed step too:** by item id through the item index (`positionOf`, `shared/item-index.mjs`), and by block id through a map of each review’s block id to its item in the index, where today’s `find` lists every item.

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
| `update_block` (review) | `threads` becomes a list of **changes**, at most 50 new comments a call (new): `{ id, status }` sets a status the author may set, `{ id, comments }` adds the agent’s own comments, and an entry whose id Postbox didn’t issue (or with none) starts a new thread, whose issued id the answer gives. A thread it doesn’t name is unchanged. | as today, with the counts, and each new thread’s issued id |
| `review_block` | as today, 1 to 50 comments, a reply naming an **open** thread (new: today any thread takes a reply); and `threads: [{ id, status }]` for the reviewer’s own addressed threads, to resolve or reopen them at re-review (decision 1) | as today, with the counts |
| `read_message { id }` on a review | | its content in parts, as today with `from`; after the last part, its counts, each reviewer’s verdict, and the first page as cards, each with “N more replies” and its cursor; then a cursor for more open threads and one for the comment log |
| `read_message { id, cursor }` | a cursor a read gave | that page, and the cursor that goes on |

- **What an agent sends back is never added twice,** as today. An agent on an older guide still sends its threads whole, as `server/adapters/guide.mjs` asks today (“keep it in update_block’s threads? with status: "resolved"”). A comment whose text matches one of the thread’s newest 50 (the head’s hashes, then the comment itself, read to confirm), under any name, is taken as sent back and skipped, as #1208 matches by text (`ownComments`, `server/review-person.mjs`). Only a comment past the thread’s newest that isn’t sent back is new, so a repeated “Done.” after other comments is still added. A status of resolved on a finished thread changes nothing. The 50-a-call bound counts only new comments, so a whole thread sent back isn’t refused for its length.
- **A comment on a finished thread is refused,** saying it is in the comment log and to start a new thread; a correction on one is refused the same way (new: today a resolved thread takes both).
- The block’s line in an agent’s history and `read_conversation` (`server/item-lines.mjs`) gives the counts and the first page’s threads, cut as an item is now, and names the cursor that reads on.
- The author’s review event and a reviewer’s re-review entry carry the threads they’re about, at most 50 as now; a re-review names the reviewer’s newest 20 open threads and a cursor of its starter page for more.
- **On a remote host** `update_block` with `threads` waits for Postbox’s answer (`toolRoute`, `shared/remote-protocol-constants.mjs`), as `review_block` already does: only Postbox can say which id it issued. The host’s own check of an update (`hostUpdateRefusal`, `shared/block-updates.mjs`) takes the list of changes. Both are a protocol change, so `PROTOCOL_VERSION` goes from 3 to 4, and a host updates its daemon before its next turn ([`remote-hosts.md`](remote-hosts.md), “Keeping a host up to date”). A turn an older daemon relays sends whole threads on the old route; Postbox takes them as changes, by the rule above, so nothing is refused for its shape.

### Remote hosts

Only the agent’s process is on the host; the file and the index stay on the laptop ([`remote-hosts.md`](remote-hosts.md)). The host’s conversation snapshot carries items, and so each review’s summary: a fixed size, and smaller than today’s whole review. `read_message` with a cursor asks Postbox while the link is up, as every `read` tool does. While it’s down, the snapshot answers a review with its first page, and says the rest needs the link, as the asset tools’ error does ([`remote-hosts.md`](remote-hosts.md), “Postbox’s tools on the host: a stdio shim”).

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
| A page | 20 cards, 50 log entries or 50 comments; for an agent, also `READING.part` | one read is one page |
| The column’s line range | 1,000 lines a request | one walk is bounded by its request |
| `item.review` | 20 cards, the counts and the changed ids | one event is bounded by the first page, plus the call’s own changes |
| A ref’s length | 64 KiB | a forged cursor can’t make a large read |

The catalog’s caps go: 50 comments a thread, `REVIEW_THREADS_MAX`, `REVIEW_THREADS_OPEN` and `REVIEW_THREADS_BYTES`, with `threadsError`, `personNext` and the guide’s “Up to 200 can be open at once”. The new sizes live in `shared/limits.mjs` beside `READING`, as `REVIEW_PAGE`.

## Existing rooms

A review stored before this holds its threads in `block.threads`, within the old caps (1,000 threads and 2 MiB of text), and its `reviews` list. Nothing runs at startup, and no stored event is changed: new events supersede the old shape, as #305’s archive pass does ([`305-archive-turns.md`](../305-archive-turns.md), “Existing data”), which ST-1 allows since no value is rewritten in place.
- **Read as the new shape.** The projection that serves items (`publicItems` in `server/public-state.mjs`) and the host’s snapshot turn an old-shape item into the summary on the way out: counts, verdicts from `reviews`, and the first page. The old caps bound that, so it’s a fixed size, and the tab and agents read one shape.
- **Moved on its first write, and in the background.** The review’s queue moves it before its first change: it lifts it as `revisedReview` does today (comments that lived only in the answer, `answerThreads`, and old authors, `ownedAuthors`, #1208), writes its comments, quotes and a log entry for each resolved thread (left at the current revision, since the old shape never recorded one), `fsync`s, then commits one move: a `review.thread` that adds the open heads and the old ids, and an `item.patch` that drops `block.threads` and `reviews` and sets `item.review`. The change itself is the next commit. A crash before the move’s commit leaves the old shape and unnamed bytes, and the next write starts again. After a load, a pass moves a few old reviews a tick, as #305’s pass does, so the code for the old shape can be deleted once a release has moved them all. The move is linear in the old review, bounded by the old caps, and runs once.
- **An old event replays as it was.** The log’s `item.patch` events from before carry whole blocks with threads, and the reducer applies them as now.
- **A Postbox from before can’t open the folder** once the new events are in it: `DATA_FORMAT` refuses it, naming the version to run ([`store.md`](store.md), “Which data format it holds”).

## Failure modes

| What fails | What’s left | What happens next |
|---|---|---|
| A crash after the append, before the commit | bytes no ref names | nothing reads them; the next append goes after them |
| A crash during the append | a torn line at the end | the same |
| The file shorter than the committed `size` | refs past its end | reads of them get a 404; the review’s writes are refused with the outage message until the file is whole; no append ever goes below `size` |
| A full disk on the append | no commit | the store’s outage message and Retry ([`store.md`](store.md), “Commits, recovery and the writer”); the agent is told nothing was added |
| The item changed while its bytes were written | the commit’s check fails | the bytes stay unnamed, and the change is tried once more from the start |
| A forged or stale cursor | nothing read | 404, “That page has changed. Read the review again.” |
| A crash between a conversation’s delete and its folder’s removal | a folder with no conversation | the pass at load removes it |

## Tests that hold it

Each fails on `main` first where it can: the scaling ones do, because a comment’s cost grows there.
- **A page reads in constant time** (`tests/review-threads-pages.test.mjs`): a review at 100 and at 100,000 threads, and a thread at 100 and 100,000 comments. Each page kind reads the same number of refs and bytes at both sizes, counted through the file’s read seam, exactly; and its median time over 50 reads, after a warm-up, is within 1.5 times the 100’s. The count is the gate; the time is decision 2’s claim.
- **A write is a fixed size:** a reply’s commit is the same length at 100 and 100,000 threads, give or take its ids’ digits, and reads no other thread’s records; finding the block reads no other item.
- **No finished thread is in the state:** after 100,000 threads resolved, the index holds only the open heads, and a snapshot doesn’t grow with them. A closed review’s index is gone.
- **The lists hold:** a random run of adds, replies, corrections, status changes, revisions and closes, checked after every step against a plain list: each list, the counts, the generation and the first page.
- **Ids:** a finished thread’s id is known as finished, and no id is issued twice, across a restart and a moved review.
- **Sent back, never twice:** a review’s threads sent back whole, open and resolved, from the old guide, add nothing and reopen nothing; a repeated “Done.” after other comments is added.
- **Crash points:** an append with no commit, a torn last line, and a commit whose check fails each leave every read as it was, and the next write works; a file cut below `size` refuses writes and never takes an append below it.
- **Cursors fail closed:** one naming another review, another kind, an offset inside a line, a `len` over 64 KiB, or a place past `size`, gets a 404 and no bytes; one from an older generation says the page changed.
- **What reaches the browser:** `review.thread` reaches a tab only as a stream cursor frame; nothing of the index is in a frame, an item range or a host’s snapshot (`tests/published-kept-out.test.mjs`, with the route’s case); only `server/review-*.mjs` reads the key.
- **Agents:** `update_block` changes only what it names and gives new threads’ ids; a comment on a finished thread is refused, saying where it went; `review_block` settles its own addressed threads; `read_message` pages to the end, stopping at `READING.part`; on a host, a cursor read asks Postbox, and with the link down answers the first page with its note; an older daemon’s whole threads are taken as changes.
- **A revision:** at 10,000 open threads it never holds the event loop over 50 ms at once, and other changes to the review wait for it, then apply.
- **Existing rooms:** an old-shape review at 1,000 threads and 2 MiB reads as the summary, moves on its first write or in the background with nothing lost (comments from its answer and old authors included), and a crash mid-move leaves the old shape.
- **The browser** (on the fixture #2205 builds on `tests/browser/review.mjs`): a 60-comment thread draws three comments until “Show 57 more replies”, which loads them in pages; a review with 100,000 threads opens with one request at most; the column asks only for the lines in view, and reloads them after a revision.

Stage 4 also changes every reader of a review’s threads: the tab’s review drawing (`app/js/review-threads.mjs` and its neighbors, where `reviewersOf` reads each reviewer’s comment count from the summary), `server/block-update.mjs`, `server/review-authors.mjs`, `server/item-lines.mjs`, the mock agent (`server/adapters/mock.mjs`), `tools/demo-showcase.mjs` and `tools/readme-gif.mjs`.

## Alternatives

| Option | Why not |
|---|---|
| **Keep threads in the state, as a key of their own,** with one event a comment | Each comment’s event becomes a fixed size, but every comment ever made stays in memory and in every snapshot, which grows with history: the reason the review doc gives for not keeping 30 revisions of content ([`review-experience.md`](../review-experience.md), “Threads: states, collapse and the comment log”) |
| **SQLite (`node:sqlite`)** | A relational schema is what the person ruled out on 28 October 2026 (ST-1), and its synchronous writes block the event loop (`designs/508/design.md`, its storage alternatives) |
| **Immutable blobs, a page each** (#305’s archive files) | Fits finished threads, but a page that changes (an open thread’s newest comments, a status) becomes a new blob each time, leaving the old ones to collect, and finding the current one needs an index the size of this one |
| **Pages by number** (page 7 of the log) | A thread that finishes moves every page after it, so a number reads a different page each time; a cursor follows the list instead |
| **Place threads lazily** (on read, not at a revision) | The revision becomes a fixed size, but the outdated count and re-review (decision 8) need each thread placed at the revision, so they’d be late or wrong |

## Questions for the owner

1. **May an author delete a thread it started?** Today `update_block` drops an author’s own thread it leaves out of `threads`. With changes instead of whole lists, leaving one out changes nothing, so there’s no delete: the author resolves it, and it goes to the log. Proposed: no delete, since a thread is a record and a silent removal is what “Nothing fails silently” rules out ([`intent.md`](../intent.md), “Dynamic UI”). If yes, `update_block` takes `{ id, delete: true }` on the author’s own thread with no one else’s comments, and it leaves its lists with no log entry.
2. **Is a revision linear in open threads acceptable?** Every other path is a fixed size, but a revision places each open thread, which re-review (decision 8) and the outdated state need then. A review with 10,000 open threads reads 10,000 quotes, in batches that yield, and commits up to 10,000 changed places. Proposed: yes, revisited as “Writes, each a fixed number of steps” says. The alternative is lazy placement (“Alternatives”), which makes re-review and the outdated count late.
3. **May a finished thread take a reply or a correction?** Today a resolved thread takes both. The thread model makes resolved and outdated final, and the store writes a finished thread once, so both are refused here with a pointer to the log. Proposed: refuse, and the agent or the person starts a new thread. If they should be taken, a finished thread comes back as a new head, and its log entry stays as the record of when it finished.

## Revisit when

- A measured revision holds the event loop, or its commit stalls the store, past 50 ms: split it into a commit a batch, with the generation raised once at the end.
- The store moves onto another engine ([`store.md`](store.md), “Revisit when”): the file becomes that engine’s records, and refs its keys.
- The thread model gives a finished thread a way back (question 3).
