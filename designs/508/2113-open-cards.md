# #2113: the cards that may wait for the person, found without reading the room

Part of [#2113](https://github.com/HJeon139/postbox/issues/2113) (a turn’s end and start read the whole room), and the third index beside the item index (`712b-item-index.md`), after the turn index (`2113-turn-items.md`) and the index of items with reactions ([#2142](https://github.com/HJeon139/postbox/pull/2142)). Cited at `main` `8c27254a6`.

**Where it stands** (9 December 2026): built in #2148, on #2134 (the turn index and the reducer’s patch hook) and #2142 (the hook becoming one call, `notePatched`). The integrator’s review of #2148 measured the first version slower than `main` once a third or more of a room’s items were blocks, so the index now holds only the cards that can still wait, and is kept exact at each write rather than checked at each read (“The design”, “Cost”).

## The problem

These sites look for the cards that may wait for the person by reading every item of the agent’s threads:

| Site | What it looks for | When |
|---|---|---|
| `server/card-needs.mjs:154` (`nextNeed`) | The card that comes first among those still waiting | Each turn’s end (`turn-needs.mjs:33`), each release of a need (`card-needs.mjs:289`), a Stop (`:219`), a restart’s sweep (`restart-sweep.mjs:124`) |
| `server/card-needs.mjs:136` (`keptTurns`) | The kept turns that still have a turn-tied card open | Each turn’s start that doesn’t move on (`turn-run.mjs:254`) |
| `server/wake-cards.mjs:284` (`heldFor`) | The conversation’s open wake card, for the messages held on it | Each turn’s start (`catchUpLines`, `runtime.mjs:232`) |

`nextNeed` and `keptTurns` read every item of the agent’s conversation and of each topic and side thread off it (`threadsOf`, `card-needs.mjs:10`), and call `needOf` on each. `heldFor` reads the conversation from its start until it finds an open wake card, so all of it when there’s none.

The profile on #2113 (the script in its comment of 8 December), at 300,000 items, on #2142’s branch (`main` with #2134 and #2142), two runs:

| Function | Time per turn |
|---|---|
| `needsAfter` (`nextNeed` at a turn’s end) | 6.3–6.9 ms |
| `nextNeed` | 6.2–6.8 ms |
| `needOf`, called from it | 4.2–5.2 ms |
| `heldFor` | 1.1–1.2 ms |

The median turn is 10.7–11.2 ms, so these are about two thirds of it. The profile’s room has no cards, so `nextNeed` there is the walk alone.

## What’s true today that the design rests on

- **Positions never shift** (`712b-item-index.md`, “What’s true today”), as the turn index relies on too.
- **`needOf` returns a need only for these items** (`card-needs.mjs:34–68`):
  - an item of kind `hop`, `permission`, `block`, `toolask` or `viewask`;
  - an agent’s reply (`kind: 'agent'`) that failed (`status: 'failed'`) or asks people (`asks`), unless a replay replaced it (`status: 'replaced'`, #2294).

  Everything else, which is most of a room (the person’s messages, replies that didn’t fail and ask no one, system lines, stubs), returns null whatever the session, its turns or `keep`. Call the items in the list above **cards**.
- **A kind is set when an item is added** and no patch changes it: no `item.patch` in `server/` sets `kind`.
- **A reply becomes a card only by a patch**, of `status` (a failed turn, `turn-finish.mjs:143`; a stopped app check, `view-app/consent.mjs:183`; a host turn, `remote/turns-resume.mjs:251`) or of `asks` (`person-mentions.mjs:77`). A reply added already failed, or already asking, is a card from its add.
- **Every patch goes through the reducer’s one patch hook**, `notePatched` (#2142), which is told the patch’s keys.

## The design

In `shared/`, beside the item index and under its rules: a `WeakMap` keyed by the list, never in the state, never serialized, built lazily from `seen` to the list’s end, and each position checked on read.

- **One module for the indexes of items that pass a test,** `shared/marked-items.mjs`: each index is named, with the test an item passes and the patch keys that can make it pass.
  - `reacted`: has reactions; keys `reactions`. It replaces #2142’s `shared/reacted-items.mjs`, which is the same code for one test.
  - `cards`: a card that can still wait: a wake request, permission, tool request or view request while its status is open; a block that asks (an `ASKING` type, or AskUserQuestion’s, which `server/ask-question.mjs` always adds with `question: true`) until answered; an agent’s reply that failed and wasn’t dismissed, or that asks people who haven’t all read it (an empty `asks` still asks: the room’s last person), unless a replay replaced it (#2294). Its keys are every field the test reads but `kind`: `status`, `answered`, `block`, `question`, `dismissed`, `asks` and `asksSeen`. Apps, progress blocks and answered cards aren’t in it.
- **`markedItemsOf(list, name)`**: the items that pass the test now, in list order. The positions are a sorted array (`shared/sorted-positions.mjs`); the lazy build appends, and a patch inserts or drops its position by binary search. The array of items is kept until the index changes, so a turn’s several reads of one thread build it once.
- **`firstMarked(list, name, pick)`**: the first that passes and `pick`, stopping there, as a `find` over the list did.
- **`notePatched(list, p, patch)`** marks the position again in each index whose keys the patch sets: in if its item passes now, out if not. A move’s stub marks its position again too (`noteReplaced`). So the index is exact without a check on read; a card that opens again (an asking block its agent updates, `answered: false`, `block-update.mjs`) comes back by the patch that opens it, which sets one of the keys. `askAgain` patches only an open card’s `turnId`, so its card never left.
- **`store.pending.cards(threadId)`**: the cards as written, from the held view while a commit is held, as `store.pending.turnItems` reads a turn’s items.

Then:

- **`nextNeed` and `keptTurns`** read `store.pending.cards(threadId)` for each of `threadsOf`’s threads, in the same order as today, and call `needOf` on each as today. The order matters: on a tie of rank and time, `challengerWins` (`card-needs.mjs:265`) gives it to the card seen later, so keeping list order keeps the answers.
- **`heldFor`** takes `firstMarked(store.items(conversation), 'cards', open wake request)`, stopping at it, as today’s `find` does. It stays on published items.
- **`releaseNeed`’s lookup of the card being released** (`card-needs.mjs:288`, a `find` by id over the thread) becomes `store.pending.item`, which the item index answers in O(1). That needs no new index.

```mermaid
flowchart LR
  A["item.add"] --> M["Marked items<br/>(WeakMap by list,<br/>one array per test)"]
  P["item.patch setting<br/>status, asks or reactions"] -->|notePatched| M
  M -->|positions, checked on read| C["store.pending.cards"]
  C --> N["nextNeed, keptTurns"]
  M --> H["heldFor"]
```

## Invariants

- **C1. Exact:** for every list, `markedItemsOf(list, 'cards')` equals `list.filter(isCard)`, in order, without duplicates. A randomized stream checks it: adds of each kind, replies added failed or asking, patches setting `status` (to `failed` and back), `asks` (set and cleared, as `markAsks` does) and other fields, moves, loads and held views. It includes a patch on a position the lazy build hasn’t reached, and one lower than others already marked.
- **C2. Same answers:** a randomized differential test keeps today’s full walks of `nextNeed`, `keptTurns` and `heldFor` as references, and over random rooms, sessions, turns, kept turns, `keep` and released cards, the indexed versions return the same answers.
- **C3. Not state:** `JSON.stringify(state)` is unchanged by reads, as the id index’s I2.
- **C4. The hook is needed:** the tests fail with any of `status`, `answered` or `asks` taken out of the keys, with the hook out of `notePatched`, with no drop of a position that stops passing, or with no new mark of a move’s stub. C2 reads between writes, so it sees the hook too.

## Cost

- O(the cards that can still wait) for a read after the index changed, O(1) for one after it didn’t; amortized O(1) per append; O(n) once per loaded list; one position per open card, only for lists read this way. A patch that opens or closes a card at an old position costs a binary search and a splice, O(the open cards).
- **Measured** (`nextNeed`, `keptTurns` and `heldFor` together, on a warm index, at 300,000 items; `main` and #2148 alternated, three runs each, in ms):

  | Blocks in the room | `main` | #2148 |
  |---|---|---|
  | None | 7.0–8.8 | 0.003–0.005 |
  | 10% to 100% of items, closed (answered choices, apps, progress blocks, a third each) | 7.2–9.0 | 0.003–0.005 |
  | 10% of items, open asking blocks of the last turn | 8.7–9.6 | 2.1–2.4 |
  | 50%, open | 11.2–13.6 | 8.6–12.4 |
  | 100%, open | 11.2–13.5 | 11.8–12.5 |

  An open asking block is a need, so every one of them is read either way; a room has few at a time.
- **What isn’t measured:** how many cards a real room holds open at once.

## Tests that fail first

- A count test: a list in a Proxy that counts element reads, at 1,000 and 10,000 items with a few cards, for `nextNeed`, `keptTurns` and `heldFor`. On `main` the reads grow with the list; after, they grow only with the cards.
- The profile on #2113, at 30,000 and 300,000 items, before and after, run alternately.

## Not here

- The listeners of `turn.replied` and `turn.ended` that walk `items`, and `endedWithoutReply` (`server/turn-finish.mjs`), which matches `fromTurnId` too. They’re #2113’s next group.
- The note on the turn index (`2113-turn-items.md`, “Not here”) said `reactionLines` reads only the tail. That was wrong: a reaction can land on an item of any age, so #2142 indexes the items with reactions.
