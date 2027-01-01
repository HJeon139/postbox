# #2113: a turn’s own items, found without reading the thread

Part of [#2113](https://github.com/HJeon139/postbox/issues/2113) (a turn’s end and start read the whole room), and an extension of the item index (`712b-item-index.md`). Cited at `main` `8bbff3b6c`.

**Where it stands** (8 December 2026): a proposal, for review before any code. Two walks of #2113 are fixed without an index: the term checks ([#2130](https://github.com/HJeon139/postbox/pull/2130)) and `wroteOnlyTo` ([#2131](https://github.com/HJeon139/postbox/pull/2131)). This note covers the walks that look for one turn’s items. `nextNeed`’s walk, which looks for open cards, needs a different index and gets its own note.

## The problem

A turn’s end and start find **the turn’s own items** by filtering every item of its thread on `turnId`. These are the sites on `main`, each run once or more per turn:

| Site | What it looks for |
|---|---|
| `server/diagram-check.mjs:88` (`syntaxCheck`) | The turn’s replies, for their diagrams |
| `server/turn-checks.mjs:51` (`checkTurn`) | The blocks the turn showed |
| `server/turn-finish.mjs:71` and `:76` (`endTurn`) | Its replies still streaming; its items to mark with the checkpoint |
| `server/turn-needs.mjs:21` (`needsAfter`) | Its asking blocks still open |
| `server/reply-back.mjs:49` and `:140` | Its last reply; its replies |
| `server/empty-reply.mjs:62` | Whether it said anything |
| `server/turn-end-work.mjs:37` | Its last reply or block |
| `server/stop-record.mjs:40` | Its replies still streaming, at a Stop |
| `server/share-back.mjs:99` | Its replies, to mark shared |
| `server/job-records.mjs:152` | Its replies stopped for kept jobs |
| `server/write-intent.mjs:180` | Its allowed-call lines |

Each is O(the thread’s items). The profile on #2113 (its comment of 8 December, with the script) puts `syntaxCheck` alone at 9.2 ms a turn at 300,000 items. The rest are in the remaining few milliseconds of turn end each.

## What’s true today that the design rests on

- **Positions never shift** (`712b-item-index.md`, “What’s true today”): the reducer appends on `item.add`, `item.move` replaces one entry in place with a stub and appends the item, and nothing removes one item.
- **An item’s `turnId` is set when it’s added**, with three exceptions, all at `main` `8bbff3b6c`:
  - `askAgain` (`server/ask-again.mjs:16`) patches an open card’s `turnId` to the running turn’s (#1868).
  - An asking block updated by its agent becomes the updating turn’s (`server/block-update.mjs:93`, #69). One that doesn’t follow the conversation is patched in place (`:96`); one that does comes forward with the patch.
  - An app’s update brings its item forward with the updating turn’s `turnId` (`server/apps.mjs:264`, `bringForward`). When the item isn’t last, `item.move` appends it with the new `turnId`, a new tail the index reads as it is. When it’s already last, `bringForward` patches it in place (`server/threads.mjs:174–175`).

  Nothing else sets `turnId`: the emits of `item.patch` outside `threads.mjs` carry an activity step, reactions or a fetch line (`job-records.mjs:138`, `live-buffer.mjs:112`, `reactions.mjs:40`, `net-fetch-line.mjs` (`throttled`), `reply-segment.mjs:95`). The hook below covers any patch that does, so a new one needs no change here.
- **Every patch goes through `withItem`** in `shared/state.mjs` (`item.patch`), which already finds the item’s position through the index. Held views apply held events through the same table (`server/store-held.mjs`).

## The design

In `shared/item-index.mjs`, beside the id index and under the same rules: a `WeakMap` keyed by the list, never in the state, never serialized, and built lazily from `seen` to the list’s end.

- **`turnPositions(list, turnId)`**: the positions whose item had this `turnId` when indexed, each **checked on read** (`list[p]?.turnId === turnId`), in list order, without duplicates. A stale position costs a skipped entry, never a wrong item.
- **`noteTurn(list, p)`**: called by `withItem` for any `item.patch` that sets `turnId` (the in-place paths above), so the item is indexed under its new turn. Its old turn’s entry fails the read check and is skipped.
  - **A patch past the indexed part** (`p ≥ seen`): `noteTurn` does nothing, since the lazy build reads the item’s `turnId` as it is when it gets there. So a position is never added twice.
  - **Order:** each turn’s positions are a sorted array. The lazy build appends, which keeps it sorted; `noteTurn`, whose position can be lower than ones already there, inserts at its place by binary search and skips one already present. The read returns the array as it is, so it needs no sort.
- **`item.move`**: the moved item is appended, with any `turnId` its move sets, so it’s indexed as a new tail. `moveItem` calls `noteTurn` for the stub left in its place, as it calls `noteReplaced`, so a stub with a `turnId` of its own is indexed under it. No stub carries one today (`bringForward` gives it `workTurn`, `server/threads.mjs:179`), but T1’s stream found the case while the code was written, and the call keeps the index exact for any stub. The item’s old turn keeps the position, which fails the read check and is skipped.
- **`store.pending.turnItems(threadId, turnId)`**: the turn’s items as written, from the held view while a commit is held, as `store.pending.item` reads one item.

Each site in “The problem” becomes a read of `store.pending.turnItems(turn.threadId, turn.id)`, with its own filter on kind and status kept as it is.

```mermaid
flowchart LR
  A["item.add<br/>(turnId set)"] --> I["Turn index<br/>(WeakMap by list)"]
  P["item.patch<br/>setting turnId"] -->|noteTurn| I
  I -->|positions, checked on read| R["store.pending.turnItems"]
  R --> S["The 13 sites"]
```

## Invariants

- **T1. Exact:** for every list and turn, `turnItems` equals `list.filter((x) => x?.turnId === turnId)`, in order, without duplicates. A randomized stream checks it after each event: adds, patches (some setting `turnId`, as `askAgain`, an asking block’s update in place and an app’s update when last do), moves with and without a `turnId`, loads and held views. The stream includes a patch setting `turnId` on a position the lazy build hasn’t reached, and one on a position lower than others of the same turn.
- **T2. Not state:** as the id index’s I2: `JSON.stringify(state)` is unchanged by lookups.
- **T3. The hook is needed:** T1’s test fails with `noteTurn`’s call removed from `withItem`.

## Cost

O(the turn’s items) per read, amortized O(1) per append, O(n) once per loaded list, one Map entry per turn with items and one position per item, only for lists that have been read this way.

## Tests that fail first

- A count test: a list in a Proxy that counts element reads, at 1,000 and 10,000 items, for each converted site’s read. On `main` the reads grow with the list; after, they don’t.
- The profile on #2113, at 30,000 and 300,000 items, before and after.

## Not here

- `nextNeed` and `keptTurns` (`server/card-needs.mjs`): they look for open cards across turns, not one turn’s items. The turn index helps their turn-tied half; their other half (open hops, permissions, mentions) needs its own index and note.
- `turnTail` and `reactionLines`, which read the tail since the agent last read: they walk back from the end, and are fixed without an index.
