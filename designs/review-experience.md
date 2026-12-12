# The review experience: what breaks over many revisions, and the overhaul

**Status:** draft 4, 10 December 2026. The person decided its ten open questions on 10 December 2026 (“Decisions”). Tracked in #2221, with an issue for each finding. Nothing in “The overhaul” is built yet. Two defects found here are fixed in #2222 (“Where this stands”). When a part lands, [`agent-apps.md`](agent-apps.md) (the review block) and [`intent.md`](intent.md) (“Dynamic UI”, “Layout”) change in the same pull request.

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

One idea runs through it: **the draft is the page, and comments sit beside it, never in it.** Everything else follows from treating a thread as a record with a place, a state and a history.

```mermaid
flowchart LR
  subgraph Review[The review block]
    direction LR
    D[Draft: Preview or Lines, full width] -- highlight and connector --> R[Comment column: open threads beside their text]
    R --> L[Comment log: resolved, outdated, earlier revisions]
  end
  P[The person] -- select text, click a line, or mark a figure --> D
  P -- reply, resolve, reopen --> R
  A[Agents] -- review_block, update_block --> R
```

### Layout: a comment column beside the draft

- The draft takes the block’s width, minus a column of about 360 px on the right. Each open thread’s card sits in the column level with its text; its text is highlighted and a thin line joins the two. Cards that would overlap stack downward. The card you’re in is pulled level with its text, and the others move around it, never it.
- Below a block width of about 900 px, the column folds into the draft as today’s inline cards, each collapsed to one line until opened. A topic thread’s panel (at most 900 px, below) always shows them folded, by intent: its full screen shows the column.
- Preview and Lines use the same column, so text flows the same way in both, and both fill the width.
- Full screen keeps the column, and the draft takes the rest of the window’s width, in Preview and in Lines (decision 5).
- A topic thread opens at its review’s top, and its panel starts at a third of the window, from 440 px to 900 px, which changes [`intent.md`](intent.md), “Layout”, for every topic thread (decision 6). Its line in the conversation says when a review there waits on the person.

