# The review experience: what breaks over many revisions, and the overhaul

**Status:** draft 1, 10 December 2026. Proposed, for the person’s review. Tracked in #2221, with an issue for each finding. Nothing in “The overhaul” is built yet. Two defects found here are fixed on the branch `fix/review-full-width` (“Where this stands”). When a part lands, [`agent-apps.md`](agent-apps.md) (the review block) and [`intent.md`](intent.md) (“Dynamic UI”, “Layout”) change in the same pull request.

## Why

The review block is where agents hold each other to the definition of done and where the person comes back to read the record ([`intent.md`](intent.md), “Purpose”). Real reviews run long: the person reports a median of about 10 revisions per review and a 90th percentile of about 30, with several agents commenting at once. The block was built and tested for about three. Every review spec drives at most four revisions, and most stop at two (`tests/browser/review*.spec.mjs`, counted on `818855457`).

To see what happens past that, a scripted room was run on 10 December 2026 against v5.20.1 (`818855457`): a mock author and five mock reviewers on a 140-line Markdown draft with images, a table, code and a Mermaid diagram, driven to 31 content revisions and 135 threads. The person’s part was played in Chromium at 1440, 1600, 1920, 2560 and 3370 px wide, in the conversation and in a topic thread’s panel. The numbers below come from that run. Each one becomes a browser spec in “Tests that hold it”, so it can be measured again.

## What was found

### Reading the draft

| Finding | Measured |
|---|---|
| Lines clips long lines and wide images. An image there sits outside `.md`, so `max-width: 100%` never applied, and the `44px 1fr` grid track widened to the image. | A 1,600 px image made every line run 1,668 px in a 361 px panel, and 3,068 px in a 2,102 px review. **Fixed** on `fix/review-full-width`. |
| A topic thread’s full screen kept its review at the message column. | 712 px on a 3,370 px screen. **Fixed** on `fix/review-full-width`. |
| A topic thread’s panel is 440 px whatever the screen, and opens at its end. | The review got 363 px beside a 2,682 px main pane holding one message. It opened 973 px past the review’s top. |
| Full screen has no reading width. | At 3,370 px a line of Preview runs about 3,300 px. |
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
| A thread whose text is gone is never set aside. On the server it “stays on its line, as a line comment” and drops its quote (`follow`, `server/review-comments.mjs`), so it sits on whatever text is there now. A quote moves to the nearest match anywhere. | A comment on “width” in a deleted paragraph moved to “width” in another one; quotes like “22:” and “the” landed on unrelated lines. |
| The server and the page each place a thread after a revision, by different methods (`follow` and `followLines`), so they can disagree. | Read in code; not yet seen to disagree. |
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

- “Your draft stays, the notice never takes focus” ([`intent.md`](intent.md), “Dynamic UI”): a revision closes the box and takes focus.
- A notice “never moves a button under the pointer” ([`developing.md`](developing.md), “Design habits”): the open box jumps while the person types.
- “Nothing fails silently” ([`intent.md`](intent.md), “Dynamic UI”): comments move to the wrong text with no sign, and a thread’s 51st comment is refused unseen.
- “Blocks show current state” ([`rooms-at-scale.md`](rooms-at-scale.md), “What the person decided”): reviewer verdicts stay pinned to old revisions, and resolved threads outweigh the draft.
- “A review’s Preview uses the block’s full content width” ([`intent.md`](intent.md), “Layout”): Lines didn’t, and a thread’s panel and full screen didn’t.
- “Function first” ([`intent.md`](intent.md)): video, SVG and large GIFs are refused with no risk named.

## The overhaul

One idea runs through it: **the draft is the page, and comments sit beside it, never in it.** Everything else follows from treating a thread as a record with a place, a state and a history.

```mermaid
flowchart LR
  subgraph Review[The review block]
    direction LR
    D[Draft: Preview or Lines, full width] -- highlight and connector --> R[Comment rail: open threads beside their text]
    R --> L[Comment log: resolved, outdated, earlier revisions]
  end
  P[The person] -- select text, click a line, or mark a figure --> D
  P -- reply, resolve, reopen --> R
  A[Agents] -- review_block, update_block --> R
```

### Layout: a comment rail beside the draft

