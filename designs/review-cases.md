# Review comments: the case sheets for #2211 and #2217

**Status:** approved by the owner on 12 December 2026, after adversarial reviews of the design, the first draft and the corrected plan; the rows marked as waiting on the UI aren’t final. Nothing here is built. Each sheet is one pull request’s definition of done: its rows become tests that fail before the code exists. The reasons are in [`review-experience.md`](review-experience.md) and [`architecture/review-threads.md`](architecture/review-threads.md). Media has its own sheets, [`review-media-cases.md`](review-media-cases.md).

How to read a row: **From** says what decided it. *Ruling*: the owner. *Design*: one of the two docs. *Today*: how it works after stage 3 (#2232 to #2234), kept. *New*: filled in here. A row a test can’t hold as written is a defect in the sheet: fix it before the code. Whoever builds one reads [`intent.md`](intent.md) first and says in the pull request which of its rows the change follows or changes.

## The pull requests

```mermaid
flowchart LR
  P1["1. The panel’s width"]
  P2["2. One line each"] --> P3["3. The comment log"] --> P4["4. Your place inside a comment"]
  P3 --> P6["6. An update sends changes"] --> P7["7. Comments move to the journal"] --> P8["8. Delete"] --> P9["9. Pages, no caps"]
  P5["5. The journal, unused"] --> P7
```

Each lands, passes and reverts alone, with two exceptions said in their pull requests: 7 writes a new data format, so it can’t be reverted once released, and 9 can’t be once a review has passed the old caps. 1 to 4 store nothing new. 1, 2 and 5 can be built side by side, and 4 beside 6.

## Every state against every action

“Starter” is whoever wrote a thread’s first comment. “Old text” is the excerpt an outdated thread keeps. A cell in **bold** is new in 3; the rest is how stage 3 works. “With its old text” means above the bar, unless its quote is in the draft exactly once: then it’s back on it.

| State | Shown in | Anyone replies | You: Resolve | You: Reopen | Author sends `resolved` | Starter (a reviewer) resolves | Starter reopens | Your or the starter’s Approve | A revision removes its text |
|---|---|---|---|---|---|---|---|---|---|
| **Open** | draft | stays open | resolved | no button | addressed; its own: resolved | resolved | no change | no change | outdated |
| **Addressed** | draft | stays addressed | resolved | open | no change | resolved | open | resolved, for what that person or agent started | outdated |
| **Resolved** | **log** | open, at its text | no button | open, at its text | no change | no change | open | no change | stays resolved |
| **Resolved, its text gone** | **log** | open, with its old text | no button | **open, with its old text** | no change | **no change** | **open, with its old text** | no change | no change |
| **Outdated** | **log** | open, with its old text | no button | no button | stays, and the author is told | refused: reply to reopen | refused: reply to reopen | no change | no change |
| **Open or addressed again, its text gone** | draft, above the bar, with its old text | stays as it is | resolved | addressed only: open | as open | resolved | as addressed | as addressed | no change |
| **Deleted** (from 8) | log, one line | refused, a correction too | no button | no button | refused | refused | refused | no change | no change |

Further rules, each a test of its own:
- **The author’s own words change a status only as sent.** A reply sent with `open` on a thread someone else started reopens it; with `resolved`, it’s addressed and asks the starter.
- **The author’s old copy never reopens a thread.** `open` sent on its own resolved thread with no new comment changes nothing. (Today it reopens.)
- **A correction changes no status,** in every state. After the review closes, only the person can still correct, and only if they dismissed it (today).
- **Closed is the review’s state, not its threads’.** While it’s closed, `review_block` is refused and no thread has buttons. Any `update_block` opens the review again, with its threads as they were (today).
- **An agent that has left the room:** its review’s threads have no buttons (today).

**Waiting on the owner’s choice of UI (12 December 2026).** Where finished threads are reached, the look of a thread’s line and its buttons, and the notice of a new revision are being designed as one, with the app’s own components. The owner’s rules for it: a revision drop-down, not a footer; buttons that look like buttons; and a block ends with its bottom controls, with nothing below them. Until then “log” in the table and sheets means “where finished threads are reached”, and the rows of 2 and 3 that say where something sits or looks aren’t final. What each action does is.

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

A thread in the draft is one line until it’s opened. No server change.

| # | When | Then | From |
|---|---|---|---|
| 2.1 | A review shows | each thread in the draft is one line at its text: status, who started it, its first words, and “3 replies” | Ruling |
| 2.2 | The person presses the line | the thread opens in place, with its buttons; pressed again, it closes | Ruling |
| 2.3 | It has 1 to 3 comments, opened | all show | Design |
| 2.4 | It has 4, or 50 | the first and the newest two, with “Show 1 more reply” or “Show 47 more replies” between | Design |
| 2.5 | They press that | the rest show, and focus goes to the first of them | Design; New (focus) |
| 2.6 | Agents comment, or a revision lands | what the person opened stays open and whole, and no comment on screen folds away, until a reload | New |
| 2.7 | They’ve opened a thread and have words selected in it, and a comment arrives | the words stay selected | New |
| 2.8 | A thread holds the person’s unsent draft, or an open box | it’s drawn open, and the draft is never folded or counted | New |
| 2.9 | The person’s newest comment is among those folded | Edit is on it once the rest are shown | New |
| 2.10 | An agent resolves, or a revision lands, while a box is open | box, words, caret and focus stay | Today |
| 2.11 | The person adds a comment and sends it | it’s shown open until a reload | New |
| 2.12 | They press Reply, Resolve or a line’s number | as today, on the line and in the open thread | Today |
| 2.13 | Another line has 40 threads | 40 lines under it, in the order they came | New |
| 2.14 | By keyboard and screen reader | each line is a button that says who, the status, the place and whether it’s open | New |
| 2.15 | 375, 1440 and 2560 px, both themes, full screen, a panel | no line is cut mid-word or overflows; long words end in “…” | Design |
| 2.16 | An app review, or a review from before stage 3 | the same | Design |

**Accepted:** a reload closes what was opened.

## 3. The comment log

Server changes: Reopen on a resolved thread whose text is gone, the author’s old copy rule above, and the person’s Approve. The threads stay in the block, and nothing new is stored on them.

| # | When | Then | From |
|---|---|---|---|
| 3.1 | A review has resolved or outdated threads | they’re reached from the block’s own controls, with their count; nothing is drawn below the bar | Ruling; place waiting |
| 3.2 | The person opens it | one line each, the threads in the order of the block, newest last: as 2.1, with the place and the status | New |
| 3.3 | They open an entry | as 2.3 to 2.5; one whose text is gone shows its old text first | Design |
| 3.4 | It’s closed | its entries aren’t drawn at all | New |
| 3.5 | The person presses Resolve on a thread | only its tag and buttons change; it stays where it is, open, until the next revision or a reload | New |
| 3.6 | They double-click Resolve, or hold Enter | that one thread is resolved, and no other is touched | Today |
| 3.7 | An agent resolves a thread, or a revision outdates it, with a box or an unsent draft of the person’s in it | it isn’t in the log: it’s drawn open where its text is, or above the bar if its text is gone, until they send, save or drop what they wrote | New |
| 3.8 | The same, with nothing of theirs in it | it goes to the log, and the line they read in the draft doesn’t move | Design |
| 3.9 | They reply in a log entry, not sent yet | 3.7 | New |
| 3.10 | They send replies in three log entries | all three are back in the draft, and the view stays | New |
| 3.11 | The send is refused | nothing moves, the drafts stay, and the bar says why | Today |
| 3.12 | The person approves | their own addressed threads are resolved; their open ones, and anyone else’s, aren’t | Ruling |
| 3.13 | They approve with comments in the same send | the new comments are open, and a thread of theirs they reply in stays addressed; 3.12 holds for the rest | New |
| 3.14 | A reviewer approves | its own addressed threads are resolved | Today |
| 3.15 | A resolved thread whose text is gone, Reopen | open, above the bar, with its old text | Design |
| 3.16 | The review closes | no buttons, and every thread stays where it was; the log’s line carries its count | New |
| 3.17 | A second tab | shows each change with no reload | New |
| 3.18 | An app review | the same; a part with no thread in the draft loses its “On …” heading, and a resolved region isn’t drawn on the app | New |
| 3.19 | The 30-revision room, its reviewers settling | the review is under 5,000 px at 1440 (29,147 before) | New (measured: 3,896) |
| 3.20 | 1,000 finished threads, not shown | none of them is drawn, or drawn again by an update | New (measured: 181 ms to show 950) |

**Accepted:** the log isn’t grouped by revision, because no thread records which revision it finished at. 7 starts recording it, and 9 groups by it.

## 4. Your place inside a comment

| # | When | Then | From |
|---|---|---|---|
| 4.1 | The person reads reply 20 of 40 in an open thread, and agents reply in it | that reply doesn’t move | Ruling |
| 4.2 | The same in a log entry, while other threads finish | it doesn’t move | Ruling |
| 4.3 | The same, and a revision lands | it doesn’t move, if its thread stays where it was drawn | Ruling |
| 4.4 | The comment they read moves to the log or is deleted | the draft’s nearest line holds, as today | New |
| 4.5 | They scroll by wheel, touch or keys meanwhile | all of it counts | Today |
| 4.6 | Full screen, and a thread’s panel | the same | Today |
| 4.7 | The conversation’s loaded messages stop short of its newest, and a revision moves the review open full screen | full screen shows the revision | New |
| 4.8 | An update lands in full screen | the item keeps its position and count for a screen reader | New |

It also settles five parts of #2244 that can go with every spec still passing: each gets a test that needs it, or is deleted.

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

The agents’ contract, on today’s storage. An entry the author’s update can’t apply is left out and said in the answer, and the rest of the update stands.

| # | When | Then | From |
|---|---|---|---|
| 6.1 | The author’s update leaves a thread out | unchanged, its own included | Design |
| 6.2 | It sends a thread back whole, or as a page showed it (the first comment and the newest two), in any state | nothing is added, moved or reopened, and the answer says so | New |
| 6.3 | The same, plus one new comment; also from a copy read before others replied | only that comment is added, last | Design |
| 6.4 | It sends only `["Done."]`, and the thread already has a “Done.” | added: it doesn’t start with the thread’s first comment, so it’s a reply | Design |
| 6.5 | It sends one of its comments with a word changed | added as new; the old one stays | Today |
| 6.6 | It sends words under another’s name | left out, and the answer says so | Today |
| 6.7 | It uses a taken id with another place | that entry is left out: use a new id, or reply without a place | New |
| 6.8 | It names a thread with neither a status nor a comment | that entry is left out, and the answer says so | New |
| 6.9 | It sends a status over one the person set and it hasn’t read | the person’s stays, and the answer says so | Today |
| 6.10 | An update revises and replies at once | the text first, then the threads on the new text | Design |
| 6.11 | An agent on the older guide sends every thread whole | 6.2 and 6.3 | Design |
| 6.12 | A host’s daemon is older | it’s updated before its agent’s next turn | Design |

## 7. Comments move to the journal

Nothing anyone sees changes. Every row of 1 to 4 and 6 passes unchanged, with today’s caps.

| # | When | Then | From |
|---|---|---|---|
| 7.1 | A room from before opens | its reviews show as they did, and each moves on its first write or in the background | Design |
| 7.2 | A crash in the middle of a move | the old shape is whole, and it starts again | Design |
| 7.3 | A restart after a move | nothing of the old shape is back | New |
| 7.4 | Postbox is killed just after a comment is stored | its author still hears it, or the comment isn’t there | New |
| 7.5 | The author’s turn takes the person’s first send while the second is being stored | the second stands, unread, and the author hears it next | New |
| 7.6 | A review is withdrawn, then updated | its open threads are back in the draft | Today |
| 7.7 | A stopped or capped reviewer’s re-review, after the move | asked again at the next update | Today |
| 7.8 | The move is held behind a commit | every reader sees the old shape whole or the new: the ones in `tests/store-held-guard.test.mjs`, the page, and a host’s snapshot | Today |
| 7.9 | A thread finishes | the revision it finished at, and its text then, are recorded | New |
| 7.10 | The conversation, or its topic thread, is erased, also with a change under way or a crash midway | the review’s files are gone | Design |
| 7.11 | An older Postbox opens the folder | it refuses, naming the version to run | Design |
| 7.12 | 1,000 finished threads | the state and its snapshot are the size of the open ones | Design |
| 7.13 | A review with more than 20 open threads, or its log, is opened | the first 20 draw at once, and the rest with “Loading comments” until they’re in; a failure says so, with a retry | New |
| 7.14 | A thread resolved at revision 5 is reopened at 9, its line kept by every revision between | back on its line; if one changed it, with its old text | Design |
| 7.15 | The page reloads after a send landed, before it drew it | no sent comment is a draft again, and an unsent one still is | New |
| 7.16 | The author is refused over an unread answer | it’s given every comment of that answer, 50 at a time | Today |
| 7.17 | An author on a remote host revises with the laptop away | as today | Today |

**Accepted:** a short quote that appears more than once can reopen with its old text, where today it would find its words again.

## 8. Delete

| # | When | Then | From |
|---|---|---|---|
| 8.1 | `delete: true` on a thread it started, in any state | gone from the draft; the log says “Deleted by author at revision 7, with 3 comments from critic and 1 from you” | Ruling |
| 8.2 | The same, with words from the person it hasn’t read | deleted; the author still hears those words at its next turn | Ruling; New |
| 8.3 | The same, with an unsent reply of the person’s in it | the reply stays a draft, saying the thread was deleted, with “Post as a new comment” and “Discard” | Design; New |
| 8.4 | The person sends with such a reply, or the delete lands during the send | everything else is sent, and that reply stays a draft as in 8.3 | New |
| 8.5 | `delete: true` on someone else’s thread | that entry is left out, and the answer says so | Ruling |
| 8.6 | It deletes a thread twice, or sends back a copy of a deleted one | nothing changes | New |
| 8.7 | An agent replies in a deleted thread, or an update reuses its id | refused, or that entry left out, saying who deleted it and to start a new one | Design |
| 8.8 | A remote host’s author deletes with the laptop away | applied in order on return | Design |

**Accepted:** a deleted thread’s words stay on the disk until the conversation is erased, and the log’s line says so.

## 9. Pages, and no caps

| # | When | Then | From |
|---|---|---|---|
| 9.1 | 20 open threads or fewer | the review draws with no extra request | Design |
| 9.2 | “Show 57 more replies”, or the log’s end | the next 50, then the button again with what’s left | Design |
| 9.3 | The link is slow, or fails | the button says it’s loading, then that it failed, with a retry; what’s drawn stays | New |
| 9.4 | Threads finish, reopen or go while the person pages | each is drawn once, where it is now | Design |
| 9.5 | The 51st comment in a thread, the 201st open thread, the 1,001st thread | taken | Ruling |
| 9.6 | The person sends 1,000 comments | all are stored; the author’s one turn gets the first 50 and how to read on; the verdict counts once, with the last | New |
| 9.7 | The tab closes during that send | each part arrived whole or not at all; what didn’t is still a draft, and sending again adds none twice | New |
| 9.8 | A draft of 1,000 comments, and a reload | all are there | New |
| 9.9 | An agent reads a long review | a page, and how to read the next | Design |
| 9.10 | A cursor is nonsense, or from another review | refused, with nothing read | Design |
| 9.11 | The log | grouped by the revision each finished at, newest first; those from before 7 under “Earlier” | Design; place waiting |
| 9.12 | A host with the laptop away reads past the first page | the first page, saying the rest needs the link | Design |

## Rows of intent.md this changes

Each lands with the pull request named, and the owner sees the new words first.

| Row of [`intent.md`](intent.md) | Change | In |
|---|---|---|
| “The right pane holds the conversation’s side views” | its starting width | 1 |
| “Postbox keeps its data in a log of events” | a review’s comments have a file of their own | 7 |
| “When you act in a block, the agent gets one event” | a long review’s event carries 50 comments and how to read the rest | 9 |