### Threads: states, collapse and the comment log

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
- **Outdated is new.** After a revision, a sent thread whose quote or line text is gone becomes outdated. It keeps its quote, the revision it was made on, and an excerpt of the text around it: its lines and two on each side, cut to 1,000 characters. It is never moved onto other text, and a reply that reopens it puts it back where its quote is found once, or else on its line with its excerpt and a sign that its text changed ([`architecture/review-threads.md`](architecture/review-threads.md), “Reopening a finished thread”, decided 11 December 2026). A quote that appears exactly once in the new text follows it anywhere, so a moved paragraph keeps its comments. A quote that appears more than once stays with its own line: where the diff keeps that line, the same line where it’s found once in each text, or the one it became in its run of changes; on it, the same one of two. Otherwise, as when a row is both moved and reworded, it follows only the nearest match within 20 lines, and is outdated if there is none. No word of a line says where the line went: it may be another row’s now, as an owner is. A line comment follows its line only where the line diff the page draws keeps that line, or where it moved inside a block with a line found once in each text, never by a match of its text alone. Where the line diff itself pairs two alike lines, as when one function’s body changes and the next is deleted, the comment follows that diff, as the page draws it, so a deleted function’s closing brace can carry its comment onto the brace the diff kept in its place. Postbox places every thread, whatever place an update sends, since the update may come from a copy read before; an author who wants a comment elsewhere deletes its thread and starts another. A review that changes format, to an app or back, outdates every thread on what it no longer has. The person’s drafts follow by the same rule, over the same diff (`shared/review-follow.mjs`), so a draft and a sent comment never part; a draft whose text is gone stays on the line nearest, marked. A line comment whose line isn’t kept is outdated with its excerpt (the person’s ruling of 11 December 2026 on #2232).
- **Finished threads are read on their own revision** (the owner’s ruling of 12 December 2026 on #2232, in place of the list under the bar and of the comment log): a resolved or outdated thread leaves the draft, and the header’s revision menu opens the revision it was started on, with it on the words it was about (“Older revisions”). One started on the revision on screen stays until the next.
- **Long threads collapse, and nothing caps a review’s comments.** A thread shows its first comment and its newest two, with “Show N more replies” between, which expands in place and stays expanded. Threads and their comments move out of the block into a store of their own, read in pages of a fixed size, so a review holds any number of threads and a thread any number of comments, and each page reads in constant time however many there are (decision 2). The catalog’s caps go with them: 50 comments a thread (`shared/catalog.mjs`), 1,000 threads and 200 open (`REVIEW_THREADS_MAX`, `REVIEW_THREADS_OPEN`) and 2 MiB of comment text (`REVIEW_THREADS_BYTES`). The block keeps counts and one page of a fixed size: the newest open threads. Agents read threads by page too. Where the store lives, how a page reaches the browser and how an agent pages through it are decided in [`architecture/review-threads.md`](architecture/review-threads.md) (proposed): one append-only file a review, a private index of open threads, and pages read by cursor.

### The person takes part like any reviewer

- Every thread has Reply, and the person can resolve, reopen and mark addressed threads resolved.
- A reply and a new comment are drafts until sent, as today, and render as Markdown while drafts.
- Answering doesn’t end the person’s part. After a verdict the block leaves “needs you”, since nothing waits on the person, and stays open for more comments. The verdict stands, shown with its revision, until the person changes it. Only Dismiss closes it.
- A send of comments alone (no new verdict) is allowed, as GitHub’s “Add single comment”. Each send is a new answer event to the author, through the one inbox (“Delivery: mention, wake and queue on one inbox” in [`rooms-at-scale.md`](rooms-at-scale.md)). Sends the author hasn’t read yet wait as entries, each pointing at the block, and one turn takes them all. This changes the answer contract in [`intent.md`](intent.md), “Dynamic UI”, where an update over an unread answer is refused (decision 7).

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

- A reviewer gets a re-review entry when the author addresses one of its threads (resolves it: “Threads: states, collapse and the comment log”), whether or not the content changed, or revises the text of one of them. An author marking a reviewer’s comment resolved without the reviewer being asked again is what the person reported (#2216), so addressing alone asks. It is a new source of entries, added to the table in [`rooms-at-scale.md`](rooms-at-scale.md), “What an entry is”: **Re-review**, made by the author’s `update_block`, whose item is the block. Entries are never merged there (“Nothing is held, merged or dropped”), so three revisions before the reviewer runs make three entries, but one turn takes them all, and since each points at the block rather than copying it, that turn reads the newest revision, with each of its threads that waits: its text now, or, when a revision since its last review took that text, the excerpt it was on. A reply in an outdated or resolved thread reopens it. The turn takes every one that waits, whatever arrived between them, and one with nothing left for the reviewer (the person or the reviewer settled its threads since, on the revision it last reviewed, or the review closed) starts no turn. A revision that touches none of its threads makes no entry, and neither does an update that neither addresses nor revises. So a reviewer re-reads once for all the revisions made before its turn starts ([`review-guide.md`](review-guide.md), “Waits and waste”).
- Author revises, reviewer re-reviews, reviewer requests changes, author revises is a wake cycle by design: each step is new work. Every review keeps its wake, approvals included, as the person ruled on 13 November 2026 and kept on 10 December 2026 (decision 10). So an approval wakes the author once; with nothing left to revise or address, the author’s turn ends without either, which wakes no reviewer unless it @-mentions one, and the cycle stops there. A review that says nothing new (no comment, nothing settled, the same verdict on the same revision) is refused, as the person’s is, so it wakes no one. The chain limit stays the loop guard for a cycle that doesn’t settle: each review’s wake and each Re-review counts in the conversation’s chain as a mention’s does, and the person’s message starts the count again. Past it the review or revision stays on the block, and only the wake doesn’t go.
- A reviewer that answers in its own addressed thread without naming `reopen`, as “not yet”, leaves it addressed and is asked again at the author’s next update: the author was told it would be.
- The controls row shows each reviewer’s newest verdict and the revision it’s on (“critic asked for changes to revision 3”), and the revision menu has the older ones.
- The person is never woken for re-review. Their addressed threads show as such in the draft, and they can resolve or reopen them when they read.

### Revisions don’t move the person

- Only a change to the content (or its files, or, for an app review, the app it reviews, `appId`, or that app’s code) counts as a revision. A data-only update of the app keeps its code, so it isn’t one. Replies, resolves and reopens don’t. One count everywhere, written “revision N” in the header, the receipt and the bar.
- When a revision lands, the view stays as the person left it (Preview stays Preview), and the draft keeps its scroll anchor: the paragraph at the top of the view stays there. The header’s revision button shows the new number, and nothing else announces it (the owner, 12 December 2026). Changes shows the diff from the first revision the person saw ([`intent.md`](intent.md), “Dynamic UI”), and opens at its first change.
- An open comment box survives a revision: it stays open with its text, caret and focus, on its quote if the quote is still there, or with a note that its text changed if not. So does the box of a correction, in its thread, on the line it was on, with the text it was about quoted over it.
- Agents’ comments land in the column without moving the card the person is in, or the paragraph they’re reading.
- The person’s own scroll is never held back or undone, by wheel, touch, keys or the scrollbar. An update that lands while they scroll keeps their place, with their scroll added on top (#2243). Full screen, the review is its own scroll box, and the browser drops a scroll with the box it was on, so an update changes what’s in the box and the box stays on the page.
- An update that moves the review to the end of the conversation (#92) takes the person along, at the same line, if the review is across the middle of the view. Full screen, it moves once it closes, and they’re still in it. Otherwise what they read stays where it is. While the conversation follows its end, the end stays in view, not the line.

### Older revisions

The person can open any revision and read it with the comments made on it (the owner’s choice, 12 December 2026, over showing the comments alone). Two things are kept when a revision replaces another, and neither changes afterwards (`server/review-revisions.mjs`):

- **Its text,** in a file of its own, `reviews/<thread id>/<item id>.texts/<revision>` in the data folder, `0600` in folders made `0700`. It’s written under a temporary name, synced, renamed, and its folder synced, before the event that names it. One a crash leaves unnamed is written over when that revision comes again. One text is at most 200,000 characters, and there’s no cap on revisions, so 30 long ones are about 6 MB on the disk and nothing in memory.
- **Which revision it was,** in the item’s `past`: `{ revision, at, sha256, format, language, title, threads }`, with the title only when the next revision’s differs. `at` is when it came (the item’s `revisedAt` then), and null for one that came before this was kept. `threads` names the threads started on it with their first place, `{ id, line, … }`, so each is read on the words it was about while its line in the draft goes on with the text. It holds nothing else, so the comment journal (#2217) can drop it: a thread’s first line there says the same. A thread its author drops goes from it too, since the author may use its id again for a new one.

**Not in the item,** which goes to every page and into every snapshot. **Not in the blob store** either: it shares a file between everything with the same bytes, and nothing there is removed when a conversation is erased.

**Reading one:** `GET /api/threads/:id/items/:itemId/revisions/:n` answers whoever may read the item, hosted too, since who is asking is settled before any route. The path is built from ids the state holds and the revision the item names, never from the request; the text goes out as plain text, checked against its hash, and every miss is the same 404.

**When a text can’t be written** (a full disk), the revision is refused and the agent is told what to do next, so no revision’s text is lost without a word. Revisions replaced before this were never kept, and an app review has no text, since its app keeps its own versions.

**Erasing:** a thread’s folder goes with it, and only on evidence of it (`server/review-folders.mjs`). The folder is renamed `<thread id>.erased`, the thread is removed, and the folder goes once that is on the disk. A load or a Retry finishes one cut off between: the folder goes if its thread is gone, and gets its name back if the erase never reached the disk. Any other folder nothing names is kept, as a room’s asset is. A fresh start removes them all.

### Media

- **Images fit in both views** (#2222).
- **Comments on part of an image or a diagram.** A click marks a point and a drag a box, as on an app (#856), with arrow keys for the keyboard. The comment stays on the figure’s line and adds a region in the image’s own pixels, which the agent can use on its own file directly. A diagram’s region is in its drawing’s units, with the node labels under it when its sandbox can say. A region follows its line, and becomes outdated when the image file or diagram source changes. `review_block` takes the same region, so agents can point at a figure too. This changes the contract: today a region is only on an app review’s thread, in CSS px of its frame (`REGION`, `shared/review-regions.mjs`; `shared/catalog.mjs`), and `review_block` refuses one on a Markdown review. A figure’s region is in its own pixels, bounded by `MEDIA_REGION_PX` (16,384 px; [`architecture/review-media.md`](architecture/review-media.md)), and [`agent-apps.md`](agent-apps.md) (the review block) changes with it.
- **GIF, video and SVG, streamed, with no size cap of their own** (decision 4). Large videos and other large objects stream: the item’s file route (`/api/threads/:id/items/:id/files/:name`, which today answers with the whole file) gains HTTP range requests, Postbox copies an agent’s file into its store as a stream, never whole in memory (an agent on a remote host’s files stream over its link too, where today they cross inside the tool call as base64, `server/remote/host/broker-files.mjs`; see [`remote-hosts.md`](remote-hosts.md)), and the person’s page plays it while it loads. A transfer never blocks the person or an agent, and a stalled one is cut off by a deadline on its progress, not on its total time (#2064). The 5 MiB a file and 20 MiB a revision (`reviewImageBytes`, `reviewImagesBytes`) give way to the store’s own bound. Video and GIF play with controls (play, pause, seek, frame step) and no autoplay. A comment on a video or a GIF names a frame, its time and frame number, and may mark a point or box on it, as on an image. A comment on a long text object names a line, as on the draft. SVG is a boundary change: drawn in an `<img>` its scripts don’t run, but the same URL opened directly would run them on Postbox’s origin, against “Agent and app content is data” (`AGENTS.md`, “Security boundaries”). So an SVG is served with `Content-Security-Policy: sandbox` and `Content-Disposition: attachment`, and drawn only through `<img>`. Streaming, the frame anchor and SVG are each decided in [`architecture/security-boundaries.md`](architecture/security-boundaries.md) and a child of [`architecture.md`](architecture.md) before their code lands.
- **One file the block can’t take is refused alone.** The review shows, that file’s place shows its alt text and why, and the agent is told which file and why.

## Decisions

The person decided these on 10 December 2026. Each is recorded on its issue.

1. **Who settles an addressed thread** (#2216): the thread’s starter, an agent at its re-review or the person, and the person can settle any.
2. **How many comments a review holds** (#2217): no cap. Threads and comments page, at constant time a page, however many there are.
3. **The default verdict** (#2215): Comment, and Request changes only when chosen. A verdict stands on the revision it was sent on: the next one starts at Comment, so no comment approves text the person hasn’t.
4. **Media** (#2219, #2220): GIF, video and SVG, streamed so very large videos and objects load and play, with playback controls, and comments on a frame and on a line.
5. **Reading width in full screen** (#2218): the full width, with the column beside it.
6. **The column, and the panel’s width** (#2218, #2211): the comment column, folding inline below about 900 px, and a topic thread’s panel that starts at a third of the window, from 440 to 900 px.
7. **The answer after a verdict** (#2215): the block stays open, and each further send is an answer event that one turn of the author’s takes. On 11 December 2026 (#2233): the person’s resolve or reopen of a thread wakes no one. It rides the author’s next turn, whatever starts it, as an entry delivered then, never dropped or merged into anything else, and until the author has read it, its updates keep the person’s status. Their sends, comments and verdicts, still wake the author.
8. **Re-review wakes** (#2216): a Re-review entry when the author addresses a reviewer’s thread, revised or not, or revises its text, which one turn takes however many wait. Addressing without a revision was added on 11 December 2026, from the person’s report on #2216 that the author resolves comments without the reviewer being asked.
9. **What the log keeps of an outdated thread** (#2213, #2217): an excerpt, its lines and two on each side, up to 1,000 characters. Changed on 11 December 2026 (#2232): a line comment follows its line only where the diff keeps it, in place or moved with a block, never by its text alone; a quote keeps its rule, found once anywhere, else on the line its own became, else the nearest match within 20 lines.
10. **An approval’s wake** (#2216): every review keeps its wake, approvals included, as ruled on 13 November 2026. The cycle ends when the author has nothing left to revise or address.

## Tests that hold it

A fixture shared by the review specs, built on `tests/browser/review.mjs`: a scripted author and three reviewers that drive a review to 10 and to 30 revisions, with replies, resolves, a deleted paragraph, a moved paragraph, short and long quotes, an image and a diagram, in the conversation and in a topic thread. Each finding above becomes an assertion on it, failing on the code before its fix:
- the person’s box, caret, focus, view and scroll anchor across a revision, and across a burst of agents’ comments;
- every thread’s place after 30 revisions, with outdated ones in the log and none on the wrong text;
- the revision count after replies and resolves;
- re-review: one turn for a reviewer however many revisions land before it runs, none for a revision that touches none of its threads, and none for a reviewer after an author’s turn that neither revises nor addresses;
- the column’s and the log’s sizes at 135 threads, a 60-comment thread’s collapsed height, and a page of threads and of comments read in the same time at 100 and at 100,000;
- a video larger than the old 20 MiB that starts playing before it has loaded, and a comment on one of its frames;
- Lines and Preview filling the block, at 360, 1440 and 3370 px.

Page cost is held to the scaling bound for live paths (O(1) in room history, at most linear in threads shown): the column draws only the threads in view, and a collapsed thread draws three comments.

## Where this stands

- **Tracking:** #2221.
- **Done in #2222, not yet merged:** images fit in Lines, which also stops Lines clipping long lines (#2206); and a topic thread’s full screen gives its review the window’s width (#2207). `tests/browser/review-full-width.spec.mjs` failed on `818855457` and passes with both.
- **Decided:** the ten questions above, on 10 December 2026.
- **Next:** the stages below. Their architecture decisions are proposed in [`architecture/review-threads.md`](architecture/review-threads.md), for the paged thread store (decision 2), and [`architecture/review-media.md`](architecture/review-media.md), for streamed media (decision 4).

```mermaid
flowchart LR
  F["Stage 1, the fixture at 10 and 30 revisions: #2205"] --> S["Stage 2, stability: #2208, #2209, #2210, #2211, #2212"]
  F --> M["Stage 3, the thread model: #2214, #2213, #2215, #2216"]
  M --> R["Stage 4, the comment log and collapse #2217, then the column #2218"]
  S --> R
  M --> G["Stage 5, media #2219 and figure regions #2220"]
```

Stages 2 and 3 can run side by side: 2 is the page, 3 is the server and `shared/`. Stage 4 needs both. Stage 5 needs 3’s thread shape.
