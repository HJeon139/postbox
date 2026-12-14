# What the person is reading stays where it is

**Status:** built, 13 December 2026, for sheet 4 of [`../review-cases.md`](../review-cases.md), “Your place inside a comment” (#2217).

A person reads in a box that scrolls: the conversation, a thread’s panel, or a review full screen. Agents draw blocks again in it, and what’s drawn changes size late. This says who keeps the person’s place through that, and how.

## The rule

Each box that scrolls has one owner of the place, and the owner holds one element. In this order, it is:

1. a control a click is on its way to: pressed, or the mouse moved onto it;
2. the field the person types in, while any of it is in sight; or the control that shows the keyboard’s focus, while it is and a key is what they used last: someone who moves by keyboard reads where the focus is, until they move the mouse onto what they read, press it or turn its wheel, and again at the next key;
3. what a link or a button took them to, while any of it is in sight, until they scroll, or 1 or typing is there;
4. what’s under the mouse;
5. what’s at the middle of the view.

With something over the page, as a sheet, what was held still is, while it’s in sight. While the conversation follows its end, only 1 holds, and otherwise the end does, until the person opens a field in it or types in one, by mouse or key: that stops following, so 2 holds and the messages that arrive don’t take the field away. Once they’ve sent what they typed (a form, a review, or the answer on a permission card), the view follows the end again, so they see what the agent says to it, unless they’ve scrolled since, or weren’t following it when the field opened. A draft they save or cancel sends nothing and moves nothing: the view stays with what they read until they send it, or go to the end themself. The message box isn’t in the conversation, so writing there goes on following.

The rule is in `app/js/reading-rule.mjs`. What the person did last wins in 2, since focus stays shown where a key left it: a reply sent by key leaves it on its thread’s Reply, and they then point at a comment above and read on there. Held first whatever came after, as it was at first, the button took that comment 110 to 146 px away with the next two replies. The keyboard’s focus on a control doesn’t end 3, though typing does: a link followed by Enter keeps its focus.

The page can’t know where someone’s eyes are. With the mouse resting on one thing and the eyes on another, something added between the two moves what they read. With the mouse left on the thread below the reply they read, two replies between them move that reply up by their height, 110 px. A rule for when a resting mouse stops counting was tried, and it let a button slide from under the mouse, so there is none.

## What moves or holds the place

`grep -rnE 'scrollTop|scrollBy|scrollTo|scrollIntoView|overflow-?anchor|scrollHeight|preventScroll' app/js app/*.css` finds each, and who calls it.

| Code | What it does | When it lets go |
|---|---|---|
| `view-state.mjs` (`follow`, `holdAnchor`, `onScroll`, `pointed`) | puts the view back on every change of size: the end while following, else the held element, else the top of the message across the middle (the anchor) | the person’s scroll takes a new place |
| `view-hold.mjs` (`takeHold`, `heldNode`, `holdNode`, `keep`) | the held element, by the rule above, found again by its note once its review is drawn anew | nothing of it is found: its message’s top is held from then on. Not taken beside a message the browser hasn’t drawn |
| `review-full-hold.mjs` | the same for a review full screen, in its own box | the box leaves the page |
| `review-full.mjs` | keeps the full-screen box on the page, so a scroll on its way isn’t lost | – |
| the browser’s scroll anchoring | off in the conversation, the panel and a review full screen, on in sheets | – |
| `sheet-hold.mjs` | an agent sheet’s body: holds what’s under the pointer | the person’s scroll, or a pointer move, takes a new place |
| `view-jump.mjs`, `view-jumpable.mjs` (`jumpTo`, `jumpBack`, `pin`) | go to an element, then hold it | the person’s scroll, a click on its way, or typing |
| `review-threads.mjs` (`redrawn`) | a thread opened or closed by the person: its line stays where it is (`jumpBack`) | as a pin |
| `side-open.mjs` | a thread’s panel opens at its review’s top, again each time the review grows; once the person acts, where the review was then | the view reads there, or a newer message comes |
| `window.mjs`, `window-extend.mjs`, `window-shrink.mjs` | messages joining or leaving above move the view by as much (`carryView`), or it’s taken anew after a long leap (`holdView`) | – |
| `review-full.mjs` (`backInPlace`) | a review that moved while full screen goes back where it was on the screen as it closes (`jumpBack`) | as a pin |
| `view-smooth.mjs`, `view-state.mjs` (`scrollToEnd`) | to the newest message | the person’s scroll |
| `focus-clear.mjs` | scrolls what Tab reached clear of the composer | once |
| `focus-back.mjs`, `rerender-state.mjs`, `review-comment-box.mjs`, `block-focus.mjs` | give focus back after a redraw, with no scroll | – |
| `composer-size.mjs`, `window-keys.mjs`, `table-scroll.mjs`, `work*.mjs` | the composer’s height, Home and End, a table’s own scroll, Work’s own page | not the place read in a review |

Until this, a review had a second hold of its own: the draft line nearest the **top** of the view, found again after an update. It knew draft lines and not comments, so in a long thread it held the first line below the thread, and whatever was added to the thread moved the reply being read up by as much, 110 to 183 px for two replies in 32 of 32 tries. And it held the top of the view while the conversation held the mouse or the middle, so what was under the mouse moved.

## The design

The hold carries a note of what it holds. When the block is drawn anew, the hold finds the same thing in it by the note and puts it back. No redraw has to say it happened: the conversation already hears every change in itself (`v.changes`), and what was held is off the page.

```mermaid
flowchart TD
  H["the hold: an element, where it is in the view,<br/>and a note of what it is"]
  R["anything replaces the block"] -->|"the held element is off the page"| F["found again by its note<br/>review-mark.mjs"]
  F --> P["put back, in the same task"]
  Z["a size changes: a diagram, an image, the window"] --> P
  U["the person’s scroll"] -->|"added to where it is, then taken anew"| H
  C["the person’s click or key draws the block"] -->|"the control they used is held first"| H
  P --> H
```

### One owner, and its signatures

```js
// review-mark.mjs: what marks one thing in a review, and that thing again.
/** Notes the text a review’s block was drawn from, so a line is followed into the revised one. */
export function drawnOn(block, text) {}
/** A note of el, in a review: what it’s in, where in that it is, and what’s in sight beside it. Null elsewhere. */
export function noteOf(el, sight) {}
/**
 * What was noted, in the block drawn anew: the element, and how much lower than what was held it starts. top, when
 * nothing that was in sight is left: the line it was on, to go to the top of the view.
 * @returns {{ el: Element, by?: number, top?: boolean } | null}
 */
export function findMark(note, block) {}

// reading-rule.mjs: the rule, for both kinds of box.
export const onItsWay = (el) => {};      // 1: a click on el is on its way
export const holdsFocus = (el) => {};    // 2: a field, or a control that shows the keyboard’s focus
export function readFrom(over, middle, at, allowed) {} // 4 and 5

// view-hold.mjs: the conversation’s owner, and the panel’s.
export function takeHold(view) {}        // takes the place, with a note
export function heldNode(view) {}        // what’s held, found again by its note once its node is gone
export function keep(view, el) {}        // el is held, if it’s in sight and the view isn’t following

// view-state.mjs: what a view is made with, so the view itself knows nothing of a review’s marks.
export function mountView({ el, inPanel, nodes, was, marks: { note, find } }) {}

// review-full-hold.mjs: the owner of a review full screen, by the same rule and the same notes.
export function holdFull(box) {}         // in box from now on, and in no other

// view-jump.mjs: whichever owner el is in.
export function keepUsed(block) {}       // what the person used in block is held, as what it asked for is about to be drawn
export function jumpBack(el, top) {}     // el is put back at top, and held
```

Sheets are left as they are (`sheet-hold.mjs`): no row is about them, and their hold works beside the browser’s anchoring, which full screen turns off.

Outside a review nothing is noted, so a plain message, a choice or a form drawn again holds its message’s top.

### What marks one thing

A note goes only by what marks one thing, never by words two things can share:

1. a comment, the person’s own draft comment, a thread’s line or its row of buttons (`data-part`), a comment box with its buttons, a line a diff shows removed, by the number it had, or the review’s controls: the innermost of them. A thread, and what has no mark of its own in it, go by the thread’s line;
2. a run of the draft, by its line and column, followed into the revised text (`followLines`). In a line the revision changed, its column can be another run’s now, so it’s the line’s start that’s followed, with what’s held as far below it as it was. An element that holds a line’s runs, as a heading’s empty end, is on that line, and so are a line’s number and the Comment button beside a selection.

A control’s name isn’t one of them, though it was tried: “Reply in critic’s thread on line 89” is another thread’s once the lines move, and two draft comments on a line have the same Delete. The view then went to the other one, with it under the mouse.

What’s held is then the same spot inside that thing, by its place there, when the same words are there. So the paragraph being read in a long comment is held, not the comment’s start: what sizes between the two, or wraps anew with the width, doesn’t move it. Failing that, it’s the thing’s start, as far off as it was.

If it’s gone, the nearest of what was in sight beside it is held where it was: the comment before it, sent or a draft, in its thread or one just above, then the draft’s line its thread was on, then the line after the thread. A line the revision changed isn’t one. If none is left, nothing the person saw is, and the line the thread was on goes to the top of the view.

A note is looked for once. If nothing of it is there, it’s dropped, and the message’s top holds.

Three marks are there for this alone: a `data-part` on a thread’s row of buttons, the person’s draft comment’s `data-drafted`, which is its own while the page is open, not its place in the draft, and `data-line` or `data-old` on each row’s gutter in Lines, in a closed review and an older revision too. The walk from a thread to the lines beside it stops at the first row either way, and at the block.

### What’s measured, when, and what it costs

| When | What’s read | Layouts |
|---|---|---|
| The place is taken: a scroll, the mouse, the field | the element’s rect and its message’s, and in a review up to seven more for the note and what’s in sight | none: the page is laid out by then |
| The block holding the place is drawn anew | the found element’s rect, before and after one scroll | one an update |
| Another message, or a review not being read, is drawn again | `isConnected` | none |
| A size changes | the held element’s rect, from the one observer the view has | none |

Measured on a first version and on v5.26.0, which had the review’s own hold, five runs of each in turn, the middle one:

| Review | Layouts an update | Script an update, ms (v5.26.0) | Script a wheel turn, ms (v5.26.0) |
|---|---|---|---|
| The conversation, 60 lines | 2, as before | 2.0 (2.1) | 0.23 (0.25) |
| The conversation, 3,000 lines | 2, as before | 44 (46) | 6.0 (6.5) |
| The panel, 60 lines | 1, as before | 2.0 (2.1) | 0.20 (0.24) |
| Full screen, 60 lines | 1, as before | 2.0 (1.9) | 0.13 (0.20) |
| Full screen, 3,000 lines | 1, as before | 45 (46) | 1.7 (3.5) |

A wheel turn lays nothing out, in any of them.

It’s put back in the same task, not once a frame. That goes for a diagram or a video too, which stays on the page as its block is drawn anew around it: the browser hears a turn of the wheel before it hears of new sizes, so a turn in that frame would take the place anew from where the page stood. Waiting for the frame would save layouts in a burst, but until then the page stands where the person never saw it: a press lands on something else, a page that got shorter clamps the view, and a tab that isn’t shown has no frames.

The note is found in the lines of the one review drawn again, as drawing it is. Nothing is read per message, thread, comment or revision of the history.

### How it meets the rest

- **The browser’s scroll anchoring** goes off in the full-screen box, as it is in the conversation and the panel: its scroll would count as the person’s.
- **The person’s scroll.** One the page hasn’t heard of yet is added to the place before anything else is done with it, in every one of these functions. So an update in the middle of a wheel turn, a drag or a key’s steps takes nothing from it.
- **A page that comes up short,** as while a diagram below hasn’t drawn, stops the view at its end. The conversation and the panel keep the room there, and their anchor goes back once there’s more (#837). Full screen keeps what it holds, and goes back too.
- **Several updates at once,** or in a tab that isn’t shown, are each put back as they come, so “in sight” is always what the person saw.
- **A field that opens** shows whole, with its buttons, where there’s room for it: clear of the message box in the conversation and the panel, and of the review’s header and its controls full screen, by where those are then (`focus-clear.mjs`). The browser counts what they cover as in view.
- **Full screen** has an owner of its own from opening to closing, which stops once its box leaves the page. It holds a jump’s target as the conversation does. The conversation’s owner never takes an element inside it. “In sight” is between its header and its controls, which stick to the edges and are never held. The person’s own redraws keep the box, as an agent’s do: replaced, the view went to the top, 3,825 to 6,588 px away. A video in it plays on (`keepLive`, [`review-media.md`](review-media.md)).
- **The person’s own redraw** holds the control they used, so a choice of view or revision by keyboard doesn’t move its own header away. A thread opened holds its line, “Show more” the comment before it. Where the page ends sooner for it, as when a comment box closes at its end, they read on from where that leaves the view.
- **Late diagrams, math and images** change a size, and the owner puts the element back. A message that reaches past an edge of the view is held though the browser hasn’t drawn its neighbor there, since none of that neighbor is in sight.
- **The conversation’s paging** moves the view by what it put above (`carryView`), apart from the place and the person’s unheard scroll.
- **A review that moves to the end** takes the person along if it’s across the middle of the view or they’re typing in it, as [`../review-experience.md`](../review-experience.md) has it. That goes by what’s held, since the focus leaves with the old block. A mouse resting on it doesn’t. At the end there can be no room below to put it back where it was, so it’s as near as there is. Where the newest message isn’t on the page, its line that says it moved holds the place.

### Full screen when its review is past what’s loaded (4.7)

A revision can move the review past the loaded messages (`item-ranges.mjs`). `rerender` in `thread.mjs` then draws it from what’s kept of those past the end (`showBeyond`), which never drops the one full screen. Closed, the line that says the review moved is where the review was, with the focus on it.

### A panel that opens at its review’s top (4.12)

`side-open.mjs` watches the review’s node. When that’s replaced, it goes on with the newest message’s node, if it’s the same message.

If the person clicks or types before that, what they see stays where it is: from then on, the review is put back where it was as they did, not at the top, until the view reads there and its owner holds it. Let go instead, the view followed its end as the diagram came, 410 to 660 px past the review’s top.

### What a screen reader is told (4.8)

`redrawnFull` keeps the message’s `aria-posinset` and `aria-setsize`, its place among the messages. No hold moves the focus.

## What it doesn’t do

- **The page reconnects while a review is full screen:** the view goes to the review’s top, as it did before.
- **A review moves to the end while the mouse only rests on it:** what the person reads in the next message moved 8 to 174 px, as it did before.
- **What’s put in above Submit or a verdict,** as an outcome of a review already answered, or a row that wraps when “1 open” first appears: the button moves down by its height, 7 to 54 px, as it did before. The controls are one marked thing, held by their top.

## Each row, its function and its test

| Row | Held by | Test, in `tests/browser/` |
|---|---|---|
| 4.1, 4.6 | `noteOf`, `findMark`: a comment | `review-reading.spec.mjs`: reply 20 of 40 as agents reply in its thread, above it and in every one, with the mouse on it and away, in each place and view |
| 4.2 | the same, on an older revision | there, as threads above and below finish |
| 4.3 | the same, and `followLines` | there, a revision that adds six paragraphs above |
| 4.4 | `findMark`’s two fallbacks | there, a thread that leaves with its line in sight, and one longer than the view |
| 4.5 | `heard`, in every function that takes or puts back | there, twenty wheel turns with two updates among them; arrows and touch in `review-wheel-race.spec.mjs` |
| 4.7 | `rerender`, `showBeyond` and `backInPlace` | `review-reading-full.spec.mjs`: after Home in a room of 700 messages, two revisions, 25 more messages, another revision, then Escape |
| 4.8, 4.21, 4.22 | `redrawnFull`, `review-full-hold.mjs` | there |
| 4.9 to 4.11, 4.15 to 4.20 | the rule, `keepUsed`, `jumpBack`, `outdated` | `review-reading-acts.spec.mjs`; and in `review-reading-controls.spec.mjs`, a control found as itself among others that read the same |
| 4.15, by key and then by mouse | `holdsFocus` | `review-reading-last.spec.mjs` |
| 4.23 | `readsField`, `focus-clear.mjs` | `review-fields.spec.mjs`: each way a field opens, in each place |
| 4.24 | `readsField`, `answered` in `view-state.mjs` | `review-fields-sent.spec.mjs`: a form, a review and drafts; `permission-cards.spec.mjs` |
| 4.12, 4.13 | `side-open.mjs`, then the panel’s owner | `review-topic-open.spec.mjs`, with the diagram held back |
| 4.14 | `keepRoom` | `review-shorter-at-end.spec.mjs`: a review that loses under half the view’s 900 px, and one that loses more |
| Cost | `noteOf`, `findMark` | `review-reading-cost.spec.mjs`: layouts an update and a wheel turn at 60 and 3,000 lines, and a note that isn’t found while an agent streams |
