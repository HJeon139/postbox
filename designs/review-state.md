# Who a review waits on, and its state

**Status:** approved by the owner on 13 December 2026, and its low-level part, from “How it’s built” on, agreed the same day, with “Departures”. Built on sheet 3 of [`review-cases.md`](review-cases.md). Three independent reviewers attacked the low-level part twice. Part of the review overhaul (#2221). It builds on “What a review offers” in [`review-experience.md`](review-experience.md), and comes before sheet 6.

## Why

The owner asked for “a way to distinguish if a review is blocking on the user or if it’s mainly a coordination/review tool between agents”, with required reviewers, and a header and border that show “in review, rejected, accepted”.

Today neither is possible:
- **Every open review asks the person.** `ASKING` (`shared/catalog.mjs`) holds the type, not who the review is for, so one agent’s draft for another rings “needs you”. That goes against “agents work together without waiting on you” ([`intent.md`](intent.md), principle 8).
- **Agents’ verdicts decide nothing.** A reviewer’s approval or request is a line in the controls. No review ever says it passed.
- **An approver isn’t asked again.** A revision asks a reviewer again only if it has threads the revision touched, so one that approved without a comment never hears that its approval is out of date.

## Required reviewers

A review takes `required`, a list of who must approve it: agents’ handles, and `you` for the person.

```json
{ "id": "storage-plan", "type": "review", "format": "markdown", "content": "…", "required": ["critic", "you"] }
```

| Rule | Why |
|---|---|
| Left out, it requires the person, and works exactly as today, old reviews included | An agent that forgets the field asks the person once too often, never too seldom. No old review starts to ring. |
| A name that isn’t in the room, the author itself, or an empty list is refused, with what to do | A review nobody can pass would wait without end. |
| Once given, the list stays. An update that leaves it out changes nothing. One that gave none can add it later, until the person has given a verdict | Otherwise an author could pass by dropping whoever asked for changes. With the wrong names, it withdraws the review and shows a new one. |
| A required agent is kept by its persona, not its handle, on the item rather than in the block the author sends back | A new agent that takes the handle doesn’t inherit the approval. |
| When a required agent leaves the room, removed or a temporary agent that ended, it comes off the list, unless its request for changes stands or it’s the last one. A request for changes stands until its author answers it, by changing the content or answering its comments in place, and only then does the agent come off ([#2554](https://github.com/HJeon139/postbox/issues/2554)). The last one stays on it, marked gone: an approval it gave stands until the content changes, and otherwise nobody is asked, so the review waits on its author, who is told which agent left and names another by showing it again. That holds when the person asked for changes too: their approval can’t accept it while the agent’s is missing, so they aren’t asked. If the author has left too, the agent that started the author is told. The person isn’t asked, unless the list names them ([#2545](https://github.com/HJeon139/postbox/issues/2545)) | Nobody waits for an agent that’s gone, and no review passes unread. Temporary reviewers leave as a matter of course: had their requests gone with them, the others’ approvals would accept the review with a finding still open. Only its author can name another reviewer: when the person was asked in its place (20 December 2026, the burndown room’s reviews of #2505 and #2493, whose short-lived Codex reviewers had ended), they could only tell the author to. |
| Anyone in the room can still comment or give a verdict | Their words go to the author as today. Only the required reviewers’ verdicts decide the state. |
| When the person asks for changes on a review that doesn’t require them, it requires them from then on | Otherwise the author could change one word, which clears their verdict, and have an agent accept it without them. |

## The states

The state is worked out from the verdicts each time, by one function, `reviewState(item)` in `shared/review-states.mjs`, for the server and the page. It isn’t stored, so it can’t go out of step.

```mermaid
stateDiagram-v2
  [*] --> InReview: shown
  InReview --> Accepted: every required reviewer approves this revision
  InReview --> Rejected: a required reviewer asks for changes
  Rejected --> Accepted: those who asked approve, and so has everyone else
  Rejected --> InReview: changed content, or those who asked approve
  Accepted --> Rejected: one of them asks for changes
  Accepted --> InReview: changed content
  InReview --> Closed: dismissed or withdrawn
  Rejected --> Closed: dismissed or withdrawn
  Accepted --> Closed: dismissed or withdrawn
  Closed --> InReview: changed content
```

- **Rejected wins.** One request for changes among five approvals is Rejected.
- **Only changed content clears verdicts** (the owner, 12 December 2026: “Yes, only changes”). A title, a reply or a thread’s status changes no state.
- **An agent’s verdict is for the revision it read.** `review_block` takes the revision, and one for an older revision is refused whole, saying to read the new one first. `read_message` prints the revision, which it doesn’t today. Left out, it’s refused if the review was revised since the agent’s turn started. Until now an agent’s late approval landed on text it never read, which mattered less while it decided nothing.
- **Accepted is done, not locked.** It waits on nobody and leaves every list of what’s open. It still takes comments, as #2215 decided, and Dismiss still closes it. A closed review says how it ended: “Closed · accepted”.
- **Open comments don’t hold it back.** A reviewer that approves with comments open has said they can wait.

## Who it waits on

A required reviewer’s turn comes from one record, its latest entry in the item’s `reviews`:

- **Nothing from it on this revision:** it’s the reviewer’s turn.
- **It approved:** it’s done.
- **It commented, or an agent asked for changes:** it’s the author’s turn, until the content changes, or an update of the author’s leaves none of the comments in that entry open. It’s then the reviewer’s turn again.
- **The person asked for changes:** it’s the author’s turn until the content changes. Answers in their comments, addressed or resolved, don’t ask them again: they’d open it to find nothing new (#2573). An author that disagrees, or needs their answer before it changes the text, asks them with a choice or confirm block, which rings them: a reply alone doesn’t.

The entry keeps the threads the reviewer wrote in or reopened that are still open, its own or not, and the author’s update takes out each one it addresses (`awaitsOf`). A request for changes with no comment in it is answered only by changed content. An author that disagrees with an agent replies and marks the comment addressed, as the guide tells it to today.

| The review | Waits on | “Needs you” |
|---|---|---|
| In review, some required agent’s turn | those agents | no |
| In review, no agent’s turn, some agent’s comment not answered | the author | no |
| In review, every required agent approved, the person’s turn | the person | **yes** |
| Rejected, not answered yet | the author | no |
| Rejected by an agent, and the author marked every comment addressed without changing the text | that agent | no |
| Rejected by the person, and the author marked every comment addressed without changing the text | the author (#2573) | no |
| Accepted or Closed | nobody | no |

An author whose turn ends with the review still on it, as one that answers “I’ll revise next turn” does, is woken once when nothing in the room has run for 10 minutes, as a progress block’s agent is ([`508/1746-waiting-states.md`](508/1746-waiting-states.md), “One wake for stalled work”; #2586). The wake is a notice from Postbox that ends with the review’s `standsText`, so it says how to hand the review back. It comes again only after a new revision or review entry: an unchanged review wakes its author once, not once per quiet spell. An author with several reviews stalled on it gets one wake that names each. A revision, a choice or confirm block that asks the person (the room then needs them, so it isn’t stalled), or the review closing ends the wait. Nothing about it reaches the person: no card, notice or setting.

### The order they’re asked in

1. Shown: every required agent, at once.
2. Changed content: those who asked for changes, or whose comments it touched. Once they approve, the other agents, whose approvals the change cleared.
3. Last, the person, once every required agent has approved. They can read and answer at any time before that.

One function works out whose turn it is and asks each once for that turn. It runs after a verdict, an author’s update, and an agent’s removal, so a turn that comes from a reply or a removal is asked too, and none is asked twice.

Asking everyone at every revision would cost up to 40 reviewer turns for 4 reviewers over 10 revisions, and would have the person approve drafts the agents are still changing.

### How they’re asked

- **Naming an agent in `required` asks it,** with an entry of its own, Review asked, worded for a first look. Its author needs no @-mention, and the guide says not to add one. One turn takes however many wait. It’s spent only once that agent has a verdict on this revision or the review closes.
- **A reviewer whose turn ends without a verdict or a comment on the review wakes its author, once, to say so.** The author can ask again with an @-mention, or withdraw the review. Postbox doesn’t ask the reviewer again by itself. So does one that was stopped or that failed.
- **The person’s “needs you” stays until it’s answered, revised or closed,** for a review that names them in `required`. Today an asking block goes quiet once the person moves on to a later turn (#69). A last approval can come between the author’s turns, so one place raises the need and its notification, whatever turn is running. A review with no `required` keeps today’s rule.
- **The author hears where the review stands** in the event it already gets for each verdict: “The review is accepted: critic and the person approved revision 7”, or who it still waits on.

## What the person sees

- **Border:** 2 px in every state, so nothing moves as it changes. Faint while it waits on others, strong while it waits on the person, red for Rejected, green for Accepted, dashed for Closed.
- **Header:** the state as a tag after the title, with an icon, and beside it who it waits on: “Waiting on perf”. “Waiting on you” is a solid tag, the only one, so it can’t be taken for the others. Color never carries a state alone, and amber stays the color of controls.
- **A line under the header names each required reviewer** and where they stand: “critic approved · perf asked for changes · you haven’t reviewed it yet”. The controls row says the verdicts today, and stops, so each is said once.
- **A review that doesn’t require the person** keeps its controls, since they can step in at any time.
- **In a room with several people,** `you` is anyone in the room, as a person’s verdict is today, so “waiting on you” is true for each of them until one answers, but once one has asked for changes (“Several people”). The entry keeps who it was, and the line says their name to the others.
- **By screen reader,** the state and who it waits on are part of the block’s name.

## Where it changes

| Part | Change |
|---|---|
| `shared/catalog.mjs` | `required`, checked. A host’s daemon is updated first, as for any new field |
| `shared/review-states.mjs` | `reviewState`, `waitsOn`, `waitsOnPerson`, `latestOf`, `awaitsOf`; `standing` matches a persona. Nothing else reads `item.reviews`, so the move to the journal changes one file |
| What reads `ASKING` with `answered` to mean “waits on the person”: `card-needs`, `turn-needs`, `turn-new`, `turns`, `restart-sweep`, `marked-items` (and the keys its index watches), `thread-header`, `block-show`, `block-update`, `blocks` on both sides | one shared question, whether the block waits on the person |
| `server/review-rereview.mjs`, `server/review-comments.mjs` | whose turn it is, who is asked, the revision a verdict is for, and a turn that ends without one |
| `server/session-lifecycle.mjs` | a removed agent comes off each review’s list; its own reviews in topic threads are marked as in the conversation |
| `server/adapters/guide.mjs`, and the replies that say “still waits on the person” | when to name whom: agents for work they can judge, `you` for what only the person decides |
| `app/js/review-head.mjs`, `review-bar-summary.mjs`, `app/workbench.css` | the tags, the line and the border |
| `intent.md` | the rows on “needs you” tiers, on what wakes an agent, and on answering a block. The owner sees the words first |

## What it changes in earlier decisions

- **#69:** a review that requires the person no longer goes quiet when they move on.
- **The person is never asked for a re-review** (#2216): they are once the author has answered every comment of theirs without changing the text, but not after a request for changes, which only changed content answers (#2573).
- **Only an @-mention wakes an agent:** naming it in `required` does too, as a re-review does.

## Left out

Optional reviewers, a count of approvals needed, deadlines, adding reviewers later, and a live announcement: nothing yet shows they’re needed.

# How it’s built

Read on sheet 3’s code. Paths are in the repo. “Today” is that code.

## What’s stored

```js
// On the review’s item, beside reviews. Never in the block: the block is what its author sends back.
required: [{ who: 'pe_7f…', handle: 'critic' }, { who: 'you' }]   // absent: the person alone, as today
asked:    { 'pe_7f…': 'waits' }                                   // who has been asked on this revision and hasn’t spoken: waits, or unanswered

// One entry of reviews. New: awaits, and personId.
{ handle: 'critic', personaId: 'pe_7f…', verdict: 'request_changes', revision: 4, threads: ['critic-1'], awaits: ['critic-1'], at, unheard?, pictures? }
{ person: true, personId: 'p_2…', verdict: 'approve', revision: 4, threads: [], awaits: [] }
```

- **`who`** is a persona’s id, or `you`. One key for both, so no function has a case for the person.
- **`threads`** are those the entry wrote in, as today, and now also those it reopened. A request for changes with no words takes the reviewer’s own open comments, which are what let it go without words (`sendOf`’s `asks`).
- **`awaits`** is what the author still has to answer: the entry’s `threads`, and what was left in the reviewer’s entry before it on this revision, less what it resolves itself. So a third comment never hides the first two.
- **Only an update of the author’s takes an id out,** when it leaves the thread resolved, or addresses it. One that was addressed already, where the reviewer said “not yet”, needs a word from the author in it: a new title isn’t an answer. Empty, it’s the reviewer’s turn again, and `unheard` goes. This holds for every reviewer’s newest entry, required or not, since an agent left out today may be required tomorrow. An entry from before this has no `awaits`: it’s read as the author’s turn, and its `threads` count when the author next updates the review.
- **A request for changes always awaits something.** One that would leave nothing open, as by resolving the reviewer’s only comment in the same call, is refused: “add a comment that says what to change”.
- **`pictures`** (#2581, the owner’s decision of 24 December 2026) is on an agent’s entry that gives a verdict: `received` when the reviewer’s session had every picture of the revision it judged (what reached its agent, what its running turn carried, or what a read in it returned: `picturesReceived`, `server/review-picture-verdict.mjs`), `not-received` when it lacked any, a picture it was only named with no file it can open (on a host, or one with no size recorded) among them, a picture it received unchanged at an earlier revision (by its sha256, as the owner decided on 24 December 2026: only changed pictures are sent again) counting as received, `files-given` when it had every one but some only as a file to open (Kiro’s and Antigravity’s turns, a read that gives paths, and on any backend on this computer a picture of a kind no model takes, or too large, which is named with the path of a copy the turn may open, #2731), which Postbox can’t see it open, and `none` for a review with no pictures. It never refuses or holds a verdict: the owner’s earlier ruling that a verdict isn’t held for its pictures stands. The page says “approved without having received the pictures”, or “approved given the pictures only as files to open”, in the reviewer’s line, and the author’s event says which. An entry from before it has none and reads as before. An older Postbox that opens the folder keeps the field as it is and shows the verdict without the note: nothing it replays or checks reads it, so the data format doesn’t change.
- **`asked`** is written before anyone is asked, so a reviewer that answers at once isn’t asked twice. A revision starts it empty, and so does an update that gives the review its list. `unanswered` is a reviewer whose ask came to nothing, and the page says so. A review stored before this has none, and then whoever’s turn it is counts as asked.
- **The person’s request for changes isn’t stored again.** `requiredOf` reads it from their entry, on whatever revision it was.
- **`reviews` doesn’t grow with a review’s finished comments** (`folded`, #2217). It leaves out a plain comment its reviewer has said something after, and each thread that’s finished, a person’s too. Who started a person’s thread is in the review’s journal, which gives it as each thread’s person, so another’s approval still leaves one finished and opened again. An entry on an earlier revision than the review’s now awaits nothing, since only the revision on screen has a turn. An entry from before `awaits` was kept stays whole.

Why `awaits` can’t be read from the threads’ statuses: a reviewer that answers “not yet” in its own addressed thread leaves it addressed, and would be asked again at once, for its own words. And the person’s Resolve wakes no one (their ruling of 11 December 2026), so it can’t pass a turn.

## `shared/review-states.mjs`

The only file that reads or writes inside `item.reviews`, for the server and the page. Some 17 places do today, in `review-rereview`, `review-comments`, `review-person`, `review-revisions` (page) and `review-bar-summary`.

| Function | Answers |
|---|---|
| `standOf(item) → { state, closed, each, due, waits }` | the whole reading, from one pass over the reviews, newest first. `state`: `review`, `rejected` or `accepted`. `each`: every required reviewer with its `turn` (`done`, `reviewer`, `author`), the verdict that stands and the revision it last spoke on. `due`: who is asked now. `waits`: `agents`, `author`, `person` or null, whom the header names |
| `reviewState(item)`, `waitsOn(item)`, `dueNow(item)` | one field of it |
| `waitsOnPerson(item) → boolean` | of any item: whether a block that asks waits on the person. For a review, `due` is the person; for any other, `valid`, asking and not `answered` |
| `owes(item, who) → boolean` | whether an agent asked on this revision hasn’t spoken. What `spent` and `checkAsks` read |
| `standing(item, who) → verdict \| null` | the verdict that stands, as today, by persona. None once closed, for what can be sent; `standOf` still says how it ended |
| `requiredOf(item) → { who, handle? }[]` | its list, or the person; and the person once they asked for changes |
| `lastOf(item, who)`, `awaitsOf(item, who)` | the newest entry on any revision; what its author still has to answer. Sheet 6 reads the second |
| `reviewersOf(item) → { who, handle?, personId?, verdict, revision, required }[]` | the line under the header: the required in their order, then anyone else whose verdict stands |
| `withEntry(item, entry, resolved)`, `answeredBy(item, threads)`, `unheardBy(item, who)` | the writes, each the item’s patch |
| `verdictsOn(item, revision)` | the read left: the revision menu’s verdicts |
| `REVIEW_KEYS` | the item’s fields its answers depend on, which `marked-items` watches |

```js
turn of one:  the verdict that stands is approve → done;  nothing from it on this revision, or awaits is [] → reviewer;  else author

due:
  closed, its author left, or accepted → []
  theirs = the required whose turn is reviewer;  agents = theirs without the person
  first  = agents that are in asked already, or didn’t approve the last revision they reviewed,
           or have a comment of their own addressed or outdated since
  if first.length                     → first
  if any required one’s turn is author → []
  if agents.length                    → agents
  → theirs                            // the person, or nobody
```

- **Once asked, a reviewer stays asked until it has spoken.** Nothing anyone else does takes the question back: not the person resolving its comment, nor another reviewer’s request. Only a new revision, or the review ending, does.
- **`first`** is read from the item as it is, so it needs no record of what each revision touched. A comment whose line was only reworded stays open and doesn’t count.
- **`waits`** is the author while a request for changes isn’t answered, whoever else is reading, as the approved table has it, and while nobody is due.
- **An old answer** kept only in `item.answer`, from before #1143, is read as the person’s entry, as `standing` does today. So it doesn’t come back as “Waiting on you”.

## Whose turn it is, and asking

`server/review-turns.mjs`. `nextTurn(apps, threadId, item, turn) → { patch, ask }` is the one function that asks. Given the review as a write will leave it, it works out who is due, and who of them isn’t in `asked`. `patch` goes into that write, and `ask()` then asks them and returns the agents’ handles, for the tool’s answer. One write for each change, so the page draws the review once: with `asked` in a second write, a revision lost the person’s place (`tests/browser/review-wheel-moved.spec.mjs`).

```mermaid
flowchart LR
  S["show_block"] --> P
  U["update_block: a revision, or in place"] --> P
  V["review_block"] --> P
  A["the person’s send (act)"] --> P
  L["an agent is removed"] --> P
  P["nextTurn"] --> D{"due, and not in asked"}
  D -- "an agent" --> E["Review asked: one entry in its inbox"]
  D -- "the person" --> N["review.turn on the bus: theirs"]
  D -- "not the person" --> R["review.turn on the bus: not theirs"]
```

1. `asked` becomes those in it who are still due, and whoever is asked now, in the write that moved the turn, before any entry is sent.
2. An agent that couldn’t be asked isn’t put in `asked`, so the next call asks again, and the line says “critic wasn’t asked”.
3. An agent that can’t start a turn now, since its last one failed or it’s out of quota, is asked all the same. The ask waits in its inbox and starts once it recovers. The line and `standsText` say so, from its session, and nobody is woken for it: an author that revises five times would be woken five times for what it can’t help.
4. A review with no `required` asks no agent. The person’s turn is today’s: the block is of the author’s turn whose call moved it (`turnId`), and `block.asking` is raised.

**Today’s re-review stays** for a reviewer that isn’t required (`rereview`, `server/review-rereview.mjs`). The two ask different things: that one, whether a comment is settled, as each is addressed or reworded; this one, for a verdict on the whole. One rule for both would change when an agent @-mentioned on a review with no list hears of its comments, which the approved design keeps as today. `rereview` leaves out the required, and so do `unasked` and `notYet`.

### The Review asked entry

It’s the entry there is, source `rereview`, with its words worked out as its turn starts, as today. So entries that wait, the queue, Stop and restarts need nothing new. `rereviewText` gets a first-look form for a reviewer with no entry on the review, and one line more for a required one:

> [Postbox] @author asks you to review “plan” (revision 1). perf reviews it too, and the person once you both approve.
> Read it with read_message { id: "it_4…" }. Then call review_block with revision: 1 and your verdict: “approve”, or “request_changes” with comments that say what to change. “comment” hands it back undecided. If you can’t review it, say why in your reply, without @-mentioning its author, who is told when your turn ends.

> [Postbox] @author revised your review of “plan” to revision 5 (you last reviewed revision 4, and approved it). It needs your verdict again. … Then call review_block with revision: 5 …

A reviewer that isn’t required reads its revision in the text too, since it needs one as well.

`spent` for a required reviewer is “doesn’t owe” (`owes`), so an ask for an older revision is dropped when this one’s turn hasn’t come. The queue’s row says “to review” or “to re-review”.

### An ask that comes to nothing

`checkAsks(rt, sessionId, how)` reads the state, so it doesn’t matter how the ask ended:

> **An agent marked `waits`, which still owes its word, is lost when it has no ask waiting or in hand, and no retry of its own to come. It’s marked `unanswered`, and its author is told once.**

It runs for one agent when its turn ends, fails or has been stopped, when the person takes an ask out of its queue or dismisses its failure, and for every agent at a start, once the inbox is back. It reads only the agent’s asks that are still open, kept as they’re sent and read from its inbox once after a start, so it costs the same however long the room or the inbox. A host turn that Postbox will resume or attach again by itself is a retry to come (`RemoteTurns.comesBack`); one that waits for a sign-in isn’t. The turn that goes on has an id of its own, so it settles what the first one took as it ends (`settleTaken`); one that can’t be attached settles it then. An agent out of quota needs no one, so once the quota is back whatever waited for it starts: an ask, a mention, a message (`startsTurn`). Only the person’s own Stop is quiet: after one of Postbox’s, as when a host turn hangs, or the person’s Send now, nobody else would wake the author. A notice that’s no longer true when the author’s turn would start, since the reviewer spoke or the review was revised or closed, starts none (`staleNotice`).

| How | Its author |
|---|---|
| anything but the next two | is woken, once, by a review entry with the action `no_review` |
| the person’s Stop, or their taking it out of the queue | reads so at its next turn, as today for a stopped review. A Stop must leave the room stopped |
| the turn reviewed this revision without a verdict (it resolved a comment), or its provider’s tries ran out (`tellWaiting`) | was told by that already, so it isn’t again |

> [Postbox] perf didn’t review “plan” (revision 4) when asked. Its reply may say why, or hold its review: read it, then @-mention it to ask for its verdict with review_block, or withdraw the review and show one that doesn’t require it.

The wake is counted in the chain. Postbox doesn’t ask the reviewer again by itself, and a turn the author’s @-mention started isn’t an ask, so this can’t loop. `reviewStopped` drops a removed agent’s ask without a word, and marks an entry `unheard` only for a review. Dismissing a failure wakes the agent’s inbox, which today leaves what waits there waiting on an idle agent.

Two drafts listed the ways an ask can end, and each missed some: a failure while the ask waits, a retry that another turn cancels, a second restart.

A reviewer that still says no with nothing new is refused today (“your verdict stands as it was”), and its author would hear that it said nothing. The refusal gives the way: “To still ask for changes, say what’s missing in critic-1, or name it in reopen.”

## The person’s need

A new kind of need, `review`, in `NEEDS_KINDS` and `RANK`, for a review with `required`, or one a temporary agent updated as its author, which records it in `actedBy` (`needOutlastsTurn`, `shared/review-states.mjs`; [child-sessions.md](architecture/child-sessions.md), “Its parent’s reviews”). Needs that wait until answered are there already (a wake request, a mention), and moving on doesn’t clear them since they aren’t in `TURN_TIED`. So there’s no flag, and `needOf` makes it from the card, whatever turn it’s from.

- **One place raises it and ends it:** `card-needs.mjs` hears `review.turn`. Theirs: it offers the need (`offerNeed`) and notifies (“@author needs you”, the review’s title). Not theirs: it releases it. A turn’s end doesn’t notify for this kind. `asked` holds that it’s been raised, so it’s once a turn of the person’s, after a restart too.
- **It never changes an agent’s own recovery.** This is the first need raised while its agent isn’t running. Offered, an agent that’s idle shows as needing the person, and one that failed keeps its state, since its retry looks for that. Released while it waits to try again or for its quota, what’s left is only what waits until answered, so a failure that asks nothing doesn’t start to ring. `releaseNeed` does that for every need, since a mention or a wake request now stays through such a failure too. Dismissing a failure that rang nobody makes the agent idle, so it takes what waited.
- **It ranks with wake requests,** after what the last turn asks. A review that waits for days doesn’t hide a newer form.
- **A need isn’t lost to a failure that asks nothing.** Where a turn clears the need (a new turn the person started, and a failure out of quota, trying again, or of a turn the harness started), it now becomes what still waits until answered (`nextNeed` with no turns) and not nothing. Today that drops a wake request too.
- **⌃J** orders by when an item was posted, as for any card, so an old review that just became the person’s comes first.
- **Whom it rings** is today’s `needFor`: the person who last wrote there. The tag “Waiting on you” is on everyone’s page.

## Every place that decides “this waits on the person”

Found by `grep -rnE "ASKING|answered"` over `shared`, `server`, `app/js` and `tools/uat`, and reading each.

| Place | Becomes |
|---|---|
| `shared/marked-items.mjs`, `waits` | `waitsOnPerson(it)`, or an AskUserQuestion’s. Its index also watches `REVIEW_KEYS` |
| `shared/thread-header.mjs`, `openAsk` | `waitsOnPerson`: “1 open review” and a thread’s line count the person’s only |
| `server/card-needs.mjs`, `needOf` | `waitsOnPerson`, for both kinds |
| `server/turn-needs.mjs`, `open` and `waiting` | `waitsOnPerson` |
| `server/restart-sweep.mjs`, `stillWaits` | `waitsOnPerson`, for both kinds |
| `server/block-show.mjs`, `server/block-update.mjs` (`asked`) | `block.asking` for other blocks; `nextTurn` for a review |
| `server/block-update.mjs`, `keptText` and `asksNoOne` | where the review stands (`standsText`) |
| `server/review-comments.mjs`, `addedText`; `server/turns.mjs`, `blockNow`, which gives `reviewedNote` (`server/adapters/guide.mjs`) its words | `standsText`, read as the turn starts |
| `server/block-update.mjs`, the answer to a revision (“it asks again at the newest point”) | whom it asked |
| `server/block-update.mjs`, `recordOutcome` | an accepted review takes an outcome without an answer of the person’s, and the page shows it |
| `server/review-person.mjs`, a refused send | “Your review wasn’t sent.” alone |
| `tools/uat/waiting-on-you`, `quiet-stretches`, `mid-turn-asks`, `room-checks-asks` | `waitsOnPerson` |

These read `ASKING` or `answered` and mean something else, so they stay: `followsConversation` (a new revision comes to the newest point, whoever reviews it), `withdraw` and `block-close` (what can be closed), `act`’s `locks`, `blocks.mjs`’s `track` (which revision the page drew), `item-lines` (the answer’s words), `updateBlock`’s refusal over an unread answer.

## A verdict for the revision it read

`review_block` takes `revision`. `staleReview(it, revision)` in `server/review-comments.mjs`, before anything is written, refuses the call whole unless it’s the review’s. Left out, it passes only on revision 1. When a turn started says nothing of which text an agent read: one that read revision 1 last turn, and is woken by an @-mention after revision 2, would approve 2 unread. So there’s one rule, the same on a host.

- **An older one:** “Nothing was added: @author revised plan to revision 5, and you reviewed revision 4. Read it with read_message { id }, then send your review with revision: 5.”
- **Left out:** “Nothing was added: plan is at revision 5. Send your review again with the revision you read; if that isn’t 5, read it first.”
- **A newer one:** “Nothing was added: plan is at revision 2, so there’s no revision 7. read_message gives its revision; an app’s version is another number.”

This replaces row 3.35 of [`review-cases.md`](review-cases.md), where an approval stood on the revision it read.

Wherever an agent reads a review, in `read_message`, `read_conversation` or what happened since its last turn, it starts with its revision and where it stands: “Revision 4. It’s rejected, and waits on author: critic asked for changes, perf approved.”

## Naming them

`server/review-required.mjs`, new.

- `takeRequired(block) → { block, names }` takes `required` out of the block before anything compares or stores it.
- `namedReviewers(apps, se, names) → { required } | { message }`. A name is read without its @ and in any case, and `you` is the person. Refused: “required names “critc”, who isn’t in this conversation. It can name critic, perf, and “you” for the person. The block wasn’t shown.” The author’s own name, or an empty list, says so in the same way.
- `newReviewers(apps, se, names, turn)`: a new review’s. One that names nobody waits on the person when they asked for the turn, or are alone with its author. In a turn that took nothing of the person’s, with other agents there, it isn’t shown, and the answer asks who decides. A host’s agent, which already read “sent”, is woken with it (the owner, 15 December 2026, [#1613](https://github.com/HJeon139/postbox/issues/1613)). In a burndown room an agent’s timer had it post a status update as a review, naming nobody, and it waited on an owner who was away.
- `addRequired(existing, names)`: an update’s. The same names, or none, change nothing. Other names once there’s a list, or once the person has sent anything on it, on any revision, are left out and the answer says: “plan still requires critic and the person: a review’s list doesn’t change. To change it, withdraw this review and show a new one.” The rest of the update stands.
- `leaveReviews(rt, conversationId, se)`, from `deleteSession` before it stops the agent, so nobody is told to ask it again: in every thread of the conversation, it comes off each other review’s list (`listWithout`), but for one it was the last on, or one where its request for changes stands: there it stays, marked `gone`. `requiredOf` counts it while its approval stands or its request waits on the author (#2554), and with nobody else to count, counts all who left. `dueOf` never asks it, nor, while its approval is missing, the person, whose own couldn’t accept the review, so the review waits on its author. Then `nextTurn`. If that leaves the review accepted, or waiting on its author for want of a reviewer (`nobodyLeft`: everyone on the list is gone, and no approval of theirs stands), its author is woken to hear so (`left`, with `accepted`), since no verdict will tell it, once `deleteSession` has removed the agent (`reviewerLeft`), which marks it `left` on each review it’s gone from. `gone` says only that nobody asks it any more; `left` says its removal succeeded, and only `left` tells anyone it left: a removal that fails partway leaves the reviewer marked `gone`, still in the room, and nobody told, an author that leaves meanwhile tells nobody of it, and the retry, which finds it gone already, tells once. An author that has left can’t act on it, so the agent that started it hears instead, by a notice that starts its turn, so an idle one reads it now. `authorLeft`, once `deleteSession` has removed the agent, marks its own reviews `deletedAgent`, and one it leaves waiting on a reviewer that has left (`left`) has its starter told the same way, so neither order loses it; a removal that fails first leaves its reviews waiting on it, and its starter untold, so a retry tells it once; a reviewer that leaves while its author is closing leaves the telling to the author’s own leave, so the starter hears it once. A starter the person stopped, whose temporary agents close with it (`delivery.stopping`, held by `stopChildren` until every one of them has closed, a close already under way included), isn’t woken: the notice waits for its next turn, as “The person stopped you” does, and so does an author the person stopped whose temporary reviewer closes with it. An author whose close fails stays, so it hears of a reviewer that left meanwhile itself (`authorStayed`). A starter that is closing too, or has gone, would never read it, so the notice goes on up to the agent that started that one, a gone one found by the conversation’s record of who closed it (`closed`), and with no agent left above, or an author no agent started, it’s a line for the person in the review’s thread (#2545).

In the catalog `required` is a list of up to 50 names. A host’s daemon from before it refuses the field in the call, and its agent shows the review without it, which asks the person. It’s updated before its agent’s next turn.

## What agents read

Three limits bind, measured on `main` with the video change in, and with these words:

| Limit | Held by | Before | With this |
|---|---|---|---|
| the guide, 9,250 characters | `tests/guide.test.mjs` | 9,244 | 9,250 |
| Antigravity’s rules file, 12,000 characters in the longest case | `tests/agent-worktree-folders.test.mjs` | 11,797 | 11,803 |
| the tool list, 49,152 bytes | `tests/block-json-schema.test.mjs` | 49,056 | 49,068 |

No limit moved. Sheet 6 brought its own cuts ([`architecture/review-updates.md`](architecture/review-updates.md), “What agents read”).

**The guide:**
> - A draft to approve → a review block { format: "markdown", content: the draft, required? }, and a one-line reply. required: ["you"] if the person asked to approve it, or decides; agents to judge it.

- It replaces the sentence on `previous`, which is in `update_block`’s description.
- “A write outside this conversation → first its draft in a review block **requiring "you"**, even when asked to create it; make the call once **they approve**”, or an agent could have another agent pass a pull request’s text.
- What every turn says of a room, outside those limits: “@mention one only when it must act next (a hand-off, a question; **not a review block’s required reviewers, whom the block asks**)”, in place of “a review”, which would have agents @-mention whom they just named.

**`show_block`:** “required: who must approve it: agents’ handles, “you” (the person, asked last) or both; left out, the person alone. It asks them: don’t @-mention them. The list can’t change.”

**`review_block`:** “revision: the one you read, needed past 1.” “verdict?: “approve”, “request_changes” with a comment, or “comment”, which hands it back undecided.” It loses “Only the person answers or reopens the block” and “shown on a waiting block”.

The room in the tool list comes from words said twice there, and from `revision` in a review’s block, which agents are offered and nothing reads (`forReview`).

**`standsText(it)`**, one function, in every event and answer: “It’s accepted: critic and the person approved revision 7.” “It’s rejected, and waits on you: critic asked for changes. perf hasn’t reviewed this revision yet.” “It waits on perf.” “It waits on the person.” No sentence Postbox writes about a review has an @, unless it tells the agent to @-mention that name: an agent that copies one into its reply wakes it. When it waits on the author it ends: “To hand it back, change the text, or answer each comment and set it to “resolved”, also when you disagree or have a question: a reply alone in an open one asks no one.” While the person’s request for changes stands, it ends instead: “Only a change to the text asks the person again: answers in their comments don’t. If you disagree, or need their answer before you change it, ask them with a choice or confirm block: a reply alone doesn’t ring them.” With an agent’s request standing too, it adds how to hand it back to that agent (#2573).

**A review’s line,** in a turn’s history and the read tools: “If you’re asked to review it, give your verdict with review_block { blockId: "it_4…", revision: 1, verdict }: a reply alone records none.” Postbox’s own ask names the tool to a required reviewer, but an agent the person asks in a message gets no such ask. In live rooms with one Codex model, such reviewers found the fault and said so only in a reply, a reaction or a new review of their own, so the review went on waiting with no verdict (#2939). The line is for an agent that could still give one: not the review’s author, nor one whose verdict stands, and not once the review is closed or accepted. It says “if you’re asked”, so that reading a review asks no one to review it.

## Several people

`you` is anyone in the room, with one exception: “Rejected wins”. The person’s record is worked out from each person’s own entries on this revision:

| Their entries | `you` |
|---|---|
| someone’s request for changes stands | asked for changes. It’s cleared by that person’s approval or by changed content, never by another’s |
| none does, and someone approved | approved |
| only comments | whoever’s comment the author hasn’t answered, first |

- **Whose turn it is:** the author’s while any of them waits for an answer, but for one who approved with a comment open, and while any of their requests for changes stands, until the content changes (#2573).
- **Another person’s approval** is kept, and the line shows both: “Robin asked for changes · Sam approved”. It leaves the comments of a standing request as they are (`settledByApproval`).
- **`standing(item, PERSON, personId)`** is that person’s own, for what their controls offer and what their send is taken as.
- **An entry with no `personId`,** from before this or from a Postbox that knows no one by name, is of whoever spoke next, or the sender’s own while nobody has. So nobody is locked out by a request that no one can clear, and whose it is never changes as others speak.
- **Whoever sends a review is known from then on,** as a message’s sender is (`People.seen`), so the others’ pages have their name.
- **If the one who asked is gone for good,** the author changes the text, or anyone dismisses the review.

## The page

`app/js/review-standing.mjs`, new: the tags, the line, and the name’s parts. It’s drawn by `review-head.mjs`, from `reviewState`, `waitsOn` and `reviewersOf`.

- The block has `data-review` (`review`, `rejected`, `accepted`, `closed`) and `data-waits="you"`, and the border’s color comes from those. Rejected and waiting on the person, it’s red, with the solid tag. Full screen, the box carries the same border.
- **No control in the header moves between states.** The title, the state and who it waits on are one group that shrinks, the title first, ending in “…”. The room it asks for is the same in every state.
- **The controls are one unit, at the edge:** the views, the revision menu, Dismiss and full screen. Too wide to fit beside the title, the unit goes to the next row whole, so no button is ever alone on one. Only a thread’s panel and a phone are too narrow for the unit itself, and there it wraps. The menu is as wide as its longest words, so a press on another revision moves nothing, and the block’s kind is left out where it doesn’t fit.
- **What fits decides it, not the window’s width.** Widths measured with one computer’s fonts failed on CI’s wider ones: full screen fell to a row of its own at 1280 px, and Dismiss moved. `tests/browser/review-head-fit.spec.mjs` holds it with text as it is, 10% and 20% wider. Nor is it a container query: with one, Home in a 10,000-item room took 3 layouts and not 2 (`tests/browser/home-cost.spec.mjs`), and a revision moved the line the person was reading.
- More than two names become “Waiting on critic, perf and 2 others”.
- **The tags and the line are words, not controls,** so going to a review still lands on what answers it (`app/js/answer-control.mjs`).
- `aria-labelledby` names the title, the state and who it waits on, full screen’s dialog too.
- **What the line says of each:** “approved”, “asked for changes”, “commented”, “hasn’t reviewed it yet”, “hasn’t reviewed revision 4 yet”, “didn’t review it when asked”, “wasn’t asked”, “left the conversation”, and for one that can’t start, “is out of quota” or “can’t start: its last turn failed”. The person: “You’re asked last”, until it’s their turn, but not once every agent on the list left with no approval standing (`nobodyLeft`), since then they aren’t asked. An agent’s request answered without changing the text: “critic asked for changes; author answered”. The person’s stays “You asked for changes” until the text changes, since it still waits on the author (#2573). Anyone not required who gave a verdict ends in “(not required)”. Another person’s entry has their name (`personId`, `state.people`), in the dimmed verdict’s reason too.
- The line wraps in a narrow window, and the draft’s place is held as for any update (sheet 4).
- **Before Submit, in the note that says what else Approve does:** on a review that doesn’t require the person, Approve says “It still waits on perf”, and Request changes “You’ll be asked to approve it too”. For an agent that left with its request for changes open, Approve names the author, who has it to answer: “It still waits on author and perf”. Once every agent on the list left with no approval standing, both say “It still waits on author”.
- An older revision on screen: the state says which it’s of, “Accepted · revision 7”.
- Closed: “Closed · accepted”, “Closed · rejected”, or “Closed” alone.
- `review-bar-summary` no longer says verdicts.
- A review whose agent left says “Its author left” and waits on nobody.

`act` takes who is asking, from the route, for `personId`.

**Approve settles only what the page showed.** Today the server resolves every comment of the person’s that’s addressed when the press lands, so one the author addressed a moment before is resolved with its words unread (the review of sheet 3). An in-place update makes no revision, so the check on the revision doesn’t catch it. The send carries `settles`, `{ id, comments }` for each comment the note before Submit counted: its id, and how many comments its thread showed. `settledByApproval` resolves those still addressed whose thread has that many, and leaves the rest addressed, which the count in the controls then shows. The number catches words added to a comment that was addressed already. A send without `settles`, from a page loaded before this, settles none. It’s read by the server alone: the author’s event says which were resolved, as today.

## The cases

Sheet 3a of [`review-cases.md`](review-cases.md), read as that one is. Tests are in `tests/review-required.test.mjs` (R), `tests/review-turns.test.mjs` (T), `tests/review-needs.test.mjs` (N), `tests/review-states.test.mjs` (S), `tests/review-required-left.test.mjs` (L), and `tests/browser/review-standing.spec.mjs` and `review-left-note.spec.mjs` (B).

| # | When | Then | From | Held by | Test |
|---|---|---|---|---|---|
| 3a.1 | A review is shown with no `required` | the person is required. It rings, goes quiet and is answered as today, and 3a.16 holds | Ruling | `requiredOf`, `nextTurn` | N |
| 3a.2 | It names @critic and @perf | both are asked at once, with no @-mention, and nothing needs the person | Ruling | `nextTurn` | T, N |
| 3a.3 | It names itself, someone not here, or no one | it isn’t shown, and the answer says whom it can name | Ruling | `namedReviewers` | R |
| 3a.4 | It writes “@Critic”, or “you” twice | as critic, and the person once | New | `namedReviewers` | R |
| 3a.5 | An update leaves the list out, or sends it as it is | it stays, and nothing is said | Ruling | `addRequired` | R |
| 3a.6 | An update sends another list | the list stays, the rest is applied, and the answer says so | Ruling | `addRequired` | R |
| 3a.7 | One with no list gains one, before and after the person’s verdict | before: they’re required and asked. After: the person stays the one required | Ruling | `addRequired` | R |
| 3a.8 | One of three approves | in review, and it waits on the other two | Ruling | `waitsOn` | S |
| 3a.9 | One asks for changes, the others approve | rejected, and it waits on the author | Ruling | `reviewState` | S |
| 3a.10 | A reviewer that isn’t required asks for changes | its author hears it, and the state is as it was | Ruling | `reviewState` | S |
| 3a.11 | Every required agent approves, and `you` is required | it needs the person, once, with one notice, though the author’s turn runs or ended long ago | Ruling | `nextTurn`, `reviewNeed` | N |
| 3a.12 | The person writes something else, another agent works, Postbox restarts, the author fails out of quota | it still needs them | Ruling | `needOf`, `nextNeed` | N |
| 3a.13 | They answer, the author revises it, or it closes | it doesn’t | Ruling | `reviewNeed` | N |
| 3a.13a | A reviewer that approved asks for changes while it’s the person’s turn | it’s rejected, and doesn’t need them | New | `standOf` | N |
| 3a.13b | The review’s need comes or goes while its author waits to try again, or for its quota | the retry still goes, and nothing else rings | New | `reviewNeed`, `releaseNeed` | N |
| 3a.14 | The content changes after one asked for changes and two approved | the one is asked; once it approves, the two; then the person | Ruling | `dueNow` | T |
| 3a.15 | The same, and one that approved had a comment it addressed | that one is asked first too | Ruling | `dueNow` | T |
| 3a.16 | The author marks every comment in a request addressed, with the text as it was | an agent that asked is asked again; the person isn’t, and it waits on the author until the text changes (#2573) | Ruling | `answeredBy`, `turnOfRecord`, `nextTurn` | T, N |
| 3a.17 | It marks one of two, in one send or in two | nobody is asked | Ruling | `withEntry`, `answeredBy` | T |
| 3a.17a | The author replies to a comment and leaves it open | nobody is asked, and the author was told how to hand it back | Ruling | `standsText` | T |
| 3a.18 | A reviewer answers “not yet” in its addressed comment | it waits on the author, until its update answers there. A title or another comment doesn’t | New | `answeredBy` | T |
| 3a.19 | The person resolves a reviewer’s comment | nobody is woken; the author’s next update passes the turn | Ruling | `answeredBy` | T |
| 3a.19a | The person resolves the one comment that made a reviewer first, once it was asked | it’s still asked, and the review still gets its verdict | New | `asked` | T |
| 3a.20 | Two reviewers’ entries, one answered | the answered one is asked now, while the other waits on the author | Today | `dueNow` | T |
| 3a.21 | A review is revised twice before a reviewer’s turn starts | one turn, on the newest | Today | `sameBlockAnswer` | T |
| 3a.22 | It’s revised while the reviewer reads | its verdict is refused whole, with the revision to read; then it reviews that one, in the same turn. So is one that names no revision, past the first, or one there isn’t | Ruling | `staleReview` | R |
| 3a.23 | Its turn ends with no verdict and no comment | its author is woken once, unless by then the reviewer spoke, or the review was revised or closed. A verdict, a comment or a newer ask: not | Ruling | `checkAsks` | T |
| 3a.23a | It only resolves its comments, with no verdict | the author hears that once, with whom it still waits on | New | `checkAsks` | T |
| 3a.24 | Its turn fails | the same, but not while Postbox tries again, nor twice once its tries ran out. A turn on a host that goes on after a restart is the same turn | Ruling | `checkAsks` | T |
| 3a.24a | It’s failed or out of quota when it’s asked, or while the ask waits | the line says so, and it reviews once it recovers, as at its quota’s reset, with nobody pressing anything; for a failure that needs the person, dismissing it is enough | New | `reviewersOf`, `dismissFailed` | T, B |
| 3a.24b | Two restarts lose the ask | the author is told at the start | New | `checkAsks` | T |
| 3a.24c | Its retry is called off, by another turn, a Stop or Dismiss | the author is told then | New | `checkAsks` | T |
| 3a.25 | The person stops it (Send now isn’t a Stop: 3a.23), or takes the ask out of its queue, or stops it with a newer ask behind | the line says so; the author reads it at its next turn, and isn’t woken | Today | `checkAsks` | T |
| 3a.26 | The chain is at its cap | the author is told, and the next change asks | Today | `nextTurn` | T |
| 3a.27 | A required agent is removed, and others are left | it’s off the list, and whoever is next is asked | Ruling | `leaveReviews` | R |
| 3a.27a | It’s removed with its request for changes standing, whether others approved or it was the only one | the review stays rejected, waiting on its author, and rings nobody. Once the author changes the content or answers the request in place, the agent comes off the list, and whoever is left is asked, or their approvals accept it, one from an agent that left since too. With nobody left, it’s as 3a.28 | New ([#2554](https://github.com/HJeon139/postbox/issues/2554)) | `leaveReviews`, `requiredOf`, `verdictAlso` | L, B |
| 3a.28 | It was the only one, and the review isn’t accepted yet | it stays on the list as gone, and the review waits on its author, who is told which agent left; the person isn’t asked, even once they asked for changes. An accepted one stays accepted and rings nobody, since only changed content clears a verdict; once its content changes, it waits on its author. With its author gone too, before or after, the agent that started the author is told, and woken, unless the person just stopped it: then it reads it at its next turn. A starter that is closing or gone hands it up the chain, to the person last (#2545) | Ruling | `leaveReviews` | R, B |
| 3a.29 | Everyone left had approved | accepted, and the author is woken to hear it | New | `leaveReviews` | R |
| 3a.30 | The author is removed, from a topic thread’s review too | it waits on nobody, takes no review, and can be dismissed | Ruling | `leaveReviews` | R |
| 3a.31 | A new agent takes the handle | it has no verdict and isn’t required | Ruling | `who` | R |
| 3a.32 | The person asks for changes on a review that names only agents | they’re required from then on, and the note said so | Ruling | `requiredOf` | R, B |
| 3a.33 | Accepted, and one of them asks for changes, or comments | rejected; still accepted | Ruling | `standing` | S |
| 3a.34 | Closed, then its content changes | in review, and everyone is asked as at 3a.14 | Ruling | `asked` starts empty | T |
| 3a.35 | Closed after it was accepted, or rejected | “Closed · accepted”, “Closed · rejected” | Ruling | `reviewState` | B |
| 3a.36 | Two people in the room, and one approves | it stops waiting on both, and the other reads the name | Ruling | `personId` | B |
| 3a.36a | One of two asks for changes, and the other approves | it stays rejected, the line shows both, and the one’s comments stay as they are | Ruling | `standOf`, `settledByApproval` | S, B |
| 3a.36b | Its author then answers without changing the text | only the one who asked is rung and reads “Waiting on you”; the other reads their name | Ruling | `needOf`, `review-standing.mjs` | N, B |
| 3a.36c | The one who asked approves, after the other did | the person has approved | Ruling | `standOf` | S |
| 3a.36d | Both asked, and one approves | it’s rejected still, and rings the other | Ruling | `standOf` | S, N |
| 3a.36e | The author addresses another comment of the person’s, or adds words to one, just before their Approve lands | the approval is taken, and settles only what the page showed; that one stays addressed, and the controls count it | New (the review of sheet 3) | `settles`, `settledByApproval` | R, B |
| 3a.37 | A write is held behind a commit while a reviewer is asked, an ask is lost, or the person’s need comes or goes | the same as once it lands | Today | reads of `pending` in `nextTurn`, `checkAsks`, `reviewNeed` | T, N |
| 3a.38 | A review from before this, answered ones from before #1143 too | its tags and line show; nobody is asked, and nothing rings. One that gains a list asks those on it, whatever they said before, if it’s their turn | Ruling | `standOf`, `addRequired` | N |
| 3a.39 | Each state, at 1440 and 375 px, light, dark, full screen, in a panel | as the approved look, with a 40-character title and eight reviewers too; no control in the header moves between states | Ruling | `review-standing.mjs` | B |
| 3a.40 | By screen reader and keyboard | the block’s name says the state and whom it waits on; nothing is announced, and the tab order is as it was | Ruling | `aria-labelledby` | B |

## Rows of `intent.md` this changes

The owner approved these words on 13 December 2026, and they’re in [`intent.md`](intent.md). Added words are in bold here only. Nothing else in a row changes.

**“Two tiers of ‘needs you’”**, after its second sentence:
> **A review that names its required reviewers needs you only when it’s your turn: once every agent it names has approved, and never if it doesn’t name you, unless you asked for changes. When the last agent it names leaves without approving, it goes back to its author, who can name another, and you aren’t asked; if the author has left too, it goes to the agent that started the author, and with none left, a plain line in the thread says so and nobody is asked. It notifies you then, whatever turn is running, and it stays while it’s your turn, though you move on to something else: until you answer it, its content changes, it closes, or an agent asks for changes after all.**

and at the end of its reason:
> **Reviews changed on 13 December 2026 ([#2221](https://github.com/HJeon139/postbox/issues/2221), [review-state.md](review-state.md)): every open review rang, one agent’s draft for another’s included, and a last approval can come when no turn of the author’s is there to end.**

**“Agents talk in the conversation”**, where it says what wakes an agent:
- Before: “and the only way it wakes another (13 November 2026, #481), apart from a reply that names no one going back to the agents that woke it (#1518), and the woken agent’s reply posts there too.”
- After: “and the only way it wakes another (13 November 2026, #481), apart from a reply that names no one going back to the agents that woke it (#1518) **and a review, which asks the agents it names as required reviewers when it’s their turn, and wakes its author with what they say, or that one didn’t answer**, and the woken agent’s reply posts there too.”

**“Blocks are append-only”:**
- Before: “An update that asks again (a choice, form, confirm or review left waiting on you) brings the block to the newest point”
- After: “An update that asks again (a choice, form **or confirm left waiting on you, or a review’s new revision, whoever reviews it next**) brings the block to the newest point”

**“Reviews batch your comments with a verdict”**, after its first sentence:
> **A review says in its header and border whether it’s in review, rejected, accepted or closed, and whom it waits on. Its required reviewers decide that, agents, you or both, and only changed content clears a verdict.**

and in its reason: **“A way to distinguish if a review is blocking on the user or if it’s mainly a coordination/review tool between agents” (the owner, 12 December 2026).**

**“Needs you has a look of its own: the ring’s pulse”**, after its first sentence:
> **On a review it’s also a solid “Waiting on you” tag and a strong border, where you read it.**

**“An answer is for the revision you saw”:** “A review shows its new revision’s number in its header, and says nothing more” gains **“of the change”**.

[`rooms-at-scale.md`](rooms-at-scale.md): the Re-review row becomes “Review asked”, with both ways it’s made, and the Review row gains “or that a required reviewer didn’t answer”.

## Departures from the approved part

| Approved | Here | Why |
|---|---|---|
| A stopped reviewer wakes its author | its author reads so at its next turn, and the line shows it | A Stop must leave the room stopped, as it does for a mention today. |
| Whose turn it is comes from the reviewer’s latest entry | from what’s left open of all its entries on this revision | A third comment hid the first two, and rang the person with their request unanswered. And “not yet” said in an addressed comment needs a word back: a new title passed the turn |
| `revision` left out is refused if the review was revised since the turn started | refused on any revision but the first | An agent woken later could still approve text it never read |
| An author can add a list until the person has given a verdict | until the person has sent anything | Else a comment of theirs could be passed by naming an agent instead |

## Accepted

- **One author turn a verdict,** as today. Letting those that wait share one saved up to half the author’s turns in the scripts below, and broke “every comment is heard once” in `tests/review-model.mjs`, so it’s a change of its own.
- **Removing an agent that asked for changes** no longer turns Rejected into Accepted: its request stands until its author answers it (row 3a.27a). A review closed as rejected goes on saying so. The person removes one, or it ends as a temporary agent.
- **“Waiting on you” is solid on a review with no list, too,** after it goes quiet: it does wait on you, and is in the agent’s “1 open review”. Only the ring stopped, as today.
- **A review’s header scrolls away** on a long draft. The state isn’t said again in the controls, since each thing is said once.
- **An agent’s approval settles whichever of its own comments are addressed as it lands,** even one addressed after it read them: `revision` doesn’t catch that, since addressing a comment isn’t a revision. The answer names the ones it resolved, so the agent can reopen one. The person’s approval settles only what their page showed (3a.36e).
- **An author that’s told it’s its turn and does nothing** isn’t told again. The header says it waits on it.

## Settled on the way

On 13 December 2026, each following from what the owner had ruled, who was told of all three:

1. **New code of the app under review is the review’s next revision at once,** not at its author’s next update of the review (“Only changed content”, whose content is the app’s code too, #2214), so no verdict stands on code that has changed (`server/app-review.mjs`):
   - The app’s version and the revision are one write, for every open review of the app in its conversation, whoever showed it. A data-only update, or the same code sent again, changes nothing.
   - Several `update_app` calls in one turn ask each reviewer once, for the newest: an ask starts as that turn ends, however it ends, so no reviewer reads code its author is still changing. One still waiting to start stands, and the person isn’t rung again while the review still waits on them. Postbox starting again ends the turn too, so the ask goes then.
   - A closed review stays closed: whoever closed it said it isn’t needed, and an app goes on changing. Its author’s next `update_block` opens it on the new code, as before (3a.34).
   - The app and its reviews come to the newest point together. With nothing after them they stay where they are, so a turn’s versions leave no line each.
2. **With several people, a request for changes is its own person’s to clear,** or changed content’s (“Several people”).
3. **Every review asks the person again** once their comments are all addressed with the text as it was, one with no `required` too. There it rings as a block of that turn does. Superseded for a request for changes by #2573: that one waits on its author until the text changes.

## What the probe showed

**On the code as built,** the same random rooms, against the same plain model: 900 rooms of 41 steps, 37,800 checked states with each room’s first, 449 restarts, 4,087 asks and 3,258 sends by two people, none broken. In a quarter of them a reviewer is on a host, played by the tests’ fake daemon: 340 of its turns ended there, and 96 restarts came while one ran. 217 times a quota reset, and 54 asks that waited for it started. 18 accepted reviews lost their only reviewer, and stayed accepted. The first run on it broke in 2 of 900: a turn that gave its verdict on one revision counted as an answer for the next, so when that ask was taken out of its queue, the author never heard. Broken on purpose, the built code fails the rooms too.

**Before it was built,** a throwaway version of the server side, on the real Runtime with its store on disk, against a plain model of the rules, on 13 December 2026. Its code isn’t committed.

- **900 rooms of 41 checked steps, 36,900 in all, with one to four required agents and two people: none broke a rule.** The steps: shown, comment, approve, ask for changes, revise, address, reply, resolve or reopen, withdraw, dismiss, a turn that ends, fails, meets a provider’s error or runs out of quota, a retry, a failure dismissed, Stop, an ask taken out of the queue, a list given later, an agent removed, a restart (287 of them), and the person’s message. In 2,560 of the steps one person’s request stood beside the other’s approval.
- **After each step:** the state is the model’s; whoever the model names has been asked once for that turn, and nobody else; the need rings whose request stands, or anyone; each agent it waits on has an ask waiting or in hand, or a retry to come, or its author has been told; “needs you” and “1 open review” are on exactly while it’s the person’s turn (a failed author’s own need shows first); and an ask never waits on an idle agent.
- **It catches a broken version.** Of 13, each with one rule taken out, 12 broke: from 1 room in 150 (asked agents not kept asked) to 82 in 150 (a revision that keeps who was asked). The one whose asks a restart loses broke in 27 of 100 rooms that restart often, where the right version broke in none of 100 with 417 restarts. The 13th, without `owes` reading `asked`, changes only when a stale ask is dropped, which the model doesn’t check: case 3a.14 holds it.
- **It must see the state, too.** Its first run of two people was clean with the rule taken out, since it compared only who was asked. Comparing the state, and with rooms where people do most of the talking, that version broke in 75 of 200.
- **Not covered:** writes held behind a commit (3a.37 is the build’s), the page, hosts and real agents.
- **What it found in the drafts:** a revision that left the person’s need on; an ask for an older revision that counted for the new one; a Stop that lost a newer ask; an author’s Stop that threw on a `no_review` entry; a stopped retry nobody told of; and an agent asked twice when one update named it and addressed its comment.

**Turns, against `main`’s rules,** in scripts with four reviewers, each naming or @-mentioning all four:

| Who asks for changes | Revisions | Reviewer turns: today, this | Approvals of the last revision: today, this |
|---|---|---|---|
| one, 9 times | 10 | 13, 16 | 1 of 4, 4 of 4 |
| two, 9 times | 10 | 22, 24 | 2 of 4, 4 of 4 |
| all four, twice | 3 | 12, 12 | 4 of 4, 4 of 4 |
| a different one each time | 10 | stops at revision 2; 40 | 1 of 4, 4 of 4 |

The extra turns are the approvals a change cleared, asked for once at the end. The last row is the worst case, the same 40 as asking everyone every time: each change clears an approval from the one who objects next. Author turns equal reviewer turns in each, as today, one a verdict.
