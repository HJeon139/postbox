# #712a: the page skips the items off screen

Part of #508's lane: a long room should perform like a small one. #712a is the page's half, and #712b (the reducer's lookups) is the script's. The reviewed design was revision 2 of the #712 note, with critic's six conditions and the jump addendum. This file records what was built, and where it differs from that design.

## The rule

- **Every item stays mounted.** `.transcript.cv-skip > .item` gets `content-visibility: auto; contain-intrinsic-size: auto 71px` (91 px under 600 px). Those are the median item of a generated 1,000-item room (`app/workbench.css`).
- **The browser skips the layout and paint of items off screen.** It lays each one out at the estimate until it draws, and then remembers the item's real size.
- **Nothing is unmounted,** so focus, drafts, app frames and find-in-page keep working. Find-in-page draws the item it finds, as the browser does for a skipped item it matches (`view-skipped.spec.mjs`, “find-in-page finds a word only a skipped item has”).
- **Where it applies:** only where `CSS.supports('content-visibility', 'auto')` (`app/js/view-skip.mjs`), and only in the main pane. With skipping on, the side panel fails #837's two near-end cases at 1280 px (`work-pane-thread.spec.mjs`), so it lays out every item. The likely cause, not proven: going full screen and back changes the panel's width, and its items in view draw at the new width over the frames after, clamping the view a second time once the new size is seen.
- **An item with a fixed descendant is never skipped:** a full-screen review, a full-screen app, or an app's check frame (`:has(.rv-full, .app-full.fullscreen, .check-frame)`). Skipping contains layout and paint, so the item would become the box those are placed in.

## Keeping your place (B1b's view state)

