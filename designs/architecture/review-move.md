# Comments move to the journal: the low-level design (sheet 7, #2217)

Part of [the architecture](../architecture.md): how a review’s comments went from its item to its journal, and how every change and read of them works since. The decision is [`review-threads.md`](review-threads.md); the rows it answers are 7.1 to 7.52 of [`review-cases.md`](../review-cases.md).

**Status:** built, 13 December 2026. The plan was approved on 12 December 2026, and checked again once required reviewers, video and an author’s update that sends only changes were in. “What changed from the plan” says where what was built differs, and why.

## In one page

- A review has one of two shapes. **Inline**: its threads are in `item.block.threads`. Every review starts so, with no file, and one with no comment stays so. **Moved**: the item has `review`, and the threads are in the journal alone. `item.review` is the only test of which.
- The first change of an inline review’s threads writes them as the journal’s first lines, and its own after them, and one event names both. A pass after start moves the others that have threads.
- **A rule is a function from threads to threads.** It gets the review’s item with the threads it works on, as an inline review would have them, and gives them back as they’d be. The difference between the two becomes journal lines. So a rule reads the same as before the move, and knows nothing of the journal.
- A change is one line of the event log: the item’s patch, the voice line and the other agent’s inbox entry. A kill can’t part a comment from its wake, since the store writes what one run of code emits as one line (`server/store-run.mjs`).
- The page draws from the item’s first page, and asks for the rest only when the person looks at something that isn’t in it. From then on, each change’s event carries the threads it touched, so the page stays whole with no request.

```mermaid
flowchart LR
  A["A change: a tool call, or the person’s act"] --> Q["changeReview: the review’s turn"]
  Q -->|"open threads, and those it names"| R["Its rule: threads in, threads out"]
  R -->|"what differs, as lines"| J["The journal"]
  J --> X["The index"]
  X -->|"counts, whom it waits on, the first page"| E["One event: patch, voice line, wake"]
  E --> P["The page, agents and hosts"]
  J -->|"read whole"| W["read_message, the page’s route, a re-review"]
```

## The item

| Key | Inline | Moved |
|---|---|---|
| `block.threads` | every thread and comment | absent |
| `past[].threads` | the threads started on it | absent: a thread’s first line says it |
| `review` | absent | what the journal says, for whoever can’t read it |
| `reviews` | every entry | the same shape, with what no reader needs left out (“Who said what”) |

```js
review: {
  size, lines, lost,            // the journal’s bytes and lines that count, and how many lines a damaged file lost
  counts: { comments, open, addressed, resolved, outdated, draft },   // draft: the threads the draft shows
  finished: { 4: [2, 1] },      // resolved and outdated threads, by the revision they were started on: the revision menu’s counts
  waits: { '@critic': { addressed: 2, outdated: 3 } },   // each starter’s addressed threads, and the newest revision whose text one of theirs went from
  first: [{ id, n, status, line, …, outdated?, started, at, count, said: [[0, comment], [8, comment], [9, comment]] }],
}
```

- **The draft shows** the open and the addressed threads, and those that finished but were started on the revision now. `first` is the 20 of them that opened or finished last, in the order they were started, each with its first comment and its newest two. Since pull request 9 they’re read from each list’s newest end, as a page is, so making it at every change costs the same however many the draft has; before, it was the 20 with the highest numbers, found by sorting them all.
- **`waits` answers what `standOf` asks of a reviewer’s own threads** (`waitsOf`, `shared/review-states.mjs`), in either shape. It’s read with `Object.hasOwn`.
- The answer, its voice line and its inbox entry keep the words of their own send, as before the move: at most the 200 comments of one send.

## Who said what

`reviews` keeps its shape, and `shared/review-states.mjs` stays the only file that reads inside it. With each change `folded` leaves out what no function there reads any more: a plain comment its reviewer has said something after, each thread that’s finished, and what an entry on an older revision awaits, since only the revision on screen has a turn. Every verdict stays, since the revision menu shows them. So the list is as long as the verdicts given and one comment for each reviewer, with the ids of the threads still open.

Until pull request 9 a person’s finished threads stayed, so that another person’s approval would leave one opened again whose starter’s request stands (row 3a.36a), and every event of a long review carried an id for each comment people ever started: 3.7 KB of a 4.4 KB event with 300 of them, in `tests/browser/review-pages-cost.spec.mjs`. Now the journal says who started a thread, on its first line (`w`), and `othersThreads` reads it from the threads a rule works on. What this accepts: a thread another person only replied in, which finished and opened again since, is no longer theirs to clear. `tests/review-folded.test.mjs` holds every answer equal, folded and not, over 400 random reviews, and another person’s threads never more than unfolded.

