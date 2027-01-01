# The stand-in’s lines

**Where:** In the transcript, where the stand-in acted, and the switch in the room’s form (Settings, Rooms, a room’s Edit, under More).

## Why it exists

A room whose work waits on the person stops until they come back, often overnight (#2590). With the stand-in on, a card, a review or a question that has waited on the person for an hour, while they are away and nothing they said holds it, is answered in their place by a model reading their own past decisions (designs/architecture/stand-in.md). Its answers must never read as the person’s, and must say why.

## Expected functionality

- **The switch,** “Stand in for me after an hour away”, is off for a new room. Turning it on or off saves at once. A failed save says so in a toast, and the switch goes back to what’s stored. With the room’s form open in two tabs, turning it in one turns it in the other, so a click there sends what that tab shows.
- **Its line,** from “Stand-in”, says what it did, on what, and how long the room had waited: “Stand-in, for you after 1 h 5 min waiting, answered @builder’s card “Which store?”: SQLite”. “Why” opens its reasons, the evidence it rests on, and “You can tell @builder otherwise.”
- **Its answer line** under a card or a review reads “Stand-in, for you: …” and isn’t drawn as your message.
- **It asks for nothing:** no needs-you, notification, toast or focus move comes with its lines.
- **It holds back:** what you said that holds the work (a pause, “wait for me”, “I’ll decide”), judged from your intent and not from single words, an agent you stopped, a confirm, a permission and a failed turn are never answered by it. “Don’t wait for me” doesn’t hold it.

## Steps to reproduce

The stand-in asks the waiting agent’s harness, so these steps need a real agent: each ask is a paid answer, and runs only with the owner’s go-ahead. Without one, `npx playwright test stand-in` shows the same lines with a scripted answer.
1. Run Postbox with a shortened hour: `POSTBOX_STAND_IN_AFTER_MS=60000 node server/index.mjs --port 4182 --data <a temp folder> --fresh`, with Claude Code signed in, and open <http://127.0.0.1:4182/>.
2. Open Settings, Rooms, pick a room, Edit, and turn on “Stand in for me after an hour away”.
3. In that room, ask its agent to offer you a choice card of two options and wait for your answer. Leave it unanswered for two minutes.
4. In a second room with it on, send “wait for me before you choose”, then let a card wait two minutes.

**Pass if:** in the first room the card is answered by the stand-in, with its line and “Why”, and nothing needs you; in the second, nothing is answered, and `stand-in.jsonl` in the data folder has a `held` record. `npx playwright test stand-in` passes.