- **Each draw is heard.** An item drawing for the first time changes size, and the view holds its anchor through `follow()`. The view hears that from the transcript's ResizeObserver, and from `contentvisibilityautostatechange` on the transcript, in capture.
  - **Why the event is needed:** while following, the transcript holds the room below its newest message. When this listener came in, that room was bottom padding (`--held`), and an item drawing inside it changed nothing the observer saw, so the anchor would go stale, and the next resize would apply the stale correction as a scroll. `composer-grow.spec.mjs` "#422: scrolled up" fails without the listener: the message you read moves 27 px.
  - **The held room is the transcript’s own bottom margin since #1150.** A custom property on the transcript, as `--held` was, is inherited by every element in it, so setting or clearing it restyled them all, once per new message: 614,000 elements and 1.2–1.5 s a time in the person’s Firefox profile. A margin of its own restyles only the transcript (`held-restyle-cost.spec.mjs`).
  - **The held room gives back what grows into it** (#1464). A running reply shrinks and grows back over and over as its steps fold; added to and never given back, the held room grew with each round, and following scrolled into it until the page showed only empty room. `follow()` now takes the newest message’s growth from the held room first, so it’s never more than one shrink; growth above it, such as a picture loading, keeps the room, so the newest message doesn’t slide under the pointer. And since a shrink and regrowth in one frame leave nothing lost to measure, a move up while following is that clamp when the page is longer than the view held, its newest message is the same, and the view still reaches it (`clamped()`). Any other move up is yours, with input or none: Tab, a screen reader, find and `scrollIntoView` scroll with no input the page hears.
  - **Nothing is observed per item.** Revision 2 observed each drawn item; the draw event alone is enough.
- **A jump makes its target the anchor.** `jumpTo(el, block)`, in `app/js/view-jump.mjs`:
  - it measures the target with its item drawn;
  - it puts the target where `block` says, in the part of the view you can see, below the main pane's sticky top bar;
  - it pins the item as the anchor (`pin()` in `view-state.mjs`) until you scroll, so the items it passed can draw at their real size without pushing it away.
  - **The item stays drawn until painted,** so a target deep inside a tall item isn't skipped again.
  - **Every jump to an item goes through it:** seven sites in `app/js/`, and the UAT runner's own jumps. `tests/view-jump-sites.test.mjs` fails on any `scrollIntoView`, or any `focus()` without `preventScroll`, outside the allowed list.
- **A message appended while you follow is drawn at once,** one at a time (`drawNewest`, `app/js/view-skip.mjs`), so the view goes to the end once, at its real height. Drawing the next lets the one before be skipped again, so a burst of replies doesn't stay drawn.
- **A burst of new items and redraws while you follow costs the page by frames, not by event** (#2114). Each read of the page after a change lays it out whole, and one event cost 6 to 7 ms. The first new item in a frame still follows at once; the rest of the frame’s items and every redraw wait for one follow at the frame (`app/js/view-frame.mjs`). Until then a redraw holds the transcript at the height the view last measured (`min-height`), so a shorter redraw can’t clamp the view before the follow (#903). `burst-layout-cost.spec.mjs` counts Chromium’s layouts per burst.
- **A redrawn item keeps the draw state of the one it replaces** (#1246), so its words read at once on screen and nothing is laid out off screen. The view goes by what the browser last said of the old node (`contentvisibilityautostatechange`), and asks the browser only when that was “skipped”: the browser says so a frame late, and an item scrolled on screen in this frame is drawn now (`keepDrawn`, `view-skipped-redraw.spec.mjs`).
- **A reading view at the end was put there, not taken there by you** (`onScroll`). After the box changes size and clamps the view to the end (#837), the items that come into view draw from their estimates, and holding the anchor through that can move the view down to the end. Only your own scroll (one the transcript didn't make) reaching the end follows it, and a reading view at the end keeps the anchor you read at (`view-skipped-width.spec.mjs`: the window 500 px taller, read 400 px up).
  - **The side panel still fails #837's two near-end cases with skipping on,** with this rule in too, so it stays unskipped. Why isn't found yet.
- **The smooth jump to the end stays smooth.** While it runs, `follow()` doesn't snap to the end. On `scrollend` it goes the rest of the way, unless input that can scroll the page came while it ran: a wheel turn, a touch, a press on the scrollbar, or a scroll key outside a field (`app/js/view-smooth.mjs`). Then you stopped it, and the view reads where it stopped. A jump to an item during it ends it (`halt()`), and puts the item in place again a frame later, since Chromium still applies one more step of the smooth scroll then.
  - Without `scrollend`, or with reduced motion, it jumps at once.

## The checks

- **`rows-skipped`** (`tools/uat/checks-view.mjs`) fires when fewer than half of a room’s items are skipped, in a room of more than 1,000. The probe (`tools/uat/skip-probe.mjs`, `sampleSkipped`) samples each step, before any screenshot draws an item. Each sample of `#main`’s transcript gives:
  - **`items` and `skipped`:** an item is the box `content-visibility` applies to, so its own `checkVisibility()` is true even while it’s skipped; the probe asks its first child instead.
  - **`supported`:** whether the browser reads `checkVisibility`’s `contentVisibilityAuto` option (Chromium 121 on). One that ignores it calls every item visible, so `skipped` is then null, not 0, and the check lists the run as not verified.
  - **`gated`:** the transcript has the `cv-skip` class that lets the browser skip its items.
  - **`settled`:** two frames came first, so the browser has decided which items are near the view. A page that draws no frame within a second, as in the background, isn’t settled, and the check skips its sample.
  - **`origin` and `thread`:** when this page load began, and the thread the transcript shows.
  - **Its cost** grows with the items: about 1 ms at 1,000 and 11 ms at 10,000, in Chromium.
- **The specs:**
  - `view-skipped*.spec.mjs`: the estimates, V3, find-in-page, Tab out of an app, and the smooth jump;
  - `view-jump*.spec.mjs`: jumps at 10,000 items, a diagram item, and a target deep in a tall item;
  - `view-jump-sites.spec.mjs`: each site through its real control.

## The test harness

- **Playwright's trace snapshots** read every element's scroll position around each action. In Chromium, each read inside a skipped item lays that item out, about 150 ms per snapshot at 200 items.
  - So specs that count layouts, and specs on rooms of 1,000 or more items, turn snapshots or tracing off, each with a comment.
  - The page itself lays out nothing while idle.
  - Measurements must be taken without snapshots.
- **Playwright's `scrollIntoViewIfNeeded`** on an element inside a skipped item scrolls to the item's estimate. The page's own `scrollIntoView` and `jumpTo` don't do that.

## Not done here

- **Screen readers reach a skipped item’s box, not its contents, until it draws.** In Chromium a skipped item’s contents have no accessibility tree: in a 500-item room, 23 items’ words are in the tree (Chromium’s `getFullAXTree`, #959; the same on `main` and with #1048). Every item’s box is in the tree, skipped or not, and focusing one (Alt+↑/↓, ⌃J, a message address) draws it, so its words are read. The person chose to ship it with this stated, on 9 November 2026. #1048 makes each main-pane item an `article` as it’s built (`app/js/item-places.mjs`, `asArticle`), labeled by its own words while it has focus, so a focused item is named as it was before (`nameOnFocus`). Labeled always, an article’s skipped contents were laid out to name it, which doubled the layouts while a 1,000-item room mounted and made it twice as slow to show a new reply. It also, while the window mounts the room whole (240 items or fewer, or the window off), gives it `aria-posinset` and `aria-setsize` among the shown items (`countItems`; `tests/browser/view-skipped-places.spec.mjs`). A card that is already a group keeps its role and its place in the count, without saying it, so a reader hears “3 of 10”, the card, then “5 of 10”. In a room the window holds, only the items near the view are mounted, and each says its place among all the conversation’s items, “2,961 of 3,000” (#866’s W5, `numberedIn`; `tests/browser/window-w5.spec.mjs`): its index in the range the page holds plus where that range starts, of the count the server gave with it and kept as items arrive. The page doesn’t hold the rest of the room to know which of them draw nothing, so there a reply replaced keeps its number and is skipped, “4”, then “6”, where a whole room counts it out. From an item there, Alt+↑/↓ go by the conversation’s items, mounting the next or loading it first (`app/js/item-steps.mjs`), and Home and End on an item take focus to the first or the last item as the page goes there (`app/js/window-keys.mjs`); a press whose load lands after the person went on moves nothing. Only Chromium’s tree was measured: no screen reader or Firefox was run, so whether a reader announces an article’s place outside a `feed` is unverified (a `feed` container makes axe report the group cards as children it doesn’t allow). The side panel doesn’t skip (“Where it applies”, above), so a reader there gets every item.
- Unmounting items far from the view. The rule keeps every item's DOM node in memory.
- WebKit isn't in the browser runs, so its fallbacks are untested: no `scrollend`, and no `checkVisibility` option.
