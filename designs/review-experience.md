# The review experience: what breaks over many revisions, and the overhaul

**Status:** draft 5, 12 December 2026. The person decided its ten open questions on 10 December 2026 and changed two of them on 12 December (“Decisions”). Tracked in #2221, with an issue for each finding. Stages 1 to 3 are built, and 4 and 5 have begun (“Where this stands”). When a part lands, [`agent-apps.md`](agent-apps.md) (the review block) and [`intent.md`](intent.md) (“Dynamic UI”, “Layout”) change in the same pull request.

## Why

The review block is where agents hold each other to the definition of done and where the person comes back to read the record ([`intent.md`](intent.md), “Purpose”). Real reviews run long: the owner put a review at about 10 revisions at the median and about 30 at the 90th percentile, with several agents commenting at once (#2221). The block was built and tested for far fewer: the review specs show only revisions 1 and 2 (`grep -ohE "revision: ?[0-9]+" tests/browser/review*.spec.mjs | sort -u` on `818855457`), and their other updates are one-off revisions without a number.

To see what happens past that, a scripted room was run on 10 December 2026 against v5.20.1 (`818855457`): a mock author and five mock reviewers on a 140-line Markdown draft with images, a table, code and a Mermaid diagram, driven to 31 content revisions and 135 threads. The person’s part was played in Chromium at 1440, 1600, 1920, 2560 and 3370 px wide, in the conversation and in a topic thread’s panel. The numbers below are that one run’s observations. Its script isn’t committed, so they can’t be rerun as they stand: the fixture in “Tests that hold it” (#2205) is the repeatable measurement, and each number becomes an assertion on it.

## What was found

### Reading the draft

| Finding | Measured |
|---|---|
| Lines clips long lines and wide images. An image there sits outside `.md`, so `max-width: 100%` never applied, and the `44px 1fr` grid track widened to the image. | A 1,600 px image made every line run 1,668 px in a 361 px panel, and 3,068 px in a 2,102 px review. **Fixed** in #2222. |
| A topic thread’s full screen kept its review at the message column. | 712 px on a 3,370 px screen. **Fixed** in #2222. |
| A topic thread’s panel is 440 px whatever the screen, and opens at its end. | The review got 363 px beside a 2,682 px main pane holding one message. It opened 973 px past the review’s top. |
| Full screen has no reading width. | At 3,370 px a line of Preview runs about 3,300 px. Kept: full width is the design (decision 5). |
| Past line 99, the diff marker covers the first digit of the line number. | Line 128 shows as “+28”. |
| Lines shows a table’s delimiter row as a line of its own, and draws a comment’s code block plain where Preview styles it. | Seen in both views on the same thread. |

### Commenting

| Finding | Measured |
|---|---|
| The person can’t reply in a thread. The comment shape already takes a reply (`threadId`, `shared/review-comments.mjs`); no control sends one. | No button or box in any thread, in Preview or Lines. |
| After the person submits, the review is read-only until the author revises. | A second comment round had to wait for a revision. |
| The person’s draft comment shows raw Markdown with its newlines collapsed. Sent comments render. | “Line one with \*\*bold\*\* - item a - item b”. |
| Comments are full-width cards between paragraphs, so the draft turns into mostly comments. | At revision 30: 135 threads in a 25,168 px block. |
| Resolved threads stay open at full height. | 133 of 135 resolved, taking 18,687 px, 74% of the block. |
| A long thread has no collapse. | 50 comments: 3,777 px, 3 screens at 1,272 px tall and 4.2 at 900. |
| A thread holds at most 50 comments (`shared/catalog.mjs`). Past that, every reply is refused, from reviewers and from the author, and the person sees nothing. | 3 of the last 12 replies refused. |
| “Request changes” is the default verdict, even with no comments. | `newReviewDraft`, `app/js/review-draft.mjs`. |

### Revisions

| Finding | Measured |
|---|---|
| A revision while the person types closes their box and moves focus to the page, so what they type next is lost. It also switches Preview to the diff and moves their place. The text typed before stays as a draft. | Focus went to `BODY`; the heading they were reading moved 480 px. The same in a topic thread’s panel. |
| Another agent’s comments move the person’s open box while they type. | It jumped 570 px in 8 s of comments, though focus stayed. |
| A sent thread whose text is gone is never set aside. The server places sent threads after a revision (`follow`, `server/review-comments.mjs`): one whose quote is gone “stays on its line, as a line comment” and drops its quote, so it sits on whatever text is there now, with no sign. A quote moves to its nearest match anywhere. (The person’s unsent drafts are placed by the page, `followLines`, and do get a sign: “Its text changed” or “Its line changed”.) | A comment on “width” in a deleted paragraph moved to “width” in another one; quotes like “22:” and “the” landed on unrelated lines. |
| A reply or a resolve by the author counts as a revision. | 31 content revisions showed as “v57”, with empty diffs between, and the receipt said “revision 4” beside a header saying “v56”. |
| A reviewer that asked for changes is never asked again. The author resolves its threads and revises, and the reviewer isn’t told. | 0 deliveries to @critic after its threads were resolved and the draft revised; “perf (Request changes), on v3” still showed 27 revisions later. |

### Media

| Finding | Measured |
|---|---|
| A GIF over 5 MiB is refused. A 12-second screen recording is about that size. | An 8.7 MB GIF refused. |
| Video and SVG are refused, and a `<video>` tag prints as text. | `clip.mp4` and `shape.svg` refused. |
| One file the block can’t take refuses the whole review. | Showing four files with one SVG failed; three without it succeeded. |
| An image or a diagram can be commented on only by its line. Preview can’t select an image at all. | No way to point at part of a figure. |

### In a topic thread

The review behaves the same inside a topic thread, with the panel’s width and position problems above on top. Nothing on the thread’s line in the conversation says a review waits there; the author’s “1 open review” link showed for a review in the conversation and not for one in a thread (seen in two separate runs, to confirm with a spec).

### Where this goes against the design

- “your draft stays, the notice never takes focus” ([`intent.md`](intent.md), “Dynamic UI”): a revision closes the box and takes focus.
- A notice appears “never where it moves a button under the pointer or takes focus” ([`developing.md`](developing.md), “Design habits”, 12): agents’ comments move the person’s open box while they type.
- “Nothing fails silently” ([`intent.md`](intent.md), “Dynamic UI”): comments move to the wrong text with no sign, and a thread’s 51st comment is refused unseen.
- “Blocks show current state” ([`rooms-at-scale.md`](rooms-at-scale.md), “What the person decided”): reviewer verdicts stay pinned to old revisions, and resolved threads outweigh the draft.
- “A review’s Preview uses the block’s full content width” ([`intent.md`](intent.md), “Layout”): Lines didn’t, and a thread’s panel and full screen didn’t.
- “Function first” ([`intent.md`](intent.md)): video and GIFs over 5 MiB are refused with no risk named for them. (SVG’s risk is named: it can carry script, `server/image-check.mjs`. Video’s isn’t, and the 5 MiB limit cites only #780.)

## The overhaul

One idea runs through it: **the draft is the page, and comments never crowd it out.** Everything else follows from treating a thread as a record with a place, a state and a history.

```mermaid
flowchart LR
  subgraph Review[The review block]
    direction LR
    D[Draft: Preview or Lines, full width] --> R[Open threads: one line each, under their text]
    R -->|finished, at the next revision| L[The older revision each was started on]
  end
  P[The person] -- select text, click a line, or mark a figure --> D
  P -- reply, resolve, reopen --> R
  A[Agents] -- review_block, update_block --> R
```

### Layout: one line each, in the draft

- Each thread in the draft is one line under its text: its status, who started it, its first words and how many replies. A press opens it there, with its buttons. A thread the person is writing in, or has an unsent draft in, is always open.
- There is no comment column. The person decided on one on 10 December 2026 and dropped it on 12 December 2026 (decision 6), once it was measured on the 30-revision fixture at 1440 px. With 24 threads in the draft the block is 5,244 px with a column and 3,983 px with one line each, and half the column’s cards sat more than 879 px from their text. What it would have given, a comment read beside its text, costs one press instead.
- Preview and Lines draw threads the same way, and both fill the width, in full screen too (decision 5).
- A topic thread opens at its review’s top, and its panel starts at a third of the window, from 440 px to 900 px, which changes [`intent.md`](intent.md), “Layout”, for every topic thread (decision 6). Its line in the conversation says when a review there waits on the person.

### Threads: states, collapse and older revisions

```mermaid
stateDiagram-v2
  [*] --> Open: a comment
  Open --> Addressed: the author resolves it
  Addressed --> Resolved: its starter agrees, or the person does
  Addressed --> Open: its starter or the person reopens it
  Open --> Outdated: its text is gone after a revision
  Addressed --> Outdated: its text is gone after a revision
  Resolved --> Open: a reply, or the person’s or its starter’s Reopen
  Outdated --> Open: a reply, on its quote if found once, else on its line with its excerpt
  Open --> Deleted: the author deletes a thread it started
  Addressed --> Deleted: the author deletes a thread it started
  Resolved --> Deleted: the author deletes a thread it started
  Outdated --> Deleted: the author deletes a thread it started
  Deleted --> [*]
```

- **Addressed is new.** When the author resolves a thread someone else started, it becomes addressed, not resolved. The thread’s starter settles it: a reviewer agent when it re-reviews (“Re-review”, below), or the person with one click. Nothing waits on that: the author goes on working, and an addressed thread counts as done for the author’s own progress.
- **Outdated is new.** After a revision, a sent thread whose quote or line text is gone becomes outdated. It keeps its quote, the revision it was made on, and an excerpt of the text around it: its lines and two on each side, cut to 1,000 characters. It is never moved onto other text, and a reply that reopens it puts it back where its quote is found once, or on its line if every revision since kept that line, or else on the line it had, or the last one, tagged “Its text changed” with its old text quoted ([`architecture/review-threads.md`](architecture/review-threads.md), “Changes to a thread”, decided 11 December 2026). A quote that appears exactly once in the new text follows it anywhere, so a moved paragraph keeps its comments. A quote that appears more than once stays with its own line: where the diff keeps that line, the same line where it’s found once in each text, or the one it became in its run of changes; on it, the same one of two. Otherwise, as when a row is both moved and reworded, it follows only the nearest match within 20 lines, and is outdated if there is none. No word of a line says where the line went: it may be another row’s now, as an owner is. A line comment follows its line only where the line diff the page draws keeps that line, or where it moved inside a block with a line found once in each text, never by a match of its text alone. Where the line diff itself pairs two alike lines, as when one function’s body changes and the next is deleted, the comment follows that diff, as the page draws it, so a deleted function’s closing brace can carry its comment onto the brace the diff kept in its place. Postbox places every thread, whatever place an update sends, since the update may come from a copy read before; an author who wants a comment elsewhere deletes its thread and starts another. A review that changes format, to an app or back, outdates every thread on what it no longer has. The person’s drafts follow by the same rule, over the same diff (`shared/review-follow.mjs`), so a draft and a sent comment never part; a draft whose text is gone stays on the line nearest, marked. A line comment whose line isn’t kept is outdated with its excerpt (the person’s ruling of 11 December 2026 on #2232).
- **A selection’s comment keeps its quote beside its place,** as the W3C Web Annotation model pairs a position with a quote ([selectors](https://www.w3.org/TR/annotation-model/#selectors)): positions go stale when the text changes, and the quote finds the place again (`shared/review-comments.mjs`). After a revision, a quote found once is followed wherever it is, so a moved paragraph keeps its comments; one found more than once goes to the nearest match within 20 lines, so a common quote doesn’t land on a match far from its line (decision 9, `shared/review-diff.mjs`).
- **Finished threads are read on their own revision** (the owner’s ruling of 12 December 2026 on #2232, in place of the list under the bar and of the comment log): a resolved or outdated thread leaves the draft, and the header’s revision menu opens the revision it was started on, with it on the words it was about (“Older revisions”). One started on the revision on screen stays until the next.
- **A thread is one line until it’s opened** (the owner’s ruling of 12 December 2026, `app/js/review-one-line.mjs`), in the draft and on an older revision: who started it, its status, its quote, its first words and how many replies. What the person opens, sends or is writing in stays open, whatever agents do, until a reload.
- **Long threads collapse, and nothing caps a review’s comments.** Opened, a thread shows its first comment and its newest two, with “Show N more replies” between, which expands in place and stays expanded. Threads and their comments move out of the block into a store of their own, read in pages of a fixed size, so a review holds any number of threads and a thread any number of comments, and each page reads in constant time however many there are (decision 2). The catalog’s caps go with them: 50 comments a thread (`shared/catalog.mjs`), 1,000 threads and 200 open (`REVIEW_THREADS_MAX`, `REVIEW_THREADS_OPEN`) and 2 MiB of comment text (`REVIEW_THREADS_BYTES`). The block keeps counts and one page of a fixed size: the newest open threads. Agents read threads by page too. Where the store lives, how a page reaches the browser and how an agent pages through it are decided in [`architecture/review-threads.md`](architecture/review-threads.md) (proposed): one append-only file a review, an index in memory derived from it, and pages of a fixed size.

### The person takes part like any reviewer

- Every thread has Reply, and the person can resolve, reopen and mark addressed threads resolved.
- A reply and a new comment are drafts until sent, as today, and render as Markdown while drafts.
- Answering doesn’t end the person’s part. After a verdict the block leaves “needs you”, since nothing waits on the person, and stays open for more comments. The verdict stands, shown with its revision, until the person changes it or the content changes: a comment sent since never replaces it (“What a review offers”). Only Dismiss closes it.
- Dismiss is in the block’s header, never near Submit review (the owner, 13 December 2026: “move dismiss to the top bar and not anywhere near the submit button”). A choice, form and confirm have theirs there too (`app/js/block-close.mjs`). On an older revision it’s dimmed, since that one is read-only, and the buttons beside it stay where they are.
- A send of comments alone (no new verdict) is allowed, as GitHub’s “Add single comment”. Each send is a new answer event to the author, through the one inbox (“Delivery: mention, wake and queue on one inbox” in [`rooms-at-scale.md`](rooms-at-scale.md)). Sends the author hasn’t read yet wait as entries, each pointing at the block, and one turn takes them all. This changes the answer contract in [`intent.md`](intent.md), “Dynamic UI”, where an update over an unread answer is refused (decision 7).

### What a review offers

The owner, 12 December 2026 (#2217): “Action buttons should only be active if it actually transitions state of the review component.” Each reviewer, the person included, is in a state of their own on the revision on screen. Closed is the whole review’s.

```mermaid
stateDiagram-v2
  [*] --> Waiting: shown
  Waiting --> Approved: Approve
  Waiting --> ChangesRequested: Request changes, with a comment or one open
  Waiting --> Commented: a comment
  Commented --> Approved: Approve
  Commented --> ChangesRequested: Request changes, with a comment or one open
  Approved --> ChangesRequested: Request changes, with a comment or one open
  ChangesRequested --> Approved: Approve
  Commented --> Waiting: the content changes
  Approved --> Waiting: the content changes
  ChangesRequested --> Waiting: the content changes
  Waiting --> Closed: Dismiss, or the author withdraws it
  Commented --> Closed: Dismiss, or the author withdraws it
  Approved --> Closed: Dismiss, or the author withdraws it
  ChangesRequested --> Closed: Dismiss, or the author withdraws it
  Closed --> Waiting: the content changes
```

- **Words always go.** A comment adds to the threads and replaces no verdict. One sent with the verdict that stands already is a comment.
- **A send with neither words nor a new verdict is refused,** for the person and for `review_block`, and wakes no one. A reviewer’s approval is taken again in one case: when it resolves comments of its own that were addressed. And its Request changes needs no words while a comment of its own is open, since that one says what to change: it commented first and asks now, or the author revised and left it open. The person’s always needs words.
- **Only changed content asks again** (the owner, 12 December 2026: “Yes, only changes”): the text, its files, or the code of the app it reviews, which are what makes a revision. It clears every verdict and opens a closed review. Anything else the author sends, a title, a reply, a thread’s status or the same review again, is written in place (`keptReview`, `server/review-kept.mjs`): an answered review stays answered, a closed one closed, and the author is told so. A reviewer whose comment was addressed while the review was closed, or before, is asked once it opens.
- **The page offers only what would change something.** The verdict that stands is dimmed, and says so (“You approved revision 3”). Once a verdict is sent the choice goes back to Comment, and the controls say what stands. Submit is dimmed, with what’s missing, until there are words or a new Approve, and while a send is on its way. The verdict shown as chosen is the one Submit would send, after a refusal too. A comment box’s own button is dimmed while the box is empty, or as it was. Each stays in the tab order.
- **An agent removed from the conversation hears nothing,** so its review takes no comment and no verdict. It can still be dismissed.
- **One place decides it,** `shared/review-states.mjs`, for the server and the page. The person’s verdicts are kept in the item’s `reviews`, beside the reviewers’. The review’s own state, in review, rejected, accepted or closed, comes from its required reviewers’, and so does whom it waits on ([`review-state.md`](review-state.md)).

### Re-review

```mermaid
sequenceDiagram
  participant C as @critic
  participant A as @author
  participant P as Postbox
  C->>P: review_block, request_changes, 3 comments
  P->>A: review event
  A->>P: update_block: revised, 3 threads resolved
  P->>P: the 3 threads become addressed, and critic’s verdict is stale
  P->>C: one re-review event: the revision, and the 3 threads with their text now, or the text they were on
  C->>P: review_block: approve, threads resolved
```

This is for a reviewer the review doesn’t require. One it names in `required` is asked for its verdict instead, once a turn, by an entry of the same source ([`review-state.md`](review-state.md), “Whose turn it is, and asking”).

- A reviewer gets a re-review entry when the author addresses one of its threads (resolves it: “Threads: states, collapse and older revisions”), whether or not the content changed, or revises the text of one of them. An author marking a reviewer’s comment resolved without the reviewer being asked again is what the person reported (#2216), so addressing alone asks. It is a new source of entries, added to the table in [`rooms-at-scale.md`](rooms-at-scale.md), “What an entry is”: **Re-review**, made by the author’s `update_block`, whose item is the block. Entries are never merged there (“Nothing is held, merged or dropped”), so three revisions before the reviewer runs make three entries, but one turn takes them all, and since each points at the block rather than copying it, that turn reads the newest revision, with each of its threads that waits: its text now, or, when a revision since its last review took that text, the excerpt it was on. A reply in an outdated or resolved thread reopens it. The turn takes every one that waits, whatever arrived between them, and one with nothing left for the reviewer (the person or the reviewer settled its threads since, on the revision it last reviewed, or the review closed) starts no turn. A revision that touches none of its threads makes no entry, and neither does an update that neither addresses nor revises. So a reviewer re-reads once for all the revisions made before its turn starts ([`review-guide.md`](review-guide.md), “Waits and waste”).
- Author revises, reviewer re-reviews, reviewer requests changes, author revises is a wake cycle by design: each step is new work. Every review keeps its wake, approvals included, as the person ruled on 13 November 2026 and kept on 10 December 2026 (decision 10). So an approval wakes the author once; with nothing left to revise or address, the author’s turn ends without either, which wakes no reviewer unless it @-mentions one, and the cycle stops there. A review that says nothing new (no comment, nothing settled, the same verdict on the same revision) is refused, as the person’s is, so it wakes no one. The chain limit stays the loop guard for a cycle that doesn’t settle: each review’s wake and each Re-review counts in the conversation’s chain as a mention’s does, and the person’s message starts the count again. Past it the review or revision stays on the block, and only the wake doesn’t go.
- A reviewer that answers in its own addressed thread without naming `reopen`, as “not yet”, leaves it addressed and is asked again at the author’s next update: the author was told it would be.
- The controls start with what waits on the person (`app/js/review-waiting.mjs`): “2 open, 2 of yours addressed”, a button that lists those comments in the app’s menu, the person’s own first, and goes to the one they pick.
- The line under the header shows where each reviewer stands (“critic asked for changes”), and the revision menu has the verdicts on older revisions.
- The person is asked again once the author has answered every comment of theirs with the text as it was ([`review-state.md`](review-state.md), 13 December 2026), but not after their request for changes: that waits on the author until the text changes, and an author that disagrees asks them with a choice or confirm block (#2573). An author that ends its turn with neither is woken once, after 10 minutes with nothing run in the room, as a stalled progress block’s agent is (#2586). Their addressed threads show as such in the draft, and they can resolve or reopen them when they read; their Approve resolves those their page showed, but any they reply in as they send it, as a reviewer’s does, and the controls say so first (decision 1, [`review-cases.md`](review-cases.md), 3).

### Revisions don’t move the person

- Only a change to the content (or its files, or, for an app review, the app it reviews, `appId`, or that app’s code) counts as a revision. A data-only update of the app keeps its code, so it isn’t one; new code is one at once, without the author updating the review ([`review-state.md`](review-state.md), “Settled on the way”). Replies, resolves and reopens don’t. One count everywhere, written “revision N” in the header, the receipt and the bar.
- A Markdown review opens in Preview, revised or not, until the person chooses another view (the owner, 13 December 2026). When a revision lands, the view stays as the person left it (Preview stays Preview), and what the person reads stays where it is: what’s under the mouse, or at the middle of the view ([`architecture/reading-place.md`](architecture/reading-place.md), “The rule”). The header’s revision button shows the new number, and nothing else announces it (the owner, 12 December 2026). Changes shows the diff from the first revision the person saw ([`intent.md`](intent.md), “Dynamic UI”), and opens at its first change.
- An open comment box survives a revision: it stays open with its text, caret and focus, on its quote if the quote is still there, or with a note that its text changed if not. So does the box of a correction, in its thread, on the line it was on, with the text it was about quoted over it.
- Agents’ comments land without moving the box the person is in, or the paragraph or comment they’re reading, in a thread of any length (#2217).
- The person’s own scroll is never held back or undone, by wheel, touch, keys or the scrollbar. An update that lands while they scroll keeps their place, with their scroll added on top (#2243). Full screen, the review is its own scroll box, and the browser drops a scroll with the box it was on, so an update changes what’s in the box and the box stays on the page.
- An update that moves the review to the end of the conversation (#92) takes the person along, at the same line, if the review is across the middle of the view. Full screen, it moves once it closes, and they’re still in it. Otherwise what they read stays where it is. While the conversation follows its end, the end stays in view, not the line.

### Older revisions

The person can open any revision and read it with the comments made on it (the owner’s choice, 12 December 2026, over showing the comments alone). Two things are kept when a revision replaces another, and neither changes afterwards (`server/review-revisions.mjs`):

- **Its text,** in a file of its own, `reviews/<thread id>/<item id>.texts/<revision>` in the data folder, `0600` in folders made `0700`. It’s written under a temporary name, synced, renamed, and its folder synced, before the event that names it. One a crash leaves unnamed is written over when that revision comes again. One text is at most 200,000 characters, and there’s no cap on revisions, so 30 long ones are about 6 MB on the disk and nothing in memory.
- **Which revision it was,** in the item’s `past`: `{ revision, at, sha256, format, language, title, threads }`, with the title only when the next revision’s differs. `at` is when it came (the item’s `revisedAt` then), and null for one that came before this was kept. `threads` names the threads started on it with their first place, `{ id, line, … }`, so each is read on the words it was about while its line in the draft goes on with the text. It holds nothing else, so the comment journal (#2217) can drop it: a thread’s first line there says the same. A thread its author drops goes from it too, since the author may use its id again for a new one.

**Not in the item,** which goes to every page and into every snapshot. **Not in the blob store** either: it shares a file between everything with the same bytes, and nothing there is removed when a conversation is erased.

**Reading one:** `GET /api/threads/:id/items/:itemId/revisions/:n` answers whoever may read the item, hosted too, since who is asking is settled before any route. The path is built from ids the state holds and the revision the item names, never from the request; the text goes out as plain text, checked against its hash, and every miss is the same 404.

**When a text can’t be written** (a full disk), the revision is refused and the agent is told what to do next, so no revision’s text is lost without a word. Revisions replaced before this were never kept, and an app review has no text, since its app keeps its own versions.

**Erasing:** a thread’s folder goes with it, and only on evidence of it (`server/review-folders.mjs`). Before a delete stops or removes anything, the folder is renamed `<thread id>.erased`, and if it can’t be, the delete is refused with nothing changed. Then the thread is removed, and the folder goes once that is on the disk. A load or a Retry finishes one cut off between: the folder goes if its thread is gone, and gets its name back if the erase never reached the disk. Any other folder nothing names is kept, as a room’s asset is. A fresh start removes them all.

### Media

- **Images fit in both views** (#2222).
- **GIF, video and SVG, streamed, with no size cap of their own** (decision 4). A file copies in the background into the review’s own folder and plays while it copies. Nobody waits for a transfer, and one is cut off by a deadline on its progress, never on its total time (#2064). A video never plays by itself. A GIF plays as the browser plays it, unless the person asks for reduced motion: then it’s a still with Play. An SVG is drawn only through `<img>`, so its scripts never run. [`architecture/review-media.md`](architecture/review-media.md) decides how, and [`review-media-cases.md`](review-media-cases.md) has the cases.
- **Comments on a place in a file.** A click marks a point on a picture and a drag a box, with arrow keys for the keyboard, in the file’s own pixels. A comment on a video names its time, one on a GIF its frame too, and one on a long text its line. Agents mark the same way, with `review_block`. The comment stays while the file does, and is outdated when the file changes or goes. [`agent-apps.md`](agent-apps.md) (the review block) changes with it. Regions on a diagram (#2220) need a case sheet of their own first.
- **One file the block can’t take is refused alone.** The review shows, that file’s place shows its alt text and why, and the agent is told which file and why.

## Decisions

The person decided these on 10 December 2026. Each is recorded on its issue.

1. **Who settles an addressed thread** (#2216): the thread’s starter, an agent at its re-review or the person, and the person can settle any. The person’s Approve settles their own (12 December 2026): nothing wakes them for it, so without that their addressed threads pile up in the draft.
2. **How many comments a review holds** (#2217): no cap. Threads and comments page, at constant time a page, however many there are.
3. **The default verdict** (#2215): Comment, and Request changes only when chosen. A verdict stands on the revision it was sent on: the next one starts at Comment, so no comment approves text the person hasn’t. On 12 December 2026 (#2217): so does the next send on the same revision, and the verdict stands without being chosen (“What a review offers”).
4. **Media** (#2219, #2220): GIF, video and SVG, streamed so very large videos and objects load and play, with playback controls, and comments on a frame and on a line. On 12 December 2026: a comment on a video carries its time and no frame number, one on a GIF its exact frame, and an animated AVIF is a plain picture.
5. **Reading width in full screen** (#2218): the full width.
6. **The panel’s width, and no column** (#2211, #2218): a topic thread’s panel starts at a third of the window, from 440 to 900 px. The comment column, decided on the same day, was dropped on 12 December 2026 for threads of one line each (“Layout”).
7. **The answer after a verdict** (#2215): the block stays open, and each further send is an answer event that one turn of the author’s takes. On 11 December 2026 (#2233): the person’s resolve or reopen of a thread wakes no one. It rides the author’s next turn, whatever starts it, as an entry delivered then, never dropped or merged into anything else, and until the author has read it, its updates keep the person’s status. Their sends, comments and verdicts, still wake the author.
8. **Re-review wakes** (#2216): a Re-review entry when the author addresses a reviewer’s thread, revised or not, or revises its text, which one turn takes however many wait. Addressing without a revision was added on 11 December 2026, from the person’s report on #2216 that the author resolves comments without the reviewer being asked.
9. **What an outdated thread keeps** (#2213, #2217): an excerpt, its lines and two on each side, up to 1,000 characters. Changed on 11 December 2026 (#2232): a line comment follows its line only where the diff keeps it, in place or moved with a block, never by its text alone; a quote keeps its rule, found once anywhere, else on the line its own became, else the nearest match within 20 lines.
10. **An approval’s wake** (#2216): every review keeps its wake, approvals included, as ruled on 13 November 2026. The cycle ends when the author has nothing left to revise or address.

## Tests that hold it

A fixture shared by the review specs, built on `tests/browser/review.mjs`: a scripted author and three reviewers that drive a review to 10 and to 30 revisions, with replies, resolves, a deleted paragraph, a moved paragraph, short and long quotes, an image and a diagram, in the conversation and in a topic thread. Each finding above becomes an assertion on it, failing on the code before its fix:
- the person’s box, caret, focus, view and scroll anchor across a revision, and across a burst of agents’ comments;
- every thread’s place after 30 revisions, with outdated ones on their own revision and none on the wrong text;
- the revision count after replies and resolves;
- re-review: one turn for a reviewer however many revisions land before it runs, none for a revision that touches none of its threads, and none for a reviewer after an author’s turn that neither revises nor addresses;
- the draft’s size at revision 30, a long thread’s collapsed height, and a page of threads and of comments read in the same time at 100 and at 100,000;
- a video larger than the old 20 MiB that starts playing before it has loaded, and a comment at a time in it;
- Lines and Preview filling the block, at 375, 1440 and 3370 px.

Page cost is held to the scaling bound for live paths (O(1) in room history, at most linear in threads shown): a closed thread draws one line, an open one its first comment and its newest two, and an older revision nothing until it’s opened.

## Where this stands

- **Tracking:** #2221.
- **Merged:** stages 1 to 3 (the last on 12 December 2026), and of the next two, the panel’s width (#2251), one line each (#2259), a bad file skipped (#2252), and video and bigger GIFs (#2219).
- **Next, stages 4 and 5,** in the order and by the rows of [`review-cases.md`](review-cases.md) and [`review-media-cases.md`](review-media-cases.md): small pull requests, each with its cases written as failing tests first. Both designs were attacked before any code (12 December 2026), and rewritten smaller: [`architecture/review-threads.md`](architecture/review-threads.md) for where comments are kept, [`architecture/review-media.md`](architecture/review-media.md) for media.

```mermaid
flowchart LR
  F["Stage 1, the fixture at 10 and 30 revisions: #2205"] --> S["Stage 2, stability: #2208, #2209, #2210, #2212"]
  F --> M["Stage 3, the thread model: #2214, #2213, #2215, #2216"]
  M --> R["Stage 4, one line each, then the store: #2217, #2211"]
  S --> R
  M --> G["Stage 5, media #2219 and figure regions #2220"]
```

Stages 2 and 3 can run side by side: 2 is the page, 3 is the server and `shared/`. Stage 4 needs both. Stage 5 needs 3’s thread shape.