## A change

| Step | Does | A crash right after leaves |
|---|---|---|
| 1 | takes its turn: the store is open, the review is there | nothing |
| 2 | gets the index, or makes one from an inline review’s threads | nothing |
| 3 | gives the rule its threads: the open and addressed ones, and those it names, which come with their words | nothing |
| 4 | the rule refuses, or says what the threads become | nothing |
| 5 | writes the lines at `size`, and syncs; applies them to the index; reads the first page’s words | bytes past `size`, which nothing names, and the next write goes over |
| 6 | **one tick, one log line:** checks again, then the item’s patch or move, the voice line, the chain’s count, the inbox entry and who is asked next | all of it, or none |

- **Anyone may write the item meanwhile.** Withdrawing, dismissing, an answer being read, an ask recorded or an agent leaving take no turn: they’re synchronous, as before. Step 6 compares the item with step 1’s, and if any key was written, the change is decided again on what that left. So a comment on a review dismissed a moment before is refused, saying so, and a revision never puts back an answer’s unread mark. A rule may run twice, so it changes nothing itself: what it does is in its `write`, which runs in step 6.
- **What a rule reads besides the review** is checked in step 6 too, and if it changed, the change is decided again: whether the reviewers an update names are still here, and which code the app under review has (`still`, in what a rule gives).
- **An agent’s calls are made in the order it sent them** (`server/tool-order.mjs`). A withdrawal waits for no disk, so sent right after an update it would overtake it, and the update would then open the review again. A host’s agent hears “sent” as each call is queued, so its turn also ends here only once those are in: the last may ask the person in that turn’s name. One that waited for another is refused if its turn was stopped meanwhile.
- **A Stop** is checked in step 6: nothing of a stopped turn’s call lands. A host’s queued call is exempt, since its agent heard “sent”.
- **A replaced text’s file and a review’s copied files** are written in step 6 too, one run with the check, so an erase comes before them or takes them.
- **Reads take their turn,** because the index holds a change’s lines between steps 5 and 6. A read waits for one write at most for each change before it.
- **What a rule asks of the threads it wasn’t given** comes beside them (`Rest`): how much of its bounds the review takes, whether an id is taken, and an app review’s regions.

### An app’s new code

It’s the next revision of each open review of the app, in the same write as the app’s version, so no verdict stands on code that has changed (`server/app-review.mjs`). It changes no text and moves no comment, so it writes nothing in the journal: `update_app` reads those reviews’ open threads and their next first page, and then the version and the revisions are one tick. A review whose comments can’t be read is revised all the same. A revision with no line in the journal kept all its text, unless the journal lost lines, when nobody can say (`allKept`).

### A finished thread, named

No revision moves a finished thread. When a rule names one, it’s given where its text is now: on its line if every revision since kept that, on its quote where the draft has it once, or off its text with the old one quoted (`threadNow`, from `reopen` in `server/review-moves.mjs`). The rules, `read_message` and the page’s route read it alike. An inline review followed it at each revision instead, which differs in three ways. A quote the draft has twice is off its text here. Text that went and came back while the thread was finished has it on its text again. And one whose text is gone names the revision it finished on, with its line there, not the last that had the text.

### The move

Inside step 2: the item is read as its rules read it, an old answer’s comments as threads and an old name as its agent’s (`inlineReview`). `linesOf` (`server/review-convert.mjs`) gives each thread its first comment with the place and revision it was started on, its other comments, and what its place and status became. A crash before the event leaves the inline shape whole; after it, nothing inline is back.

The pass after start (`server/review-pass.mjs`) does only this, for one review at a time. It leaves one whose comments are only in an old answer, which reads right as it is and moves with its next change. It keeps no index of what it moved, so a room of any size costs it one review’s memory. One that can’t be moved is said in the log and stays as it is until its next change. Postbox stopping ends it after the review it’s on.

## Modules