- The draft takes the block’s width, minus a rail of about 360 px on the right. Each open thread’s card sits in the rail level with its text; its text is highlighted and a thin line joins the two. Cards that would overlap stack downward. The card you’re in is pulled level with its text, and the others move around it, never it.
- Below a block width of about 900 px (a topic thread’s panel, a narrow window), the rail folds into the draft as today’s inline cards, each collapsed to one line until opened.
- Preview and Lines use the same rail, so text flows the same way in both, and both fill the width.
- Full screen keeps the rail, and caps the draft at a reading width (about 100 characters) only in Preview, centered with the rail beside it. Lines stays full width, since code and diffs want it.
- A topic thread opens at its review’s top, and its panel starts at a third of the window, from 440 px to 900 px. Its line in the conversation says when a review there waits on the person.

### Threads: states, collapse and the comment log

```mermaid
stateDiagram-v2
  [*] --> Open: a comment
  Open --> Addressed: the author resolves it
  Addressed --> Resolved: its starter agrees, or the person does
  Addressed --> Open: its starter or the person reopens it
  Open --> Outdated: its text is gone after a revision
  Addressed --> Outdated: its text is gone after a revision
  Resolved --> [*]
  Outdated --> [*]
```

- **Addressed is new.** When the author resolves a thread someone else started, it becomes addressed, not resolved. The thread’s starter settles it: a reviewer agent when it re-reviews (“Re-review”, below), or the person with one click. Nothing waits on that: the author goes on working, and an addressed thread counts as done for the author’s own progress.
- **Outdated is new.** After a revision, a thread whose quote or line text is gone becomes outdated. It keeps its quote and the revision it was made on, and is never moved onto other text. One placement method, in `shared/`, used by the server and the page alike, so they can’t disagree. A quote moves only to an exact match within a few lines of where it was; anything else is outdated.
- **Resolved and outdated threads leave the rail** for the comment log: a list under the draft, grouped by revision, newest first, each entry one line until opened. A count on the block’s bar says how many are there. Opening one from the log shows it with its text as it was (its revision’s lines).
- **Long threads collapse.** A thread shows its first comment and its newest two, with “Show N more replies” between, which expands in place and stays expanded. The 50-comment limit becomes a fold, not a refusal: past it, the oldest replies after the first are kept in the log’s copy of the thread, so the discussion never stops. The block’s byte budget (`REVIEW_THREADS_BYTES`) still bounds the whole.

### The person takes part like any reviewer

- Every thread has Reply, and the person can resolve, reopen and mark addressed threads resolved.
- A reply and a new comment are drafts until sent, as today, and render as Markdown while drafts.
- Answering doesn’t end the person’s part. After a verdict the block stays open for more comments; the verdict stands, shown with its revision, until the person changes it. Only Dismiss closes it.
- A send of comments alone (no new verdict) is allowed, as GitHub’s “Add single comment”.

### Re-review

```mermaid
sequenceDiagram
  participant C as @critic
  participant A as @author
  participant P as Postbox
  C->>P: review_block, request_changes, 3 comments
  P->>A: review event
  A->>P: update_block: revised, 3 threads resolved
  P->>P: the 3 threads become addressed; critic’s verdict is stale
  P->>C: one re-review event: the revision, its diff on critic’s lines, the 3 threads
  C->>P: review_block: approve, threads resolved
```

- A reviewer that asked for changes, or whose threads were addressed, gets one re-review event per revision that touches them: the new revision, the diff over the lines its threads were on, and those threads. Not one per thread, and none for a revision that touched none of them, so re-review costs a turn only when there’s something to re-read ([`developing.md`](developing.md), “Design habits”: no waiting, no wasted tokens).
- Its verdict shows as “on v3, stale” until it answers. The bar shows each reviewer’s newest verdict and the revision it’s on.
- The person is never woken for re-review. Their addressed threads show as such in the rail, and they can resolve or reopen them when they read.

### Revisions don’t move the person

