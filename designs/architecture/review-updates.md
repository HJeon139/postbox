# Review updates: an author sends what changes

Part of [the architecture](../architecture.md): what `update_block` does to the threads of its author’s review. Sheet 6 of [`review-cases.md`](../review-cases.md), for #2217.

**Status:** built, 13 December 2026. Only changed content (the text, a file, or the code of the app under review) makes a revision, clears a verdict or opens a closed review ([`review-experience.md`](../review-experience.md), “Revisions don’t move the person”). Entries alone never do: on a closed review they’re written in place, and nobody is asked.

## Why

Before this, an author kept its own threads only by sending every one back, whole. One it left out, with nobody else in it, was gone, and one bad entry refused the whole update. Once threads are read a page at a time (sheet 9), an author can’t send back what it never saw, so it would lose them without knowing. And what happened to one thread was decided by six passes over all of them in two files, each of which read the update again.

## Decision

**`threads` in an `update_block` is a list of changes. Each entry is decided alone, in the order sent. One that can’t be applied is left out and named in the answer, and the rest of the update stands. A thread no entry names is as it was.**

### The short form

**`update_block { id, threads }` changes threads and nothing else.** Without it, each reply resends the whole draft, and one mistyped character in it is changed content: a revision that clears every verdict and asks the person again.

- **What it is:** a block with `threads` and nothing beside it but `id`, and `type` or `version` if given. With any other field it’s a whole block, checked as one, and the refusal of an incomplete one for a review says to send the whole block or only `id` and `threads`.
- **What’s checked:** that `id` is a review this agent showed, with the answers a whole update gets: no such block, or an answer it hasn’t read. On any other block: “threads is for a review; score-table is a table.”
- **What it does:** the stored block with these entries, through the same path as a whole update that changes no content. It’s never a revision. An open review has its app’s new code as its next revision at once ([`review-state.md`](../review-state.md)), but not one that’s closed or in another conversation than the app. There the answer says: “The app has changed since revision 2: send the whole block to ask about it.” One from before its code was recorded says it “may have changed”.
- **With `files`,** it’s refused: they go with a revision, so with the whole block.
- **With `outcome` or `withdraw`,** those are applied as they are alone, and the answer says: “Your threads weren’t applied: send them as { id, threads }.” On a host the shim says it, in the call.

### An entry

```js
{ id, status?, comments?: [{ text, author? }], …place? }
```

| Entry | Means |
|---|---|
| `{ id: "critic-1", status: "resolved", comments: [{ text: "Done: …" }] }` | Handled, and how: nearly every real call |
| `{ id: "critic-1", status: "resolved" }` | Handled |
| `{ id: "critic-1", comments: [{ text: "I’d keep it: …" }] }` | A reply |
| `{ id: "note-1", line: 12, comments: [{ text: "Is this right?" }] }` | A new comment: an id the review doesn’t have, with a place |
| The thread as it was read, whole or in part | That thread sent back: only what’s new in it counts |

How an entry is read, each from a call a real agent made in a recorded room:
- **`threadId` is taken as `id`.** It’s the name every other Postbox tool and event uses. An entry with both, and different, is left out.
- **A handle without its @, or in another case,** is that agent’s, and **a comment with no `author`** is the author’s own. Read strictly, the words of both would be dropped as the person’s.
- **`comments: []` is no comments,** and a field sent as null is one not sent, `threads` too.
- **`status`** is `open`, `addressed`, `resolved` or `outdated`, so a copy passes as it was read. `addressed` means `resolved`, and `outdated` means nothing: only Postbox sets it. `edited` and the `outdated` record are ignored too.

Two entries may name one thread: the second is decided on what the first left.

### Which words are new

Each comment sent is matched to the thread’s, **in order**: to the next one after the last match. What doesn’t match and is the author’s own is new, and is added last. What doesn’t match in another’s name is left out.