| Module | The one thing it owns |
|---|---|
| `server/review-store.mjs` | each review’s turn, the order of a write, and its index |
| `server/review-change.mjs` | a change: its rule, its lines and its one event |
| `server/review-working.mjs` | the threads a rule works on, and what it did to them as lines |
| `server/review-part.mjs` | what the item says of the journal, and a thread as it goes out |
| `server/review-paged.mjs`, `server/review-cursor.mjs` | a page of a review, and its cursor (since pull request 9) |
| `server/review-read.mjs` | `read_message` on a review, a page at a time |
| `server/review-convert.mjs` | an inline review’s threads as lines |
| `server/review-pass.mjs` | the pass after start |
| `server/review-route.mjs` | the page’s route |
| `server/tool-order.mjs` | an agent’s calls that change blocks and apps, in order |
| `server/review-text.mjs` | a review as an agent reads it |
| `server/review-updated.mjs`, `server/block-written.mjs` | an author’s update of its review in its turn; how any block’s update is written |
| `server/review-memory.mjs` | the journals of a store with no data folder |
| `shared/review-wire.mjs` | a thread with only some of its comments here |
| `app/js/review-whole.mjs`, `app/js/review-asks.mjs` | a review’s threads on the page, and the pages it asks for |

## Readers

| Reader | Gets |
|---|---|
| `read_message` on a review | a page at a time, read in the review’s turn ([`review-threads.md`](review-threads.md), “Pages”) |
| The turn a re-review starts | the reviewer’s threads that wait, read as the turn starts (`withItsThreads`), before a host is sent anything. One that can’t be read says so, and the turn goes on |
| History, a catch-up, a topic thread’s opener | the first page, with how many comments there are, and that `read_message` reads them a page at a time |
| A host’s snapshot | the same: with Postbox connected the host reads every page, and without it, the 20 newest threads of the draft. Less than before the move, as the decision says |
| `standOf`, `dropSpent`, headers, needs, Home | `waits` and `counts`: no words |
| The page | “The page” |

## The page

**One object stands for the review’s item** (`whole`, `app/js/review-whole.mjs`): a live view of it, with `block.threads` and `past[].threads` filled from what the page has. The page patches an item in place, and a review’s buttons and redraws keep hold of it, so the view reads through. Its `block` is another one only when the text or a thread changed, since that’s how `holdPlace` knows an agent’s update from the person’s press.

**A thread has a place for each of its comments,** so replies are counted, folded and numbered right by the code there is, and a selection or a fold stays where it was as the rest comes in.

**What asks for a page,** with “Loading comments” in its place (`app/js/review-asks.mjs`, since pull request 9; before it, any of these asked for the review whole): a thread that shows comments that aren’t here, for the 50 below the newest of them; a draft with more threads than the first page, for its pages one after another; an older revision, for its first 50, and its next 50 as the person asks; and a thread the person is writing in that finished on a revision before this one, whose place only the server says. An app’s review numbers its next region past `review.regions`, so it asks for nothing. So a review with up to 20 threads in its draft and any number finished elsewhere asks for nothing.

| What comes | What the page does |
|---|---|
| an event from the size the page is at | takes the threads it names, each as it is now with its new comments |
| any new `review` | lays `first` over what it has: each thread’s state as the server has it, with every comment either has |
| a size it can’t reach by events, or another history | a gap: the first page is what’s so, with the words already here of its threads, and the threads the person is writing in |
| a page, as old as what was heard or older | adds the threads it lacks, and the words of comments it has only places for |
| a page newer than the item | waits for that event |
| a page from before a gap | asks for it again |
| a move’s event | keeps the threads it had inline |

- A thread opens by itself for the person’s own words in an event, never because a load brought them in.
- While anything is missing, the count of what waits comes from `counts` and `waits`, Edit isn’t offered in a thread whose comments aren’t all here, and no thread counts as deleted. A thread whose first comment isn’t here says “Loading comments” for whose it is and its words, and an Edit box open in one keeps what was typed. What Approve says it resolves is what the page shows, which is all it sends. After Postbox reads its data again, no words are kept but those of a thread being written in, since another comment may have an unsaved one’s number.
- What the person reads stays where it is as the rest comes in, by the rule every redraw follows ([`reading-place.md`](reading-place.md)), and one who follows the end still does.
- A failure says “The rest of the comments didn’t load”, why, and has “Try again”. A review that lost lines says how many, on the page and in `read_message`, from the file as it’s read.

`GET /api/threads/:id/items/:itemId/review` answers with one page and `{ size, lost, revision, epoch, next }`, through `publicReview` in `server/public-state.mjs` ([`review-threads.md`](review-threads.md), “Pages”). Every miss is the same 404 ([security-boundaries.md](security-boundaries.md), “What reaches the browser”).

## When something fails

