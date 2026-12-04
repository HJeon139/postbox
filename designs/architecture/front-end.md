# The front end: plain HTML, CSS and ES modules, no build

Part of [the architecture](../architecture.md). The page: plain HTML, CSS and ES modules, with no framework and no build, and the right pane beside a conversation.

**Decision.** Keep the shipped app framework-free with no build step, and add type checking and linting as development-only tools, so the app itself still needs nothing but Node to run.

**Does it make Postbox faster for you?** At load, yes:
- **First load.** The app is plain ES modules (156 in `app/js/`, about 940 KB uncompressed, on 12 November 2026) plus one stylesheet, served with gzip and ETags, so a reload revalidates cheaply (`server/served-files.mjs`). There’s no framework runtime, no hydration and nothing to download before the first paint, and a full reload of a long thread renders in well under a second locally.
- **While you use it.** The hot paths are re-rendering Markdown while a reply streams (batched once per frame, and only after the blocks it has closed, #850) and big tables. Neither depends on a framework.
- **The costs are ours, not yours.** We hand-write list reconciliation (`syncList`) and event wiring, which is where Stage 2’s bugs were. There are no compile-time types. Contributors used to a framework need a moment to adjust.

**What keeps it fast**
- Static files carry gzip and an ETag, as above.
- Every module is small enough to read in one sitting ([code-size.md](code-size.md)).
- Not built yet: virtualizing table rows above about 1,000.

## The transcript window

A page doesn’t hold every item of every conversation ([#508](https://github.com/HJeon139/postbox/issues/508)). A long conversation mounts only the items around where you are, with spacers standing in for the rest at about their height, and unmounts what’s furthest from the view past a ceiling of items or a budget of elements (`app/js/window.mjs`, #866, #1155). The page loads a conversation’s items by range as it draws them, rather than every item with `/api/state` (`server/items-routes.mjs`, #1155). An explicit view state, following the newest item or reading at an anchor, is changed only by the person’s input and re-applied after every change to the DOM (`app/js/view-state.mjs`; `designs/508/b1-view-state.md`). Within it, the view also holds the element at one point still (`app/js/view-hold.mjs`, #1326): reading, the one under the pointer, or at the middle of the view, so a picture loading or an app growing between that point and the anchor moves nothing you see there; following, a button the pointer moved onto, or a click already pressed, until the click is done, so new content never slides under a click. `tests/browser/hold-still.spec.mjs` measured 26 px and 248 px moves under a fixed point, and 27 px under a pressed button, before it. Still no framework and no build step. Detail: `designs/508/design.md`, “Browser”, and `designs/508/712a-skipped-items.md`.

**Revisit when** the UI gains shared editing or several people, or the hand-written reconciliation grows past what one file can hold. The first step then would be a small runtime library such as Preact with `htm`, which still needs no build step, rather than a full build pipeline.

## The composer floats

**Decision** (17 November 2026, [#1463](https://github.com/HJeon139/postbox/issues/1463), from the owner’s live room). The conversation’s composer floats over the conversation’s end as a card, not a band across the window. The composer has no surface of its own and lets the pointer through, so the conversation shows beside and below the card, and a click there reaches it. Only what it holds is drawn: the input card, with its shadow (`--shadow`), and each row that says something, on the page’s color. The composer stays in the flow at the window’s bottom (`position: sticky`), so at the end of the conversation the last message sits clear above the card. Under the card is one fixed 20 px row, which the hint takes when one applies and the quota line takes otherwise ([adapters.md](adapters.md), “Quota: each backend’s usage, in the composer”), then 4 px. Whichever shows also covers the 4 px gap above it, so from the card down to its words it’s one surface, and no half-line of the conversation shows between the card and the bars. `focus-clear.mjs` treats the composer’s column as what covers a focused control, and the card as what shows it’s on top. A thread panel’s composer floats the same way over the panel’s thread ([#1500](https://github.com/HJeon139/postbox/issues/1500), the owner’s ask: “the same consistent fix there”). Its foot is the last child of the panel’s scroll box, sticky at its bottom, with the rows under the card, and a side thread’s read-only note, on the color behind them (`--under`): the pane’s docked, the page’s when the pane is full screen. `focus-clear.mjs` keeps a focused control there clear of it, scrolling the panel, not the window.

**Revisit when** a row the composer holds needs to be read over a busy message: then that row gets a card of its own, as the input has.

## A press shows at once

**Decision** (4 December 2026, [#2102](https://github.com/HJeon139/postbox/issues/2102), the owner’s rule: when an action is pressed, the page responds at once, even if the server takes longer). The page never waits for the server’s answer before it shows that a press was taken, and one press is one request.

**What it rests on.** With the send route held 2 s, Enter changed nothing on the page, the text stayed in the composer, and a second Enter posted the message a second time, in a room of 60 items as in one of 28,000 ([#2083’s findings](https://github.com/HJeon139/postbox/issues/2083#issuecomment-7418538742)). The server’s own guard against a repeat keys on the message’s client id (#1138), and each press made a new one. Retry, Dismiss, Send now and Stop were applied once by the server, but showed nothing while they waited, and Send now’s second press ended in an error for a send that had worked.

```mermaid
sequenceDiagram
  participant P as The person
  participant C as The composer
  participant S as The server
  P->>C: Enter
  C->>C: The draft leaves, and a “Sending” row shows, in the same frame
  C->>S: POST the message, with its client id
  P->>C: Enter again: nothing left to send
  S-->>C: 201, or a refusal
  S-->>C: The message, on the stream
  C->>C: The row goes when the message is on the page; a refused draft comes back
```

- **A message leaves the composer with the press** and shows as a “Sending” row above the input, where a message waiting for the connection already shows (`app/js/outbox.mjs`, `offline-queue.mjs`). The composer is free at once, so another message can go while the first waits. The row stays until the stream has brought the message, not only until the server answers: a store that holds its events while it writes a snapshot answers first and sends the message later.
- **What doesn’t go comes back.** A message the server refuses returns to its thread’s draft, with its files, ahead of anything typed since, and the notice says why, as before (`app/js/draft-back.mjs`). A `/` or `!` line that goes to the server leaves and comes back the same way.
- **A control that writes takes one press until its write is answered.** Every write goes through `api()` (`app/js/client.mjs`), which holds the control whose click made it (`app/js/press-once.mjs`): it says it’s busy (`aria-busy`) and is dimmed as a disabled control is (`aria-disabled`), keeps the keyboard’s focus, and a click on it meanwhile reaches no handler. A failed write frees it at once. An answered one frees it when the stream brings the change it made, or after 1 s. One never answered frees it after 10 s, so nothing is held for good.
- **The composer’s own send holds nothing.** It empties with the press, so its Send takes the next message at once, by the button as by Enter: its requests go through `ask()`, which holds no control, as does a POST that only reads (a backend’s list of models, asked for as a sheet opens). A conversation’s sends go one after another (`app/js/send-chain.mjs`), so two sent quickly post in the order they were sent, while the server answers each. Not one that fails for want of a connection: it waits in the outbox and is tried again a second later, and a message sent meanwhile posts ahead of it, as on `main`, where both went at once.
- **The layout stays still under a press, for as long as a double press takes** (`app/js/press-still.mjs`; `designs/developing.md`, “Design habits”, 12: nothing moves a button under the pointer). A press redraws the page, and two redraws put another action where the pressed one was: a failed reply’s or a host card’s Dismiss went and Retry or Resume slid into its place, and the composer’s Send became Stop. The second press of a quick double then fired it (the review of [#2103](https://github.com/HJeon139/postbox/pull/2103): two real clicks 120 to 300 ms apart resumed a dismissed turn and stopped the reply just started). So Dismiss’s place stays empty for about a second (`SLOT_MS`), and the composer’s Send stays Send for 100 ms (`SEND_MS`, the owner’s ceiling on how long Stop may be out of reach), each ending sooner at a move of the pointer a few pixels from where it pressed, a press elsewhere, the mouse leaving the page or a key pressed. Then the page draws what it would have, and a press there is meant. A press of the mouse, a pen or a finger holds; the keyboard’s doesn’t, nor does a Send with nothing to send. What the 100 ms costs, by the owner’s choice: a second press on Send later than that (most double clicks are 150 to 300 ms apart) lands on Stop once the reply has started, and stops it. A list whose next row comes up with the same action (the queue’s Remove and Send now, the next agent’s Stop) isn’t held: pressing again there is what clearing the list means. No press is dropped by where or when it lands: an earlier guard by time and place dropped presses a person meant, with no sign, and was taken out.
- **The server still decides what is applied once:** a message by its client id, and every other action by its own state (a card already answered, a queue entry already sent). The page’s guards only stop the second request from being made.

**Revisit when** a write’s change takes longer than 1 s to reach the page often enough to matter, a control needs two writes in flight at once, or another pair of redraws turns up that puts a different action where a press just was: it gets a held place of its own (`press-still.mjs`), never a rule that drops a press.

## The right pane

A thread and the Work view ([work-ledger.md](work-ledger.md)) are the conversation’s side views in the right pane ([`app/js/pane.mjs`](../../app/js/pane.mjs)), beside one another or alone, not pages of their own. What’s open is in the address after the conversation’s path, so a reload restores it and the views change in place without rebuilding the transcript:

```mermaid
flowchart LR
  A["#/t/conv/side/thread?work&turn=t1&full=work&at=item&m=message"] --> R[route]
  R -->|sideId| T[thread view]
  R -->|work, turn| W["Work view: compact form (mountWorkPane)"]
  R -->|"full=work, at"| F["Work’s full form (mountWork), in its place"]
  R -->|full=thread| TF["the same thread, fixed over the window"]
  R -->|m| M["the message, in view and focused (focusAddressed)"]
  T & W --> P["pane: one view, or split by a divider"]
```

- `work` opens the compact form, `turn` scrolls it to a turn’s line (or, full screen, shows that turn alone), `full=work` or `full=thread` shows that view full screen, and `at` opens one item in full-screen Work. `m` names a message in the thread the address shows, which the page goes to and focuses (#168); what opens beside it is decided in one place, `messagePane` in [`app/js/pane-route.mjs`](../../app/js/pane-route.mjs): its thread, and the Work left open in its conversation where the window has room for it. Without `full`, an `at` that names a room asset or a changed file opens it in the compact form’s viewer (`app/js/work-viewer.mjs`, #1446).
- **One contract for a pane view:** a compact form in the pane and a full form over the window, with the app frames’ full-screen icon (#45) in its head. Full screen doesn’t move or rebuild the view: pane.mjs fixes the view’s own element over the window (`pane-full`), makes it a modal dialog while it lasts (Tab stays in it; Escape or the icon ends it, with focus back on what opened it: the icon, or the item chosen in the pane), and Work swaps its body for `mountWork`. So a thread keeps its composer draft, its scroll (#88’s anchor holds through the width change) and a streaming reply. App frames keep their own full screen (#45). 
- Opening and closing Work replaces the address instead of adding to the history, and the browser remembers per conversation that Work was left open (`pb-work-<id>` in `localStorage`), so a link to the conversation, one of its threads or one of its messages opens it beside them again, in a window with room for both (below that, the conversation opens on its own: “Room for the conversation”, below). A thread left open is remembered the same way (`pb-side-<id>`, #122), in [`app/js/pane-route.mjs`](../../app/js/pane-route.mjs): coming back from another conversation opens it again, while it’s still there, and closing it while you stay in the conversation forgets it. The divider’s place is kept the same way (`pb-pane-split`). All four (`pb-work-<id>`, `pb-side-<id>`, `pb-pane-split` and `pb-pane-w`) are this browser’s conveniences, not state anyone else needs.
- The pane’s width is `--pane-w`, which `pane-width.mjs` sets. A handle on the pane’s left edge changes it (#86): a separator that ← and → move by 16 px, Home and End take to the pane’s minimum and to the most the column’s minimum allows, a drag moves, and a double-click puts back at 440 px. Its width is kept like the divider’s place (`pb-pane-w`), and app frames, as wide as the transcript, resize with it.
### Room for the conversation

From #197. Beside the pane, the conversation column (`.main`, with its padding) never gets narrower than 640 px (`COL_MIN` in [`app/js/pane-width.mjs`](../../app/js/pane-width.mjs)). Measured on 23 October 2026 in Chrome with the demo seed: the composer’s text box is the column less 207 px, and a reply’s text the column less 48 px. #197 found a 129 px text box (a 336 px column) unusable. At 640 px the text box is 433 px, about 60 characters, a reply’s text 592 px, and the composer’s hints take three lines (four below a 520 px column). To keep the column, the rail hides first (#7), for as long as the pane is open (`rail-auto`, which leaves the person’s own choice, `pb-rail`, as it was); ⌘\ shows it again for that while. So at 1280 px an app beside a thread gets 792 px, where #7 measured about 590 px with the rail open; the rail hides wherever the pane needs its room, below 1,328 px with the pane at 440 px, rather than at #7’s fixed 1,440 px. Where the pane’s minimum doesn’t fit beside the rail (below 1,208 px), the rail stays hidden, and its button says why rather than pushing the pane full screen over it. Then the pane gives up width, down to its own minimum of 320 px. Every width here is the page’s, without a classic scroll bar (`document.documentElement.clientWidth`), which Windows, Linux and some macOS settings take from the window. Where even that doesn’t fit, the pane’s view opens full screen instead (the view opened last, as `full=` shows it), while the address still says only what’s open, so a wider window puts the pane back beside the conversation. Escape there brings the conversation back by closing what’s open, since there’s no pane to go back to. Below 768 px the pane covers the conversation.
