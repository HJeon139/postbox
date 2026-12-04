# An item or a page that can’t be drawn

**Where:** In a conversation’s transcript, in place of one item; and in place of the whole page, when a view can’t be drawn at all.

## Why it exists

What the page draws is stored data, and a crash, an older Postbox or a partial change can leave a record in a shape the page doesn’t expect. One stored step with no label left every conversation at “Loading Postbox…” ([#2091](https://github.com/HJeon139/postbox/issues/2091)), and so did each of 19 other item shapes and four records outside any item ([#2094](https://github.com/HJeon139/postbox/issues/2094)). One record that can’t be drawn should cost that record’s place on the page, and nothing else.

## Expected functionality

- **One item:** an item whose drawing fails shows as one dim line in its place: “Postbox couldn’t draw this item. Its data is kept, and the browser’s console has the error.” Every other item of the conversation draws, the composer works, and items that arrive later draw. The line takes focus with the arrow keys, as any item does.
- **The console** hears of each such item once, with its id and kind, however often it’s drawn again.
- **One part of the page** that fails on a change is logged to the console, and every other part still takes the change.
- **A whole view** that can’t be drawn (the rail, the top bar, the composer or the pane fails) shows “Postbox couldn’t show this page”, what to do (reload; report it with the console’s error), and the error’s message, in place of “Loading Postbox…”.
- **The start:** Postbox starts on a data folder that holds such a record. The pass of its start that the record stopped is named in its log (“Postbox started, but stopped partway through …”).

## Steps

These need a data folder with a malformed record, which nothing in the app makes on purpose: the browser specs store them directly (`tests/browser/item-boundary.spec.mjs`, `page-boundaries.spec.mjs`, `stored-shapes.spec.mjs`, and `tests/startup-pass.test.mjs` for the start).
1. Run `npx playwright test tests/browser/item-boundary.spec.mjs tests/browser/page-boundaries.spec.mjs tests/browser/stored-shapes.spec.mjs`.
2. Run `node --test --import ./tests/guard.mjs tests/startup-pass.test.mjs`.

## What passes

Both commands exit 0. No screenshot: the demo holds no record that can’t be drawn.