| What | Who sees what |
|---|---|
| The journal can’t be written or read | the person: “Nothing was changed: Postbox couldn’t write this review’s comments (ENOSPC). Free some space, or check its data folder, then try again.” Their draft stays. An agent hears the same, and what to do if it goes on. Dismiss and withdraw still work, and the first page is still drawn |
| It was cut or damaged while Postbox runs | that change or read is refused; the next reads the file as it is, and counts what’s lost |
| The log fails | the store closes, waiting changes are refused, and Retry reads both again |
| Telling the other agent fails | the comment stays, and its sender is told who didn’t hear it |

Each review has its own turns, index and file, so none of these touches another. Shutdown waits for the changes under way, then closes the store.

## Costs

On the developer’s Mac, 13 December 2026: a review of 1,000 threads with 4,000 comments of 300 characters, 20 of them open, on a text of 123,000.

| Path | Median | The longest hold |
|---|---|---|
| A comment, a status, a reply in a finished thread | 5 to 6 ms, nearly all of it the sync | 6 ms |
| Its event | 23 KB; before the move, the whole block: 1.4 MB | |
| A revision | 18 ms | 19 ms |
| The whole review, for the page or `read_message` | 36 ms | 34 ms |
| The move, once | 24 ms | 17 ms |
| First use after a start | 9 ms | 1 ms |
| The review in the state | 25 KB beside its text, from 1.4 MB | |

In a room of 1,000 reviews with 300,000 comments, the pass took 12 to 22 seconds with nothing else held up for more than 70 ms, a comment during it took 130 ms at most, and one after it 6 to 8 ms. The reviews went from 43 MB of the state to 12, most of that their text. One review of 10,000 threads, ten times what a review may have, moved in 100 ms and reads whole in 84.

A change costs nothing for the room’s length or the finished threads but for one it names, which reads one line for each revision since it finished. It’s linear in the review’s open threads, at most 200.

## Proofs

- **Killed anywhere** (`tests/review-move-kill.test.mjs`, rows 7.2 to 7.4): a room on the code as released, whose old review moves and then takes one of each kind of change. Before and after every write and sync of the log and the journal it’s opened as a kill there leaves it, and as a power cut does. Each time the review is as one act left it, with that act’s wakes and no others, and takes the next comment. Leaving out the sync, writing the wake in another run, or leaving the threads in the item each fails it.
- **The same before and after** (`tests/review-move.test.mjs`): 40 random old reviews, one of 700 threads, read back equal once moved, and after a restart.
- **The rules** (`tests/review-model.test.mjs`): 60 random rooms of the author, two reviewers, the person, held commits and restarts keep all 14 of a review’s invariants, and so did 1,400 more by hand. Another 600 played the same acts on the code before the move and here: they differ only as “A finished thread, named” says, and in which of two agents’ turns, started at once, begins first. The tests of every rule from before the move run as they were, on moved reviews.
- **The page’s copy** (`tests/review-page.test.mjs`): 25 random rooms where it hears events, misses some, loads the state again, and gets pages late. At every event what it has is what the server had then.
- **The page** (`tests/browser/review-moved.spec.mjs`, `review-move.spec.mjs`), and every review spec from before, on moved reviews.

## What changed from the plan

- **Rules weren’t rewritten as acts on index threads.** Required reviewers and the author’s update had by then made each rule a function over threads. Giving them the threads they work on, and turning what they did into lines in one place, keeps every rule and its tests as they were.
- **`reviews` stayed,** folded, where the plan had `reviewers` and `verdicts`: those didn’t hold all that `shared/review-states.mjs` reads since.
- **The short writers take no turn.** The plan put withdraw, dismiss and the read mark in the queue, which made them wait for the disk. Deciding a change again costs less, and only when it happens.
- **A move is part of its first change,** one write and one event, where the plan had two.
- **A send keeps its own words** in its answer, voice line and entry, where the plan had their bytes in the journal. They’re bounded by one send, and a reader of old ones is needed either way, so this can still change.
- **No ids for draft comments:** a draft already knows what a send took after a reload (`markSent`, #2215).

## Releasing it

The page loads itself again when Postbox’s build changes ([`page-version.md`](page-version.md)), and that had to be in a release of its own first, so that tabs open at this upgrade have it: it was first released in v5.28.0. A tab opened before that shows moved reviews with no comments until it’s loaded by hand; nothing is lost on the server.

`DATA_FORMAT` is 4: an older Postbox refuses the folder, naming the version to run. So this can’t be reverted once released. A folder that can’t be made to say 4 isn’t opened, and nothing moves: the older Postbox would open it, show moved reviews with no comments, and what the person wrote there would be lost at the next start of this one ([`store.md`](store.md), “Which data format it holds”).
