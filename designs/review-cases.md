# Review comments: the case sheets for #2211 and #2217

**Status:** approved by the owner on 12 December 2026, after adversarial reviews of the design, the first draft and the corrected plan. Sheets 2 and 3 are as the owner chose the review’s UI the same day: a revision menu in its header, read-only older revisions with the finished comments started on them, bordered buttons, and one row of controls with nothing below it. #2232 to #2234 built that. Sheets 1 (#2251) and 2 (#2259) are built too. Each sheet is one pull request’s definition of done: its rows become tests that fail before the code exists. The reasons are in [`review-experience.md`](review-experience.md) and [`architecture/review-threads.md`](architecture/review-threads.md). Media has its own sheets, [`review-media-cases.md`](review-media-cases.md).

How to read a row: **From** says what decided it. *Ruling*: the owner. *Design*: one of the two docs. *Today*: how it works since stage 3 (#2232 to #2234), kept. *New*: filled in here. A row a test can’t hold as written is a defect in the sheet: fix it before the code. Whoever builds one reads [`intent.md`](intent.md) first and says in the pull request which of its rows the change follows or changes.

## The pull requests

```mermaid
flowchart LR
  P1["1. The panel’s width"]
  P2["2. One line each"] --> P2a["2a. What a review offers"] --> P3["3. What needs you, and Approve"] --> P4["4. Your place inside a comment"]
  P3 --> P6["6. An update sends changes"] --> P7["7. Comments move to the journal"] --> P8["8. Delete"] --> P9["9. Pages, no caps"]
  P5["5. The journal, unused"] --> P7
```

Each lands, passes and reverts alone, with two exceptions said in their pull requests: 7 writes a new data format, so it can’t be reverted once released, and 9 can’t be once a review has passed the old caps. 1 to 4 store nothing new. 1, 2 and 5 can be built side by side, and 4 beside 6.

## Every state against every action

“Starter” is whoever wrote a thread’s first comment. **Its revision** is the one it was started on. “Old text” is the line it was on, from the excerpt an outdated thread keeps, quoted over it and tagged “Its text changed”. “At its text” means on its quote or line, where the draft has it; otherwise on the line it had, or the last, with its old text.

| State | Shown in | Anyone replies | You: Resolve | You: Reopen | Author sends `resolved` | Starter (a reviewer) resolves | Starter reopens | Your or the starter’s Approve | A revision removes its text |
|---|---|---|---|---|---|---|---|---|---|
| **Open** | draft | stays open | resolved | no button | addressed; its own: resolved | resolved | no change | no change | outdated |
| **Addressed** | draft | stays addressed; the author’s, sent `open`: open. After its starter’s reply, the author’s next word there, or a revision, asks the starter again | resolved | open | no change | resolved | open | resolved, for what that person or agent started | outdated |
| **Resolved** | its revision; the draft while that’s the one on screen | open, at its text; the author’s, sent `resolved`: addressed, or resolved on its own | no button | open, at its text | no change | no change | open | no change | stays resolved |
| **Resolved, its text gone** | its revision | open, with its old text; the author’s, sent `resolved`: as it was, with the reply in it (*Ruling*, 13 December 2026) | no button | open, with its old text | no change | no change | open, with its old text | no change | no change |
| **Outdated** | its revision | open, with its old text; the author’s, sent `resolved`: as it was, with the reply in it (*Ruling*, 13 December 2026) | no button | no button | stays, and the author is told | refused: reply to reopen | refused: reply to reopen | no change | no change |
| **Open or addressed again, its text gone** | draft, on the line it had, with its old text | stays as it is | resolved | addressed only: open | as open | resolved | as addressed | as addressed | no change |
| **Deleted** (from 8) | its revision, one line | refused, a correction too | no button | no button | refused | refused | refused | no change | no change |

Further rules, each a test of its own:
- **The author’s own words change a status only as sent.** A reply sent with `open` on a thread someone else started reopens it; with `resolved`, it’s addressed and asks the starter.
- **The author’s old copy never reopens a thread.** `open` sent on its own resolved thread with no new comment changes nothing.
- **A correction changes no status,** in every state. After the review closes, only the person can still correct, and only if they dismissed it (today).
- **Closed is the review’s state, not its threads’.** While it’s closed, `review_block` is refused and no thread has buttons. An `update_block` opens the review again, with its threads as they were, only when its content changes (the owner, 12 December 2026); any other is written on it, closed.
- **An agent that has left the room:** its review’s threads have no buttons (today).

## 1. The panel’s width (#2211)

| # | When | Then | From |
|---|---|---|---|
| 1.1 | A thread opens and the person never chose a width | a third of the window, from 440 to 900 px; at 1440, 480; at 3370, 900 | Ruling |
| 1.2 | They chose a width | theirs, in every thread, also after a reload | Today |
| 1.3 | They double-click the handle | the width of 1.1 | New |
| 1.4 | They never chose, and resize the window | the panel follows the third | New |
| 1.5 | A third would leave the conversation under 640 px | the conversation keeps its 640 px, as today | Today |
| 1.6 | Work opens in the same pane | the same width, so switching doesn’t jump | New |
| 1.7 | A thread opens whose newest item is a review | at the review’s top | Design |
| 1.8 | It opens by a link to a message | at that message, as today | Today |
| 1.9 | A review in a thread waits on the person | the thread’s line in the conversation says so, and stops once they answer | Design |

## 2. One line each

A thread is one line until it’s opened, in the draft and on an older revision. The line is a row of the Work view’s kind: a chevron that turns, the whole row a target, a fill on hover. No server change.

| # | When | Then | From |
|---|---|---|---|
| 2.1 | A review shows | each thread in the draft is one line at its text: a chevron, who started it, its status, its quote, its first words, and “3 replies”. In a window under 700 px the quote and “Its text changed” are left out, so its first words have room, and are there once it’s opened | Ruling; New (the tag) |
| 2.2 | The person presses the line | the thread opens in place, under the line, with its buttons; pressed again, it closes | Ruling |
| 2.3 | It has 1 to 3 comments, opened | all show | Design |
| 2.4 | It has 4, or 50 | the first and the newest two, with “Show 1 more reply” or “Show 47 more replies” between | Design |
| 2.5 | They press that | the rest show, and focus goes to the first of them | Design; New (focus) |
| 2.6 | Agents comment, or a revision lands | what the person opened stays open and whole, and no comment on screen folds away, until a reload | New |
| 2.7 | They’ve opened a thread and have words selected in it, and a comment arrives | the words stay selected | New |
| 2.8 | A thread holds the person’s unsent draft, or an open box | it’s drawn open, and a press on its line doesn’t close it; the draft is never folded or counted | New |
| 2.9 | The person’s newest comment is among those folded | Edit is on it once the rest are shown | New |
| 2.10 | An agent resolves, or a revision lands, while a box is open | box, words, caret and focus stay | Today |
| 2.11 | The person adds a comment and sends it | it’s shown open until a reload | New |
| 2.12 | An opened thread’s buttons | Reply and Resolve, with borders, and Reopen at the row’s other end, only when it’s addressed or resolved; Cancel and a comment’s Edit stay underlined | Ruling |
| 2.13 | They press Resolve twice, however far apart, or hold Enter | that thread is resolved once, and nothing else is pressed | Today |
| 2.14 | A line has 40 threads | 40 lines under it, in the order they came, together as one list | New |
| 2.15 | By keyboard and screen reader | each line is a button that says who, the status, the place and whether it’s open | New |
| 2.16 | 375, 1440 and 2560 px, both themes, full screen, a panel | no line wraps or runs past the block; its first words end in “…” | Design |
| 2.17 | An app review, or a review from before stage 3 | the same | Design |

**Accepted:** a reload closes what was opened.

## 2a. What a review offers

Added on 12 December 2026, from the owner’s words: “Action buttons should only be active if it actually transitions state of the review component.” The states and their diagram are in [`review-experience.md`](review-experience.md), “What a review offers”. The same table holds for the person and for a reviewer’s `review_block`. “—” is refused by the server, dimmed on the page with the reason, and wakes no one.

| State | Comment, with words | Comment, no words | Approve, with words | Approve, no words | Request changes, with words | Request changes, no words |
|---|---|---|---|---|---|---|
| **Waiting** | Commented | — | Approved | Approved | Changes requested | —, but for a reviewer with a comment of its own open, from a revision before: Changes requested |
| **Commented** | Commented | — | Approved | Approved | Changes requested | —, but for a reviewer with a comment of its own open: Changes requested |
| **Approved** | Approved | — | Approved, taken as a comment | —, but for a reviewer’s that resolves addressed comments of its own | Changes requested | —, but for a reviewer with a comment of its own open: Changes requested |
| **Changes requested** | Changes requested | — | Approved | Approved | Changes requested, taken as a comment | — |
| **Closed** | refused | refused | refused | refused | refused | refused |

| # | When | Then | From |
|---|---|---|---|
| 2a.1 | A verdict stands | it’s dimmed, and says “You approved revision 3” by pointer and to a screen reader; the others work | Ruling |
| 2a.2 | The person sends a verdict | the choice is Comment again, and the controls say which verdict stands | Ruling |
| 2a.3 | Nothing typed or drafted, and no new Approve chosen | Submit is dimmed, and says what’s missing | Ruling |
| 2a.4 | They type the first word, or delete the last | Submit and the box’s own button follow at once, the block isn’t drawn again, and the caret stays | Ruling |
| 2a.5 | A send is on its way | Submit is dimmed until it lands. Refused, its words are a draft, its verdict chosen again and the reason shown, though the block was drawn again meanwhile. What’s shown as chosen is what Submit sends | Ruling |
| 2a.6 | A second tab sends the verdict chosen here | the choice is Comment, and every draft stays | Ruling |
| 2a.7 | A draft’s edit or a correction is empty, or as it was | its button is dimmed, and its key does nothing | Ruling |
| 2a.8 | By keyboard | the arrow keys go between the verdicts, the dimmed one too, and choose none | New |
| 2a.9 | A reviewer comments after its own verdict | the controls still say that verdict | Ruling |
| 2a.10 | The person presses a box’s own control while it’s open | the box has the focus, with its words and caret as they were | Ruling |
| 2a.11 | They open another box | what they typed is there when they open the first again: a reply, a comment, a correction | Ruling (#2259) |
| 2a.12 | The review’s agent is removed | no comment, verdict or Submit; drafts stay on screen, and Dismiss works | Ruling |
| 2a.13 | A reviewer names a thread in both `resolve` and `reopen` | it’s refused, and the thread named | Ruling |
| 2a.14 | They dismiss a review with unsent comments, and its agent opens it again | the comments are drafts still, after a reload too | Ruling |
| 2a.15 | The author updates an answered review, and its content is as it was: sent back unchanged, a title, a reply, a thread’s status | it’s written in place; every verdict stands, nobody is asked but a reviewer whose comment it addresses, and the author is told so | Ruling (“Yes, only changes”) |
| 2a.16 | The same on a dismissed or withdrawn review | it stays closed, and nobody is asked | Ruling |
| 2a.17 | Its content, files or app’s code change, in any state | the next revision: everyone’s verdict waits again, a closed review opens, and a reviewer whose comment was addressed meanwhile is asked. For an app’s new code, an open review at once, and a closed one at its author’s next update | Ruling; Today |
| 2a.18 | Any action that changes nothing already: the same resolve, an unchanged correction, a second withdraw or dismiss, a double press | as today, nothing happens twice | Today |

## 3. What needs you, and Approve

Finished threads are read on their own revision: #2232 and the pull request under it built the menu, the older revision’s text, and the draft without them. This sheet adds the way from the controls to what waits on the person, where a reopened thread is, and what Approve settles.

Server changes: Reopen, the person’s or its starter’s, on a resolved thread whose text is gone, the author’s old copy rule above, and the person’s Approve. Nothing new is stored on a thread.

| # | When | Then | From |
|---|---|---|---|
| 3.1 | 2 threads are open, and 2 of the person’s are addressed | the controls start with a button, “2 open, 2 of yours addressed”; only the parts that aren’t 0 | Ruling |
| 3.2 | Neither | no button | New |
| 3.3 | Others’ threads are addressed | they’re not counted there: their starters settle them | New |
| 3.4 | The person presses it | the app’s menu, under “Open” and “Yours, addressed”: a row a thread, who and where, then its first words; the person’s own first | New |
| 3.5 | They pick a row | that thread is opened, brought into view, with focus on its line; from another view or an older revision too, whose only control is this button | New |
| 3.6 | 150 threads are open | the menu scrolls within its height, and never covers its button | New |
| 3.7 | By keyboard | arrows, Enter and Escape, as every menu; Escape gives focus back to the button | Today |
| 3.8 | The person presses Resolve | its tag, its buttons and the count change at once, and it stays where it is, open | New |
| 3.9 | The next revision, or a reload | it’s off the draft, on its own revision; one started on the revision on screen stays in the draft, resolved, until the next | New |
| 3.10 | An agent resolves a thread, or a revision outdates it, with a box or an unsent draft of the person’s in it | it stays in the draft, open, at its text or with its old text, until they send, save or drop what they wrote | New |
| 3.11 | The same, with nothing of theirs in it | it leaves the draft, and the line they read there doesn’t move | Design |
| 3.12 | They press Reply on an older revision | the current draft is back, with that thread open in it and the box in focus | New |
| 3.13 | They press Reopen on an older revision | the same, without a box; it’s open, and counted in 3.1 | New |
| 3.14 | They write replies in three finished threads, and send | all three are open in the draft, and the view stays | New |
| 3.15 | The send is refused | nothing moves, the drafts stay, and the controls say why | Today |
| 3.16 | A reopened thread’s quote is in the draft exactly once | it’s on it | Design |
| 3.17 | It isn’t | it’s on the line it had, or the last, tagged “Its text changed”, with its old text quoted; that line isn’t marked as having a comment on it | Ruling |
| 3.18 | The person chooses Approve, with 4 of their threads addressed | the controls say “Approve also resolves your 4 addressed comments”, before they press Submit | New |
| 3.19 | They approve | those are resolved; their open ones, and anyone else’s, aren’t. One addressed after it waits for its own Resolve, since an approval that stands isn’t sent again (2a.1) | Ruling |
| 3.20 | They approve with comments in the same send | the new comments are open, and a thread of theirs they reply in stays addressed; 3.19 holds for the rest | New |
| 3.21 | A reviewer approves | its own addressed threads are resolved | Today |
| 3.22 | The review closes | no buttons and no 3.1; every thread stays where it was | New |
| 3.23 | A second tab | shows each change with no reload | New |
| 3.24 | An app review | the same; a part with no thread in the draft loses its “On …” heading, and a resolved region isn’t drawn on the app | New |
| 3.25 | Anything happens | nothing is drawn below the controls, and no news is shown: the revision’s number is in the header | Ruling |
| 3.26 | The 30-revision room, its reviewers settling | the review is under 5,000 px at 1440 in Preview (29,147 before) | New |
| 3.27 | 1,000 finished threads | none of them is drawn, or drawn again by an update; opening a revision draws only its own | New |
| 3.28 | The person opens the revision menu | each revision they answered says so, with their verdict | New (#2232) |
| 3.29 | They open an older revision of an app review, or one from before the review changed format | it says what isn’t shown, and why | New (#2232) |
| 3.30 | They choose Changes, and nothing changed, or the earlier text can’t be read | it says which | New (#2232) |
| 3.31 | They come back from an older revision to a box they were typing in | the caret is where it was, in focus | New (#2232) |
| 3.32 | A correction’s comment lost its text | its box names the line it had, not the one it’s drawn on | New (#2232) |
| 3.33 | A send is refused with a long reason, at 1440 px | the controls stay on one row | New (#2232) |
| 3.34 | The person presses Send now twice, then Stop | a resolve that rode with the stopped message is still heard | New (#2234) |
| 3.35 | A reviewer approves, and a revision landed since it last read the review | the approval is refused whole, and it’s told which revision to read: rows 3a.22 of [`review-state.md`](review-state.md), which replaced “it stands on the revision it read” | New (#2234, #2221) |
| 3.36 | A reviewer reopens its thread, by name or by a reply, and the author’s update comes from a copy read before | the thread stays open, and both the review’s event and the answer to the update name it | New (#2234) |
| 3.37 | A revision lands after a reviewer settled everything | it isn’t asked again for nothing | New (#2234) |
| 3.38 | The person types in one box, then opens another: a reply in another thread, a comment on a line, or Edit on another comment they sent | built with 2a.11 | New (#2259) |
| 3.39 | A thread they closed grows to 30 comments, and they open it | the first and the newest two, as one opened for the first time (2.3) | New (#2259) |
| 3.40 | An update lands between pressing the mouse down on a thread’s line or button and letting it up, the pointer still there | the press counts, wherever the update put that button; not if the button is gone, as Resolve is once its starter resolved the thread | New (#2259) |
| 3.41 | A comment on an app review has math or a diagram | it’s drawn, as in a draft’s comments | New (#2259) |

## 4. Your place inside a comment

| # | When | Then | From |
|---|---|---|---|
| 4.1 | The person reads reply 20 of 40 in an open thread, and agents reply in it, above it, or both | that reply doesn’t move, with the mouse on it or away | Ruling |
| 4.2 | The same on an older revision, while other threads finish | it doesn’t move | Ruling |
| 4.3 | The same, and a revision lands | it doesn’t move, if its thread stays where it was drawn | Ruling |
| 4.4 | The comment they read leaves the draft or is deleted | the nearest of what they saw beside it holds: the comment before it, else the line its thread was on, else the line after it. With nothing they saw left, that line comes to the top | New |
| 4.5 | They scroll by wheel, touch or keys meanwhile | all of it counts | Today |
| 4.6 | Full screen, and a thread’s panel, at 375 px too | the same | Ruling |
| 4.7 | The conversation’s loaded messages stop short of its newest, and a revision moves the review open full screen | full screen shows that revision and each one after it; closed, the line that says it moved is there, with the focus | New |
| 4.8 | An update lands in full screen | the item keeps its position and count for a screen reader | New |
| 4.9 | The mouse moves onto a button while the person has a comment box open, and an update lands between them | the button stays under the mouse; the box stays once the mouse leaves it | New |
| 4.10 | The window gets taller while they read, and an update lands after | what’s at the middle now doesn’t move | New |
| 4.11 | They press a control, as to open or close a thread, or delete their draft comment, by mouse or keyboard; and then an update lands | the control, or what was beside it, stays where it was as they pressed | New |
| 4.12 | A thread opens at its review’s top, and a comment redraws the review before its diagram has | it’s still at its top | New |
| 4.13 | The person scrolls, clicks or types as it opens | what they see stays where it is | New |
| 4.14 | The newest message shrinks at the end | it stays where it was while it lost less than half the view; more, and the end comes back | Today |
| 4.15 | They go on by keyboard: a reply opened and typed, or the focus on a button, and replies land above it | the box stays while it’s in sight, and the button until they move the mouse onto what they read, or scroll | New |
| 4.16 | They read their own draft comment, and replies land in its thread | it stays | New |
| 4.17 | They read the middle of a paragraph taller than the view, and something lands above | that row of it stays | New |
| 4.18 | The thread they read in is resolved or opened again, with a reply | the reply they read stays | New |
| 4.19 | The mouse is on a line’s number, or on one of two links that read the same, and something lands above | that line, or that link, stays | Today |
| 4.20 | Something over the page covers the middle, and an update lands | what they read under it stays | Today |
| 4.21 | A diagram below hasn’t come, full screen, and the page ends sooner for it | they’re back where they were once it has | New |
| 4.22 | They play a video full screen and change something in the review themself | it plays on, where it was | New |
| 4.23 | They open a field in a review, or type in one: at the end of the conversation, which they follow, or on the last line full screen | it shows whole, with its buttons, and goes on showing as messages, replies and revisions land | New |
| 4.24 | They followed the conversation’s end, opened a field in it, and send what they typed | it follows the end again, to the agent’s answer; not if they’ve scrolled since, and a saved or canceled draft moves nothing | New |
| 4.25 | They have words of the draft or of a comment selected, and a comment, a revision or a restart of Postbox lands | the same words stay selected, and in Preview their Comment button stays. Not if a revision changed those words, or changed text on both sides of words the draft has twice; nor a selection that begins or ends in a formula or a diagram | New |

“What they read” is by one rule, in [`architecture/reading-place.md`](architecture/reading-place.md): what a click is on its way to, then where they type, or the keyboard’s focus shows if a key is what they used last, what a link or a button took them to, what’s under the mouse, and what’s at the middle of the view. Each part of #2244 gets a test that needs it, or is gone.

## 5. The journal, unused

The module that keeps a review’s comments in one file, with no caller. [`architecture/review-threads.md`](architecture/review-threads.md) has each rule.

| # | When | Then | From |
|---|---|---|---|
| 5.1 | Random changes, crashed at random points and reopened, 1,000 rooms in the gate | the same threads, order and words as a plain list | Design |
| 5.2 | A torn last line | gone, and the next write works | Design |
| 5.3 | The event log’s sync fails with two comments queued, then Retry | each comment is whole or absent; none shows another’s words | New |
| 5.4 | The file can’t be written | that change is refused, and the next can work | Design |
| 5.5 | The file is cut short, missing, or from another day’s backup | what’s lost is counted, the rest reads, and new comments work | New |
| 5.6 | Two changes to one review at once | the second is decided on the first’s result | New |
| 5.7 | The first use after a restart, and a revision | no more than 256 KiB read, or 500 threads placed, between yields | Ruling |
| 5.8 | Any page after that | the same reads at 100 and at 100,000 threads | Ruling |
| 5.9 | A line comment finishes, and opens again after random revisions | where placing it at each revision would put it | Design |
| 5.10 | The person’s comment is sent again with the id it had | not added twice; one with a new id is | New |

## 6. An update sends changes

Built. The agents’ contract, on today’s storage: [`architecture/review-updates.md`](architecture/review-updates.md). An entry the author’s update can’t apply is left out and said in the answer, and the rest of the update stands. Tests are in `tests/review-updates*.test.mjs`, each named for its row.

| # | When | Then | From |
|---|---|---|---|
| 6.1 | The author’s update leaves a thread out | unchanged, its own included | Design |
| 6.2 | It sends a thread back whole, or as a page showed it (the first comment and the newest two), in any state | nothing is added, moved or reopened, and the answer says so | New |
| 6.3 | The same, plus one new comment; also from a copy read before others replied | only that comment is added, last | Design |
| 6.4 | It sends only “Done.”, and the thread already has one of its own | added once someone else has spoken since; before that it’s the same call again, and the answer says the words are there | Design |
| 6.5 | It sends one of its comments with a word changed | added as new; the old one stays | Today |
| 6.6 | It sends words under another’s name | left out, and the answer says so | Today |
| 6.7 | It uses a taken id with another place | that entry is left out: use a new id, or reply without a place. Not one sent `resolved`, which is never a new comment | New |
| 6.8 | It names a thread with neither a status nor a comment | that entry is left out, and the answer says so | New |
| 6.9 | It sends a status over one the person set, or a reviewer’s reopening, that it hasn’t read | that one stays, with the author’s words added, and the answer says so. Only the newest such change counts | Today |
| 6.10 | An update revises and replies at once | the text first, then the threads on the new text | Design |
| 6.11 | An agent on the older guide sends every thread whole | 6.2 and 6.3 | Design |
| 6.12 | A host’s daemon is older | it’s updated before its agent’s next turn, by its version. A turn still running on the older one sends threads whole, and nothing is lost | Design |
| 6.13 | The same update is sent twice | nothing is added, opened or asked again | New |
| 6.14 | Something is left out on a remote host | its agent is told at its next turn; of a wrong shape, in the call | New |
| 6.15 | An update carries last round’s replies along with the next’s, in threads settled since | those stay as they are, whatever status the replies carry | New |
| 6.16 | A name is “The person”, a bare handle, or missing; an id comes as `threadId`; `comments` is empty | it’s read as meant, and nobody’s words change hands: words with no name that may be another’s are left out, and the answer says so | New |
| 6.17 | A new comment is on a line past the end, on a quote that isn’t there, on half a selection, or under a region’s taken name | it’s left out, and the review still takes everyone else’s | New |
| 6.18 | An id nobody has is sent `resolved`, or with no place | it’s left out as a mistyped one, not started as a comment | New |
| 6.19 | A thread is full, or the review is | only the entry that doesn’t fit is left out; one that resolves makes room for the next | New |
| 6.20 | Two entries name one thread | the second is decided on what the first left | New |
| 6.21 | An entry has no id, isn’t an object, or `threads` isn’t a list | it’s named by its position, and the rest applies | New |
| 6.22 | Entries come to a closed review | written in place, it stays closed, and nobody is asked | Ruling |
| 6.23 | An update is `{ id, threads }` alone | its entries are applied in place, whatever the review’s state, and it’s never a revision | Ruling |
| 6.24 | An app review with a marked region becomes a text, or a text an app | it’s a revision, every comment is outdated, and the review takes comments | New |
| 6.25 | A comment is opened again after its review changed format | it’s drawn above the draft, with where it was and its old text | New |
| 6.26 | `{ id, threads }` comes to a review that isn’t on its app’s newest code: one that’s closed, or in another conversation than the app, or from before its code was recorded | no revision, and the answer says to send the whole block to ask about the new code. Any other open review had that code as its next revision already | New |

## 7. Comments move to the journal

Built: [`architecture/review-move.md`](architecture/review-move.md). Nothing anyone sees changes. Every row of 1 to 4 and 6 passes unchanged, with today’s caps. Rows 7.24 to 7.48 came from its low-level design, approved on 12 December 2026 with the words of 7.6, 7.12, 7.16 and 7.17 as they are here, and 7.49 to 7.52 from its review.

| # | When | Then | From |
|---|---|---|---|
| 7.1 | A room from before opens | its reviews show as they did, and each moves on its first write or in the background | Design |
| 7.2 | A crash in the middle of a move | the old shape is whole, and it starts again | Design |
| 7.3 | A restart after a move | nothing of the old shape is back | New |
| 7.4 | Postbox is killed just after a comment is stored | its author still hears it, or the comment isn’t there | New |
| 7.5 | The author’s turn takes the person’s first send while the second is being stored | the second stands, unread, and the author hears it next | New |
| 7.6 | A review is withdrawn, then updated with changed content | its open threads are back in the draft. Any other update leaves it closed | Ruling |
| 7.7 | A stopped or capped reviewer’s re-review, after the move | asked again at the next update | Today |
| 7.8 | The move is held behind a commit | every reader sees the old shape whole or the new: the ones in `tests/store-held-guard.test.mjs`, the page, and a host’s snapshot | Today |
| 7.9 | A thread finishes | its text then is recorded, and it’s found under the revision it was started on | Ruling |
| 7.10 | The conversation, or its topic thread, is erased, also with a change under way or a crash midway | the review’s files are gone | Design |
| 7.11 | An older Postbox opens the folder | it refuses, naming the version to run | Design |
| 7.12 | 1,000 finished threads | the review’s part of the state and its snapshot is the same size as with none | Design |
| 7.13 | A review with more than 20 open threads, or an older revision with more, is opened | the first 20 draw at once, and the rest with “Loading comments” until they’re in; a failure says so, with a retry | New |
| 7.14 | A thread resolved at revision 5 is reopened at 9, its line kept by every revision between | back on its line; if one changed it, with its old text | Design |
| 7.15 | The page reloads after a send landed, before it drew it | no sent comment is a draft again, and an unsent one still is | New |
| 7.16 | The author is refused over an unread answer | it’s given every comment of every send it hasn’t read, in order | Today |
| 7.17 | An author on a remote host revises with the laptop away | as today. `read_message` there gives the first page, and says the rest needs Postbox | Today |
| 7.18 | A review with verdicts on older revisions moves | the revision menu shows them as before, the person’s too | New (#2257) |
| 7.19 | A change revises, and finishes a thread | the excerpt is from the place the revision gave it | New (#2257) |
| 7.20 | A finished thread is read on its revision | it’s on its place there, not its last one | Ruling |
| 7.21 | A comment is stored, and telling its sender fails | the sender isn’t told it was refused | New (#2257) |
| 7.22 | A review’s file can’t be read, or is cut while Postbox runs | that review says so in plain words, and every other one works | New (#2257) |
| 7.23 | A revision that comes forward in the conversation | its counts, content and place in the conversation change in one event | Design |
| 7.24 | A draft kept from before the upgrade, or a tab that sends no comment ids | every comment of the send is stored | Design |
| 7.25 | A send lands, its answer is lost, and the person edits a comment of it | the edited words stay a draft, and are sent as a new comment | Design |
| 7.26 | A review has up to 20 threads in its draft, and finished ones elsewhere | it draws with no request, and nothing pops in, until the person opens an older revision or a thread with more than 3 comments | Design |
| 7.27 | Comments are loading, or didn’t load | the controls’ counts, and what Approve says it resolves, are right | Design |
| 7.28 | A 50-comment thread is opened before its comments are in | “Show 47 more replies”, before and after; no Edit until they’re in | Design |
| 7.29 | A revision landed while the conversation was closed, and the load fails | no comment is drawn on a line it isn’t on | Design |
| 7.30 | Stop, while the agent’s `update_block` or `review_block` waits its turn, or a refusal reads an answer | nothing of it lands, and no words are marked read | Design |
| 7.31 | The review’s agent is removed while the person’s send is being stored | the send is refused, and stays a draft | Design |
| 7.32 | A re-review waits across the upgrade, on a review not moved yet | its reviewer gets it | Design |
| 7.33 | A review’s file can’t be read, and an answer is unread | its agent can still withdraw it; the person can dismiss it | Design |
| 7.34 | Postbox stops in the middle of the pass | it stops after the review it’s on, and the next start goes on | Design |
| 7.35 | One unread answer in two sends, one from before the move | both are given, in order | Design |
| 7.36 | A conversation, a last agent, a persona in two conversations or a project is deleted, and one review folder can’t be set aside | nothing is deleted or stopped, and it says so | Design |
| 7.37 | The pass reaches a review the person is reading, or typing in | nothing moves, and no words or focus are lost | Design |
| 7.38 | A text review’s comment has no line, and the text changes; or it’s resolved, the text changes, and it’s reopened | it’s as it was, with no “Its text changed” | Design |
| 7.39 | The person resolves a thread started on an older revision, in a review the page hasn’t whole; or an agent does while they type in it | it stays where it is, as 3.8 and 3.10 say | Design |
| 7.40 | An agent is stopped before it heard a review, on a review not moved yet that has an answer | no comment is there twice | Design |
| 7.41 | The log fails with a comment and its wake held behind another write, then Retry | both are there, or neither | Design |
| 7.42 | A resolved thread whose text went is reopened, on a page that never had its old text | its old text is quoted, with “Its text changed” | Design |
| 7.43 | More than 20 comments land in one event | all are there, with no request | Design |
| 7.44 | The person presses anything in a review that was redrawn since the page loaded | the page doesn’t move | Design |
| 7.45 | The route’s answer comes after events that landed since it was asked | nothing of them is lost, and it isn’t asked again | Design |
| 7.46 | An agent’s review is taken, and the chain’s cap stops its wake | it’s kept as unheard, and can be sent again | Design |
| 7.47 | They follow the end of the conversation, and the rest of a review’s comments come in | it still follows the end, and their next turn of the wheel moves the view by its own amount | Design |
| 7.48 | “Show 47 more replies” is pressed before they’re here | focus goes to “Loading comments”, then to the first of them as they come | Design |
| 7.49 | The disk is full as this version first opens the folder, so it can’t say which data format it now holds | Postbox doesn’t start, and says why and what to do; nothing moved, so the older version still opens it with every comment | New |
| 7.50 | The first change of a review from before is a revision, and all its comments have finished | the revision is in its file too: each comment is about the text it was on, and says so once that’s gone, opened again or not | New |
| 7.51 | A finished comment from an older revision, whose words aren’t on the page, is opened again by a reply | its line says whose it is and its words, with nothing pressed: opened again last, it’s on the item’s first page with its first comment (since sheet 9; before, “Loading comments” first) | New |
| 7.52 | Retry, or a restart, while an Edit box is open on a comment that’s no longer on the page | the review is drawn, the box keeps what was typed, and “Try again” is there if the rest doesn’t load | New |

**Accepted:** a short quote that appears more than once can reopen with its old text, where today it would find its words again.

## 8. Delete

| # | When | Then | From |
|---|---|---|---|
| 8.1 | `delete: true` on a thread it started, in any state | gone from the draft; its place on its revision says “Deleted by author at revision 7, with 3 comments from critic and 1 from you” | Ruling |
| 8.2 | The same, with words from the person it hasn’t read | deleted; the author still hears those words at its next turn | Ruling; New |
| 8.3 | The same, with an unsent reply of the person’s in it | the reply stays a draft, saying the thread was deleted, with “Post as a new comment” and “Discard” | Design; New |
| 8.4 | The person sends with such a reply, or the delete lands during the send | everything else is sent, and that reply stays a draft as in 8.3 | New |
| 8.5 | `delete: true` on someone else’s thread | that entry is left out, and the answer says so | Ruling |
| 8.6 | It deletes a thread twice, or sends back a copy of a deleted one | nothing changes | New |
| 8.7 | An agent replies in a deleted thread, or an update reuses its id | refused, or that entry left out, saying who deleted it and to start a new one | Design |
| 8.8 | A remote host’s author deletes with the laptop away | applied in order on return | Design |

**Accepted:** a deleted thread’s words stay on the disk until the conversation is erased, and that line says so.

## 9. Pages, and no caps

Built, 17 December 2026: [`architecture/review-threads.md`](architecture/review-threads.md), “Pages”. Tests are named for their rows, in `tests/review-paged.test.mjs`, `tests/review-parts.test.mjs` and `tests/browser/review-pages.spec.mjs`. The owner ruled the same day that a send in parts wakes its agents once, at its last part, and that one that stops partway goes on when the review is opened again, or reaches its agents as it stands after 10 minutes. The draft comes 50 threads a page, not 20: a draft past 20 open threads drew in one more request rather than several, as one did when the review came whole.

| # | When | Then | From |
|---|---|---|---|
| 9.1 | 20 open threads or fewer | the review draws with no extra request | Design |
| 9.2 | “Show 57 more replies”, or the end of an older revision’s threads | the next 50, then the button again with what’s left | Design |
| 9.3 | The link is slow, or fails | the button says it’s loading, then that it failed, with a retry; what’s drawn stays | New |
| 9.4 | Threads finish, reopen or go while the person pages | each is drawn once, where it is now | Design |
| 9.5 | The 51st comment in a thread, the 201st open thread, the 1,001st thread | taken | Ruling |
| 9.6 | The person sends 1,000 comments | all are stored; the author’s one turn gets up to 50 of them, within 16,000 characters, and how to read on, the same length however many parts; the verdict counts once, with the last | New |
| 9.7 | The tab closes during that send, and the person writes or deletes comments before it goes on | each part arrived whole or not at all; what didn’t is still a draft, and goes on numbered from the parts that landed; none is lost, and sending again adds none twice | New |
| 9.8 | A draft of 1,000 comments, and a reload | all are there | New |
| 9.9 | An agent reads a long review | a page, and how to read the next | Design |
| 9.10 | A cursor is nonsense, or from another review | refused, with nothing read | Design |
| 9.11 | An older revision with more than 50 finished threads is opened | the first 50, then the rest as the person asks | New |
| 9.12 | A host with the laptop away reads past the first page | the first page, saying the rest needs the link | Design |

## Rows of intent.md this changes

Each lands with the pull request named, and the owner sees the new words first.

| Row of [`intent.md`](intent.md) | Change | In |
|---|---|---|
| “The right pane holds the conversation’s side views” | its starting width | 1 |
| “Postbox keeps its data in a log of events” | a review’s comments have a file of their own | 7 |
| “When you act in a block, the agent gets one event” | a long review’s event carries up to 50 comments and how to read the rest | 9 |