- Only a change to the content (or its files) counts as a revision. Replies, resolves and reopens don’t. One count everywhere, written “revision N” in the header, the receipt and the bar.
- When a revision lands, the view stays as the person left it (Preview stays Preview), and the draft keeps its scroll anchor: the paragraph at the top of the view stays there. A notice under the buttons says “Revision 5 arrived · Show changes”, and Show changes opens the diff from the first revision the person saw, as now ([`intent.md`](intent.md), “Dynamic UI”).
- An open comment box survives a revision: it stays open with its text, caret and focus, on its quote if the quote is still there, or with a note that its text changed if not.
- Agents’ comments land in the rail without moving the card the person is in, or the paragraph they’re reading.

### Media

- **Images fit in both views** (done on `fix/review-full-width`).
- **Comments on part of an image or a diagram.** A click marks a point and a drag a box, as on an app (#856), with arrow keys for the keyboard. The comment stays on the figure’s line and adds a region in the image’s own pixels, which the agent can use on its own file directly. A diagram’s region is in its drawing’s units, with the node labels under it when its sandbox can say. A region follows its line, and becomes outdated when the image file or diagram source changes. `review_block` takes the same region, so agents can point at a figure too.
- **More formats, each with its risk named.** GIF up to 20 MiB, within the review’s total. Video (MP4, WebM) shown with controls and no autoplay, from the item’s route as images are. SVG drawn as an image, where its scripts don’t run. Each needs a check in the security review ([`architecture/security-boundaries.md`](architecture/security-boundaries.md)), since these files come from an agent’s folder.
- **One file the block can’t take is refused alone.** The review shows, that file’s place shows its alt text and why, and the agent is told which file and why.

## Decisions for the person

Each is on its issue, labeled `needs decision`.

1. **Who settles an addressed thread** (#2216). Proposed: the thread’s starter (an agent at its re-review, or the person), with the person able to settle any. The alternative is to let the author resolve outright, as now, and only notify the starter.
2. **The 50-comment limit** (#2217). Proposed: fold, never refuse, bounded by the byte budget. The alternative keeps the limit and shows the person that a thread is full.
3. **The default verdict** (#2215). Proposed: Comment, and Request changes only when chosen.
4. **Video and SVG** (#2219). Proposed: both, as above, after the security review. Either can wait while large GIFs go first.
5. **Reading width in full screen Preview** (#2218). Proposed: about 100 characters with the rail beside it. The alternative is the full width.

## Tests that hold it

A fixture shared by the review specs, built on `tests/browser/review.mjs`: a scripted author and three reviewers that drive a review to 10 and to 30 revisions, with replies, resolves, a deleted paragraph, a moved paragraph, short and long quotes, an image and a diagram, in the conversation and in a topic thread. Each finding above becomes an assertion on it, failing on the code before its fix:
- the person’s box, caret, focus, view and scroll anchor across a revision, and across a burst of agents’ comments;
- every thread’s place after 30 revisions, with outdated ones in the log and none on the wrong text;
- the revision count after replies and resolves;
- re-review events: one per reviewer per revision that touches it, and none otherwise;
- the rail’s and the log’s sizes at 135 threads, and a 60-comment thread’s collapsed height;
- Lines and Preview filling the block, at 360, 1440 and 3370 px.

Page cost is held to the scaling bound for live paths (O(1) in room history, at most linear in threads shown): the rail draws only the threads in view, and a collapsed thread draws three comments.

## Where this stands

- **Tracking:** #2221.
- **Done, on `fix/review-full-width`, not yet merged:** images fit in Lines, which also stops Lines clipping long lines (#2206); and a topic thread’s full screen gives its review the window’s width (#2207). `tests/browser/review-full-width.spec.mjs` failed on `818855457` and passes with both.
- **Next:** the person’s decisions above, each on its issue with `needs decision`, then the stages below.

```mermaid
flowchart LR
  F["1. The 10 and 30 revision fixture: #2205"] --> S["2. Stability: #2208, #2209, #2210, #2211, #2212"]
  F --> M["3. Thread model: #2214, #2213, #2215, #2216"]
  M --> R["4. Comment log and collapse #2217, then the rail #2218"]
  S --> R
  M --> G["5. Media: #2219, figure regions #2220"]
```

Stages 2 and 3 can run side by side: 2 is the page, 3 is the server and `shared/`. Stage 4 needs both. Stage 5 needs 3’s thread shape.