**Where matching starts:**
- **A copy starts at the thread’s beginning.** An entry is a copy when it has a comment in another’s name, or starts with the thread’s first comment.
- **Any other entry is a reply, and starts after the last comment by someone else.** It holds only its author’s words, so all it can repeat is what the author said since.

A thread only ever grows at its end, so a true copy, whole or a page, from now or from before, matches all the way, and so does a call made twice. A real author sent its last round’s replies again with the next round’s (a recorded room of 18 November 2026), and after a part of an update is left out, sending the whole again is the natural thing to do.

Two comments match when their words are the same and so is their author. A name that’s neither the author’s nor anyone’s in the thread is the person’s, since agents write them as “The person”, “You” or “@person” (#1208). In a copy that names nobody else, a comment with no author is whoever’s words they are: an agent that sends a thread back without names doesn’t put others’ words in its own.

A reply may also start with what it answers, with no name, as a review’s event gives a comment: another’s exact words, with more after them, are theirs. So are they anywhere in an entry of several comments that names nobody. Sent alone, they’re the author’s, such as an “Agreed.” to an “Agreed.” And words with no name that nothing in the thread matches, before some that are there, are left out and named in the answer: they may be an old or rephrased reading of someone’s comment.

**Old words don’t open a finished thread:** a reply in a resolved or outdated thread, all in words its author has said there already, changes nothing, whoever spoke since and whatever status it carries. It’s last round’s entry, sent along with the next, and the answer says the words are there.

**What can’t be told apart:**
- **Nothing is added, and the answer says so,** for the author’s own words where the entry with them still reads as the thread itself: said again with nobody’s since, or in a copy from before it said them. The same goes for the thread’s first words, said again alone: its own, or another’s with no author given.
- **The words are added again** for last round’s reply on an open thread once someone else has spoken, as a second “Done.” must be. And for a copy with one of the author’s own words changed midway, sent twice: the changed comment went last the first time, so the second copy matches past the comments between. That takes an agent that sends whole threads, misquotes itself and repeats the call.

### What an entry does

`decide` for a thread there is, and `started` for a new one, both in `server/review-entries.mjs`. They read, and change nothing.

```mermaid
flowchart TD
  E["An entry"] --> S{"Its shape is right?"}
  S -- no --> L["Left out: what’s wrong"]
  S -- yes --> T{"The review has that thread?"}
  T -- no --> N{"Words of its own, a place the draft has, and not sent as resolved?"}
  N -- no --> U["Left out: no such thread, or what’s wrong with the place"]
  N -- yes --> A["A new thread, last, open"]
  T -- yes --> M{"A status or a comment?"}
  M -- no --> L2["Left out: neither"]
  M -- yes --> P{"A new comment by mistake? New words only, at another place, not sent as resolved"}
  P -- yes --> L3["Left out: a taken id"]
  P -- no --> C{"Its words fit under the caps?"}
  C -- no --> L4["Left out: full"]
  C -- yes --> W["Its new words, then its status"]
```

**Nobody starts a comment already resolved.** So an entry sent `resolved` is always about a thread there is: an id nobody has is a mistyped one, and a place it repeats is ignored, however old. Any other entry with only new words may be a new comment under a taken id, or under the id another agent’s comment took a moment before, so its place must be the thread’s, before or after this update’s text. Two places are the same when their lines are, and their quotes where both have one; in an app’s review, when the part is, and its region where the entry gives one. A text’s review has no parts, so an `anchor` there (agents send `"line 15"`) says nothing. A thread with no place of the review’s kind, as from before it changed format, is at none a new entry names.

**The status it leaves:**

| The thread is | nothing new, `resolved` | nothing new, `open` or no status | new words, no status | new words, `open` | new words, `resolved` |
|---|---|---|---|---|---|
| Open | addressed, or resolved on its own | as it was | open | open | addressed, or resolved on its own |
| Addressed | as it was | as it was | addressed | open | addressed |
| Resolved | as it was | as it was | open | open | addressed, or resolved on its own |
| Outdated, or resolved with its text gone | as it was, and told why | as it was | open | open | **as it was, with the words in it** |

“Its own” is a thread whose first comment is the author’s. A thread that opens goes where `reopened()` puts it (`server/review-reopen.mjs`): on its quote, or else with its old text.

**This update’s text is placed first,** so a thread whose text it takes is in the last row by then, and an update does what its text and then its entries would do in two calls.

**The last cell** is the owner’s ruling of 13 December 2026, and one condition in `decide`. Of 18 open comments that met a revision in the recorded rooms, 12 lost their text in it, and nearly all were sent `resolved` with words. Addressed, each would stay in the draft with its old text and wait on the person until they press Resolve. As it was, it’s done: the reply is on its own revision, and a reviewer is asked to re-review as its text goes, with its old text, and with the reply when it comes in the same call. One sent in a later call is in the thread, and asks nobody again. A reply that isn’t `resolved` opens it instead, since it may ask something. A thread someone has opened again off its text is open, and goes by the first row.

**A change of status the author hasn’t read stands.** That’s the person’s Resolve or Reopen, and a reviewer’s reopening, by `reopen` or by a reply in a finished thread. While one waits in the author’s inbox, the thread keeps that status, if it still has it once this update’s text is in; the entry’s words are added all the same, and the answer says so. Only the newest such change counts, so a status the person set earlier doesn’t come back once their later one is past. A review’s event names every thread it opened (`reopened`), those a reply opened too. A reviewer’s new thread, or words in an open one, hold nothing back: an author that names the thread has read it, addressing asks that reviewer again, and the author hears the words next turn anyway. One that woke nobody, past the wake chain’s cap, holds nothing back either: there’s no entry to say the author hasn’t read it.

**The caps,** until sheet 9: 50 comments a thread, 200 open, 1,000 in all and 2 MiB of words. They’re counted once for the review and then entry by entry, so only the entry that doesn’t fit is left out, and one that resolves makes room for the next.

### An update, in order

```mermaid
sequenceDiagram
  participant A as The author
  participant U as updateBlock
  participant E as review-entries (shared)
  participant R as reviewUpdate
  participant D as decide
  A->>U: the block, with entries
  U->>E: the block without its entries, then each entry’s shape
  E-->>U: entries, and those whose shape is wrong
  U->>R: the review as stored, the new text, the entries, what’s unread
  R->>R: every stored thread, placed on the new text
  loop each entry, in the order sent
    R->>D: the entry, and its thread as it is by now
    D-->>R: new words and a status, or why not
  end
  R-->>U: the threads, and what to tell the author
  U->>U: the catalog checks the whole review
  U->>U: a revision, or written in place (keptReview)
```

A new comment’s place is checked against the new text and the threads there, by the rules a reviewer’s is (`commentErrors`, `placeError`) and the region names taken: half a selection, a line past the end, a quote that isn’t there, a region on a text, or a region’s name that’s taken leaves that entry out. Without it, one such entry makes the review fail the catalog, and then nobody else’s comment can be added.

## The modules

| Module | Owns | Functions |
|---|---|---|
| `shared/review-entries.mjs` | An entry’s shape, for Postbox, a host and the schema the model reads, built from the catalog’s own thread fields | `ENTRY`, a rule; `checkedEntries(threads) → { entries, wrong: { name, why }[] }` |
| `server/review-entries.mjs` | What one entry does | `newWords(comments, said, { own, same }) → { words, others, copy }`; `decide(entry, thread, { own, same, unread, fits }) → { words, status, opens, told } \| { left }`; `started(entry, { own, fits, placeError }) → { words, place, told } \| { left }` |
| `server/review-place.mjs` | Where a comment is: whether a new one’s place is in the text, and where a revision leaves a stored one | `placeError`, `newPlaceError`, `isElsewhere`, `placedIn(existing, block) → (thread) => thread` |
| `server/review-update.mjs` | An update’s order, and writing each decision onto the stored threads | `reviewUpdate(found, { block, entries, unread }) → { existing, block, reviews, told }` |
| `server/review-told.mjs` | The words for what wasn’t applied | `toldText(told, wrong, wrote) → { note, left }` |
| `server/review-status.mjs` | What changed a thread’s status that its author hasn’t read: the person’s Resolve or Reopen, and a reviewer’s reopening | `unreadOn(apps, sessionId, it) → Map<threadId, { status, by }>` |

`updateKind` (`shared/block-updates.mjs`) has `threads`, the short form, and `takeEntries` takes a review’s entries off before the catalog checks the block. An update holds up to 1,000 entries of up to 100 comments. The work is linear in the review’s threads and the update’s comments, and a comment that matches nothing reads its thread once, at most 50 long.

No thread leaves a review any more. `threads` in `reviews` says which comments each review wrote in, and those it opened again.

## What the author is told

After where the review stands, starting with “The rest was applied.” when something was left out, so nobody sends it all again. No name in it has an @, as in all Postbox says of a review. A thread is named by its id, or an entry without one as `threads[3]`. Past five, the rest are counted.

| Why | Words | To a host’s agent too |
|---|---|---|
| Copies with nothing new, and no change of status | “Nothing was new in critic-1, critic-2 and 10 more, so they’re as they were.” | no |
| Its own words are there | “critic-1 already has those words, so they weren’t added again.” | yes |
| `open`, with no words | “critic-1 stays resolved: only a new comment opens a thread again.” | yes |
| No name, and it may be another’s | “1 comment with no name wasn’t added (critic-1): it comes before words already there, so it may be someone else’s. If it’s yours, send it alone.” | yes |
| Another’s name | “1 comment in another name wasn’t added (critic-1): update_block adds only yours.” | yes |
| A taken id | “note-1 was left out: that id is a comment on line 12. Use a new id for a new comment, or leave line out to reply there.” | yes |
| Neither | “critic-4 was left out: it has neither a status nor a comment.” | yes |
| No such thread | “critc-1 was left out: the review has no thread with that id. A new comment needs a place, such as line, and isn’t sent resolved.” | yes |
| Its place | “note-2 was left out: the draft has 40 lines.” | yes |
| Outdated, sent `resolved` with words | “The text of critic-1 and critic-2 is gone from the draft, so they’re done, with your replies in them.” | no |
| Outdated, sent `resolved` alone | “critic-1 is outdated: its text is gone from the draft, so it wasn’t resolved, and nothing more is needed.” | no |
| Not read yet | “The person resolved critic-1, which you haven’t read yet, so it stays resolved; you’ll hear of it in your next turn.” Or: “critic reopened critic-1, which you haven’t read yet, so it stays open; …” | yes |
| Its own words are there, and its status changed | “critic-1 is addressed; it already has those words, so they weren’t added again.” | yes |
| `threads` isn’t a list, or is past 1,000 | “No comments were applied: threads is a list of up to 1,000 changes.” | in the call |
| Its shape | “critic-1 was left out: comments[0].text is longer than 4,000 characters.” | in the call |
| Full | “critic-1 was left out: a thread holds up to 50 comments. Send its status alone, start a new comment, or change the text.” Or the catalog’s words for the other caps | yes |

**On a remote host** the call is queued, and its agent has read “sent” before Postbox sees it. `updateBlock` returns `left`, the sentences marked yes, and a queued call’s are told to its agent at its next turn, as a refusal is. An answer that’s passed on whole, as one on an answered or closed review is, isn’t followed by its `left` again. What’s wrong with an entry’s shape needs no threads to see, so the shim adds it to its own answer (`queuedText`, `server/remote/host/shim-harness.mjs`): “The rest was sent.”

## Remote hosts

The shim and the daemon check a whole block without its entries, pass the short form on, as they do an outcome, and say which entries of either have the wrong shape (`shared/block-updates.mjs`). The rest is Postbox’s to judge, since only it has the threads.

**`PROTOCOL_VERSION` stays 3.** No message between Postbox and a host changes. A host runs the code of Postbox’s own version, and a missing version installs itself before the next turn, whatever the protocol’s number; a protocol that differs installs nothing (`maybeUpdate`, `server/remote/hosts-update.mjs`). And a turn still running under the older version is relayed to its older daemon, which refuses a hello with another number, so a bump would cut off every turn running at the upgrade. That turn’s agent sends whole threads, which are copies.

## What agents read

The guide holds 9,250 characters and the tool list 49,152 bytes, and the guide was full. So the shape is said where it’s used, in the tool and under a review’s event, and the guide only names the call. With these words the guide is 9,245 characters and the tool list 48,956 bytes.

- **The guide**’s review line ends: “Answer comments with update_block { id, threads } alone.” It lost `threads?`, and the sentence “Update an answered block without outcome only to ask again”, which isn’t true of a review: threads on an answered one ask nothing again. `update_block`’s description says it for the other blocks.
- **`update_block`’s description,** the short form first: “To answer a review’s comments without revising it, send block: { id, threads } alone. threads, there or in a revision, holds only what changes: once you’ve handled one, { id, status: “resolved”, comments: [{ text }] }, saying what you did. A reply without “resolved” in an open one asks no one. A new id with a line starts one; to take back yours, resolve it. What can’t be applied is left out, and the answer says why.” Then “A review’s **revision** sends the whole new text”, where it said “update”.
- **The schema** has `{ id, threads }` beside `{ id, outcome }` and `{ id, withdraw }`, and an entry’s fields are there alone:
  - Only `id` is required. `author`, `edited` and `outdated` are taken and not offered, since an author only ever adds its own words.
  - `region` is an object. `review_block` says its fields, and an entry with a wrong one is told what’s wrong.
  - In a whole review, `threads` is a list of objects, where it would say each field a second time.
  - The block’s description lost “Or { id, outcome } to report a result…, or { id, withdraw } to close it”, which the tool’s still says. `show_block`’s threads stay whole ones.
- **The notes under a review’s event** (`reviewedNote` and the person’s, `server/adapters/guide.mjs`): “once you’ve handled one, send update_block { id: "plan", threads: [{ id, status: "resolved", comments: [{ text }] }] }, or put threads in your revision”, with the review’s own id, saying what you did. Where the review stands, and that a reply alone asks no one, is `standsText`’s to say ([`review-state.md`](../review-state.md), “What agents read”), so these notes don’t.

An agent on the older guide sends every thread whole. Each is a copy, so it loses and doubles nothing.

## Who the review waits on

`answeredBy(item, threads)` ([`review-state.md`](../review-state.md)) reads every thread as `reviewUpdate` leaves it, named by an entry or not, before the write, and gives the item’s `reviews`. It needs no rule of its own here:

| An entry leaves the thread | `awaits` |
|---|---|
| Addressed or resolved, from open | it’s out, with words or without |
| Addressed as it was, with a new word | it’s out: the answer to a “not yet”. A reviewer that isn’t required is asked to re-review by the same rule |
| Addressed as it was, with nothing new: a copy, or `resolved` alone | it stays, and the answer says the review waits on the author |
| Open: a reply, or a status the author hasn’t read stands | it stays |

## What the journal reuses

`shared/review-entries.mjs`, `server/review-told.mjs`, and `newWords` and `decide` with the tests of both. `decide` reads a thread as `{ starter, status, gone, elsewhere, said }`, where `gone` is whether its text went and `elsewhere` whether the entry names another place, and `same(sent, said)` is the store’s: the text today, its hash in the journal. Sheet 7 gives them that view from its index, which needs each comment’s author and hash beside its place in the file, in order, as [`review-threads.md`](review-threads.md), “The index”, plans. It replaces `server/review-update.mjs`’s writing: `revisionLines` for `placedIn`, a comment line for each new word, and a change line from `finish` and `reopen`. Two entries on one thread need the first’s lines applied before the second is decided, which `after()` in `server/review-moves.mjs` does by reading every line for each thread: a map by thread instead.

## Each row, where it’s held and tested

In `tests/review-updates.test.mjs`, `-words`, `-status` and `-alone`, on the real Runtime, unless another file is named.

| Row | Held by | Test |
|---|---|---|
| 6.1 | `reviewUpdate`: a thread no entry names keeps its place in the list, and its object | its own, a reviewer’s and the person’s, in each status |
| 6.2 | `newWords`, `decide` | each status × whole and page, its own and another’s: the block is equal before and after, and the answer names it |
| 6.3 | `newWords` | the same with one new comment, from each earlier copy; the page with a word it folded |
| 6.4 | `newWords` | “Done.” with someone’s words since, and without; last round’s reply on a thread settled since |
| 6.5 | `newWords` | a changed word in the first, a middle and the last of its own comments |
| 6.6 | `newWords`, `toldText` | “you”, “The person”, another agent, no one’s and no name; in a reply, a copy and a new comment |
| 6.7 | `decide` | another line and another part, on its own thread and on another’s; the same place; where this update puts it; sent `resolved` |
| 6.8 | `decide` | an id there is, and one there isn’t |
| 6.9 | `decide`, `unreadOn` | each status × what the person set, and a reviewer’s `reopen` and reopening reply, with and without new words; a reviewer’s new thread and words in an open one hold nothing |
| 6.10 | `reviewUpdate` | one call equals the revision and then the entries, for every entry without a place |
| 6.11 | `newWords` | `tests/review-model.test.mjs`: the author in the random rooms sends threads whole, or only changes, and now and then its last call again |
| The short form | `updateKind`, `updateBlock` | each state × `{ id, threads }`: the same threads as the whole block with them, and no revision, with the app’s code changed too; with `outcome`, `withdraw`, another field; another agent’s review; a table; through a host |
| Last round | `decide` | a reply in a thread settled since, in its author’s earlier words, changes nothing, with each status; on an open one it’s added |
| A change of format | `placedIn`, the catalog, the page | `tests/review-format-change.test.mjs`: an app to a text and back, with comments on a part, a region and a line, open, resolved and reopened, and the person and a reviewer comment after each step. `tests/browser/review-format-change.spec.mjs`: one opened again is drawn, each way |
| 6.12 | the version a host runs | `tests/remote-hosts-update.test.mjs`: a host without this version installs it, then connects; `tests/remote-relay.test.mjs`: an older daemon’s turn sends threads whole, and nothing is added |
| “Author sends” | `decide` | the status table, every cell, on each starter’s |
| The catalog | `updateBlock` | after every update in the random rooms, the stored review passes `validateBlock` |

## A review that changes format

Between an app and a text, every thread loses its place, whatever it has: the format says so, not whether there’s a `content` or a line (`placedIn`). Each keeps its `outdated` record.

- **A region goes with the app it was on,** since the catalog takes one only on an app’s review, in every version of Postbox. Its name stays, as where the comment was. Opened again once the review is of an app again, it’s listed by that name and not drawn.
- **One that’s opened again has no place in the new format,** so the page draws it above the draft, with where it was and its old text, as it draws those of a revision whose text wasn’t kept (`threadsAlone`, `app/js/review-threads.mjs`).

## Alternatives

- **Counting a copy’s comments against the thread’s,** and taking every other entry as new. A page then loses a word the author says again, when the page folded the first. And the same reply sent twice is doubled, and opens a thread settled since.
- **A verb an entry,** such as `{ reply, resolve }`. Agents on the older guide send copies anyway, so the match would still be there, with two contracts.
- **Comment ids.** Agents would have to carry them, and the older guide’s don’t.
- **Refusing the update for one bad entry,** as before. A revision of a long draft would be sent twice.
