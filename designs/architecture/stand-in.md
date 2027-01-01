# The stand-in: the person’s place in a room stuck on them

Part of [the architecture](../architecture.md). For [#2590](https://github.com/HJeon139/postbox/issues/2590).

**Where it stands** (23 December 2026): built (`shared/stand-in.mjs`, `server/stand-in*.mjs`, `app/js/stand-in-line.mjs`, the switch in `app/js/rooms-tab.mjs`). The owner’s idea of 23 December 2026; the rule on the person’s intent (“Never against the person’s word”, below) is theirs too, from the same day. Nothing in it has run in a real room yet: the UAT session runs the controlled studies (“Measuring it”), with the owner’s go-ahead for each paid run.

## Why

In long rooms the person is away 6 to 18 hours a day. A room keeps going on its own until an agent needs a decision only the person makes, and then everything that waits on that decision stops, often about 3 hours in, until the person comes back, overnight included. The steering experiment’s long room sat idle for 9 hours with no second batch (`tests/uat/e2e/experiments/steering/paper.md` on `exp/agent-steering`). That is use case 2, dropped or stalled work.

What wakes stalled work today is aimed at agents, never at the person’s side of the room:
- **The stall wake** (#1746, `server/stall-wakes.mjs`; [1746-waiting-states.md](../508/1746-waiting-states.md), “One wake for stalled work”): after 10 quiet minutes, the agent that posted the oldest progress block with open steps is woken once per version of that block.
- **The author’s wake** (#2586, PR #2587): a review sent back to its author, with nothing changed in 10 quiet minutes, wakes the author once.

Neither moves a room whose work waits on the person: an open choice card, a review the person is asked to give, an agent’s question to them, or an agent that the stall wake didn’t bring back. In the owner’s words (23 December 2026):

> bake an agent with the customer’s (i.e end user) persona by using examples and inferring patterns in behaviors and preferences. This agent is spawned in to unblock a decision if it’s hung for more than an hour. this includes choice cards, review blocks, and prompting agents that stopped completely. … This agent should be the logical third party that justifies decisions based on reason and evidence … i.e. a simulated end user when the end user is unavailable.

## What it is

The stand-in is one answer from a model, asked by Postbox, with no tools and no saved session, as the advisor is (designs/architecture/child-sessions.md, “An advisor”; `server/child-advisor.mjs`). It is given the person’s own past decisions, the one thing the room waits on and the chain of messages that led to it, and it answers with one decision in a fixed shape. Postbox checks that decision against what this stand-in may do for that kind of wait, and then carries it out with the code the person’s own action runs, marked as the stand-in’s.

Why not a temporary agent with a session, as `start_agent` makes (designs/architecture/child-sessions.md):
- **It can’t do what it mustn’t.** With no tools, it can’t merge, delete, push, spend or read a credential. It can only return a decision, and Postbox carries out only the four kinds below. A session would hold the shell its harness gives, and its limits would rest on its prompt.
- **It costs one turn.** No worktree, no session to resume, no persona row to close. Each wake is one paid answer while the person is away.
- **A child needs a parent turn.** `startAgent` refuses without one (`server/children.mjs`, `whyNot`), and the stand-in starts when every turn in the room has ended.

The owner said “spawned in”. What the person sees is still a member of the room acting: each decision is a line from “Stand-in” in the room, with its reasons (“How a decision shows”).

## When a room is stuck on the person

Postbox follows each request and response chain to its latest leaf, as the owner asked, but it doesn’t keep a new record of the chains: the leaves are already in the store.
- **An ask’s leaf is the session’s need.** An agent that waits on the person has `needs` on its session, with `needsAt`, the time its ask was posted (`server/sessions.mjs`, `needAt`; `shared/needs.mjs`, `waitedSince`). That is the newest step of the chain that ends at the person, and it is cleared when the person answers.
- **The room’s leaf is its newest item,** across the conversation and its side and topic threads, as the stall wake reads it.
- **The person’s newest word in the room** is the newest item of theirs: a message (`kind: 'user'`) they didn’t take back, or an answer (`kind: 'voice'`) that isn’t the stand-in’s, found from each thread’s index of the person’s words (`shared/marked-items.mjs`, `persons`, [#2911](https://github.com/HJeon139/postbox/issues/2911)). A wait that began before it is one they have seen, and stays theirs. With no word of theirs in the room, whether they hold the work can’t be judged, so the wait is held, never guessed.
- **The person’s newest action anywhere in Postbox** is one leaf (`server/stand-in-away.mjs`), kept as each of their messages and answers lands, and found once after a restart in one pass over each thread’s items. While it is within the hour, they aren’t away, and nothing is asked in any room: the stand-in doesn’t answer in one room while they write in another.

So each look reads, per conversation with the stand-in on: each agent’s session and the newest item of each thread; the away leaf, O(1); and only once a wait has passed the hour, each thread’s index of the person’s words, O(1) once built. A room that waits on no one costs O(agents), and one that waits costs O(agents) plus a constant, never the room’s history (designs/architecture/rooms-at-scale.md; the owner’s scaling bounds, 4 December 2026).

There are five waits the stand-in can end. Each has the item it is about, and the time it started:

| The wait | The leaf | Since | What the stand-in may do |
|---|---|---|---|
| **A card** | A session’s need of kind `block`, on a `choice` or `form` block | The need’s `needsAt` | Answer it, with an option it lists or with words of its own |
| **A review** | A session’s need of kind `review`: the review waits on the person (`waitsOnPerson`) | The need’s `needsAt` | Comment, approve or request changes |
| **A question** | A session’s need of kind `mention`: an agent’s reply that asks the person | The need’s `needsAt` | Answer it in the room |
| **A failed turn** | A session’s need of kind `failed`: a turn that failed and waits on the person’s Retry, its error included. Not one Retry can’t send again, because the CLI started it or its request was lost. Whether its agent has worked past it is the session’s own rule, the one the person sees (`server/worked-past.mjs`, designs/architecture/services.md, “Agent state”): once a later turn of the agent ends well, the failure of its own scheduled wake is no need at all, and its reply may be the room’s quiet end; a checks wake that carried GitHub’s news isn’t its own, and like a failed turn that carried someone’s message it stays this wait, since no later turn was given that message. An agent’s reply alone isn’t read for this: the failed turn’s own replies, and a later turn that failed too, are replies. A word of the person’s since the failure makes it one they’ve seen, as for any wait (the owner, 24 December 2026: “your later word holds it”) | The need’s `needsAt` | Retry it through the person’s own Retry, with words the retried turn reads: try again, or go on another way |
| **A stop** | The room line reads “Stalled” (`shared/room-line.mjs`), so the stall wake has already had its turn | The room’s last activity | Tell the agent with the open work what the person would say: go on, or say who it waits on |

And one more, at the room’s end:

| The wait | The leaf | Since | What the stand-in may do |
|---|---|---|---|
| **A quiet end** | Nothing runs or waits but on the person, and the room’s newest item, past Postbox’s own lines, is an agent’s reply after the person’s last message | That reply’s time | Judge whether the person’s last request is done; if not, tell the agent that holds it what’s left |

A need of any other kind is never the stand-in’s:
- **`permission`, `toolask`, `viewask`:** each grants an agent something, a tool, a folder or a view. These are the person’s security decisions (designs/architecture/security-boundaries.md).
- **`hop`:** a chain the loop guard stopped (`server/chain-stop.mjs`). Starting it again is what the guard is there to stop, and the owner wants nothing built around it (#1623).
- **A `confirm` block,** and an AskUserQuestion card’s waiting call: a confirm stands before something destructive or costly (designs/intent.md, “Function first”), and stays the person’s.

**An agent waiting on the person keeps no other wait from it.** A stop or a quiet end is looked for among the agents that don’t wait on the person, whatever the others wait on: a need the stand-in may take, or one only the person answers. Nor does an agent’s scheduled wake hold it off: the wait says when the agent wakes (`wakesInMinutes`), and the stand-in judges whether a nudge is needed. A scheduled wake’s line is dated when it wakes, so the quiet is measured without it, and it isn’t the room moving on while the stand-in is asked. In the burndown-2 room on 23–24 December 2026, one agent’s failed turn kept the stand-in out for 5.5 hours: a failure was no wait it could take, and the room line read “needs” for it, so no other agent’s quiet end was looked at. An agent polling a pull request on 90-minute wakes would have kept the line at “waiting” the same way. A failed turn was first left to the person, since Retry repeats a paid turn; the owner expects the stand-in to step in on it after the hour, as on any wait.

## The hour, and the 10-minute wakes

```mermaid
sequenceDiagram
  participant A as @dev
  participant X as Postbox
  participant S as Stand-in
  A->>X: asks the person (a choice card), its turn ends
  Note over X: 0 min: needs you
  Note over X: 10 min: the stall wake looks: the room needs the person, so it isn’t “Stalled”, and wakes no one
  Note over X: 60 min: the card has waited an hour, the person hasn’t spoken since, and nothing they said holds it
  X->>S: one answer: the person’s past decisions, the card, the chain behind it
  S-->>X: a decision, its reasons and evidence
  X->>X: checks it, and answers the card as the stand-in
  X->>A: the answer, marked as the stand-in’s
```

- **An hour, `STAND_IN_MS`,** the owner’s threshold, counted from the leaf’s own time: a need’s `needsAt`, a stall’s last activity, a quiet end’s reply.
- **The 10-minute wakes come first.** A stall reaches the stand-in only once the room line still reads “Stalled” an hour on, so the stall wake (10 minutes) and the author’s wake (PR #2587) had their turn and didn’t move it. A room that needs the person is never “Stalled” (the room line puts needs first), so those wakes never fire for a card; the hour starts at the card.
- **Once per leaf.** Postbox stamps the item it acted on, `standInStamp`, as the stall wake stamps a block: a card with its answer, a review with its revision and its number of entries (as PR #2587 stamps a review), a stall with its block’s steps, a quiet end with the reply. It never asks again about a leaf it stamped, whatever the stand-in decided, “leave it for the person” included. Each ask is a paid answer while the person may be away.
- **One at a time per conversation,** the oldest wait first that the person hasn’t seen. A wait the person has seen, by speaking in the room since it began, stays theirs, a failed turn’s included, and the look goes on to the next one, so an old card they chose to leave doesn’t keep every newer one from the stand-in.
- **One stop or quiet end per quiet stretch.** A room with several open progress blocks costs one ask for its stretch of quiet, not one for each block: Postbox keeps the stretch’s start on the conversation (`standInQuiet`).
- **Three decisions in a row, then it holds** (`RUN_MAX`). After three decisions in a room with no word from the person between them, the next wait is held and recorded, until the person speaks there. A stand-in that messages an agent, whose reply an hour later is a new quiet end, can’t go round all night.
- **The look runs once a minute,** in its own timer, as the stall wake’s, started as Postbox starts and cleared as it closes. A room with the stand-in off is skipped before anything is read.

## Never against the person’s word

The owner, 23 December 2026: “if the end user asks for a pause, the temp synthetic user shouldn’t unpause (i.e. clear end user intent)”. The rule: **the stand-in never overrides or works around anything the person clearly said.** A room or an agent the person paused, stopped or told to wait is as they meant it, not stuck.

Whether what they said holds a wait is judged by the model, from their intent, never from a list of words (the owner, the same day: “please don’t use a list of strings. use AI models to judge and interpret intent”). “Don’t wait for me” holds nothing. “Stop adding features, just fix bugs” narrows the work rather than pausing it. A cancel later in the room overrides the ask it cancels. A word list read all three as holds.

The model is given the principle, not phrases to match (the owner, 23 December 2026: “not a hold. but please don't use word banks to catch and drive decisions”). The person holds a decision only when they meant it to wait for them, even while they are away, or that only they make it. Asking an agent to ask them, or to put a question or a card in front of them, is how they get the question, not a reservation of the answer. Instructions for the work hold nothing by themselves either: a plan of steps, what to do after a review, or telling an agent to end its turn sets how the work goes on (on 23 December 2026 a GPT stand-in read all three as holds, and a Claude one read none of them as holds).

When nothing shows what the person would choose, the stand-in picks and explains (the owner, 23 December 2026: “Pick and explain”): if the choice is cheap to undo and within what they asked, it picks what best serves the ask and says why, and the agents keep working. Only what is costly or hard to undo, or outside the ask, stays theirs. Before this, stand-ins left 3 cards of 3 with no sign of a preference, each as “picking would be a guess”. In real rooms on 23 December 2026, a model given phrase examples judged “please ask me with a choice card whether dark mode …” and “ask me which port …” as holds in 5 rooms of 5, across Claude, GPT and Gemini.

The judgment is part of the stand-in’s one ask, so a wait costs one answer. It comes before the decision, in the answer’s `intent`: `holds`, quoting the person’s words; `narrows`, and the decision stays within that limit; or `none`. Postbox reads it before anything else:
- **`holds`:** recorded as `held`, with the model’s reasons and the person’s quoted words. Nothing of the decision is carried out.
- **Missing, unknown, or `holds` or `narrows` without the person’s words:** held the same way, as “missing or unclear”. So is an ask that fails or times out, which carries out nothing. The stand-in never decides on a failed judgment.
- **`narrows` or `none`:** the decision is checked and carried out as below, and the record keeps the judgment.

What needs no judgment stays in code, before any ask: a Stop the person gave the agent, the person speaking in the room since the wait began or anywhere in Postbox within the hour, no word of theirs to judge, and three decisions in a row without them.

```mermaid
flowchart TD
  W[A wait has passed an hour] --> On{Stand-in on for this room?}
  On -->|no| X[Nothing]
  On -->|yes| Done{Already answered or stamped?}
  Done -->|yes| X
  Done -->|no| Back{Has the person spoken in the room since the wait began, or anywhere in Postbox within the hour?}
  Back -->|yes| X
  Back -->|no| Stop{No word of theirs in the room to judge, a Stop they gave that agent, or three decisions in a row without them?}
  Stop -->|yes| R[Stamp the leaf, record “held”, ask no one]
  Stop -->|no| Ask[Ask the stand-in: judge the person’s intent, then decide]
  Ask --> Judged{Its judgment of what the person said}
  Judged -->|holds, missing or unclear| R2[Record “held” with its reasons and their words; carry out nothing]
  Judged -->|narrows or none| Again{Before acting: has the person spoken since, or is the wait gone?}
  Again -->|yes| D[Drop the answer, record “the person came back”]
  Again -->|no| Act[Carry out the decision, marked as the stand-in’s]
```

Each edge case the owner’s rule names, and where it is held:

| The case | Held by |
|---|---|
| **Pauses and stops,** through a control or in passing: “pause”, “wait for me”, “hold off”, “don’t merge” | A Stop the person gave an agent (`stoppedAt`, by `you`) holds in code; a paused run clock makes the room “Waiting”, so it isn’t stuck. Words, in passing or not, the model judges as `holds`, which Postbox records and carries out nothing of |
| **Decisions kept for the person:** “ask me before X”, “I’ll decide Y”, “leave Z for me” | The model, from the person’s words it reads, newest first, this room’s first, which hold their standing rules and reservations as well as their newest message. It judges one that bears on the wait as `holds` |
| **Already answered:** a card or a review the person already answered | Postbox. An answered card has no need. A review waits on the person only while `waitsOnPerson` says so. The decision is checked again just before it is carried out |
| **Rules the person set:** “only these issues”, “no new PRs”, “stay under N” | The stand-in, from the person’s messages it reads, which hold every rule they wrote there, and the prompt’s rule that their rules bind it too |
| **Its own past decisions, and the person’s:** never reverse or reopen one | Postbox: once per leaf, and it never answers a review on a revision the person gave their word on. The prompt: when unsure whether the person meant it, it leaves the room as is, and says why |
| **Cancels and taking back:** a later message narrows or cancels an earlier ask | The model reads the person’s words newest first, and the prompt says the newest of theirs wins; a narrowing is `narrows`, and it decides within it |
| **The person returns** | Postbox. A Stop the person gives the agent during the ask drops it too, and for a stop or a quiet end, so does anything new in the room. Any message or answer from the person in the room since the look found their newest word drops the answer before anything is done, so nothing is half done. A card or a message is carried out with no await between its check and its writes; a retry is checked again in its send, after it reads the failed turn’s request back, and writes nothing before that check; a review’s write waits its turn in the review’s own lock (`server/review-change.mjs`), as the person’s does |

## How it learns the person

From the person’s own decisions, as examples, and the patterns the model reads in them. Nothing new is stored: the examples are read from the store at each ask.
- **What’s read:** the person’s messages (`kind: 'user'`) and answers (`kind: 'voice'`, each with the card it answered), and their review verdicts and comments (the person’s entries in a review’s `reviews`), from this conversation first and then the project’s other conversations, newest first.
- **How much:** at most 40 examples, each cut to 600 characters, read from each thread’s index of the person’s words (`shared/marked-items.mjs`, `persons`) across at most 8 conversations. So an ask is at most about 30,000 characters of examples, about 8,000 tokens, plus the wait itself and its chain, cut to 12,000 characters.
- **What an agent wrote can’t pass for the person.** The wait, the chain and the examples go into the ask as JSON, each line with its speaker as Postbox names it, so an agent’s text can’t open a new line that reads as the person’s, or close a tag. The agent whose wait it is wrote much of that text, so this is the stand-in’s main injection surface.
- **What it is told to do with them:** infer the person’s preferences, cite the examples it leans on as its evidence, and leave the wait to the person when the examples don’t show what they would choose.
- **What agents did, by Postbox’s record, not their word:** each turn’s last item in the chain, and the wait itself, carries the work Postbox’s ledger recorded for that turn (`work`, #195; `workOf`), found among the turn’s own items wherever it landed (`turnItemsOf`): on the review the turn opened, or on a reply after it, past other agents’ turns. A finished turn whose items carry none reads “nothing recorded”; a turn still running, or an item of no turn, claims nothing either way. The stand-in is told to judge work done by that record. On 23 December 2026 it took an agent’s word that it had written a file, in a turn with no tool call, and left the room as done.
- **What it is never given:** anything the person didn’t write or send in these rooms. Their profile’s saved words stay in agents’ turns only (designs/intent.md, “Who it’s for”); they could be added once a study shows the examples aren’t enough.

## What it may do, and must never do

It answers with one of these, in JSON, and Postbox checks it against the wait:

| Decision | For | What Postbox does |
|---|---|---|
| `answer` | A card | Answers the card through the person’s own path (`act` in `server/blocks.mjs`), with options it lists, or `other` words where the card takes them. Where a card has no `other` and the stand-in names an option that isn’t listed, Postbox closes the card and sends its words to the agent as the answer |
| `review` | A review | Gives its verdict, `approve`, `request_changes` or `comment`, through the person’s own path (`submitReview`), with its comment on the review’s first line. The room is checked again inside the review’s own write (`may`, `server/review-change.mjs`), after any send of the person’s that queued first, and the author is told it’s the stand-in’s only once the write lands. Its approval answers for the person on that review, as they turned it on to; the review’s receipt reads “The stand-in approved revision 2” until the person gives their own. An app review isn’t asked about: a comment there names a part of the app, which the stand-in can’t yet |
| `message` | A question, a failed turn, a stop, a quiet end | Sends its words to the agent that waits or holds the work, as an entry that wakes it, and to each agent of the conversation its words @mention, as the person’s message would, but never one the person stopped or a retired fork (`server/stand-in-wake.mjs`). In burndown-2 on 24 December 2026 the stand-in’s words woke neither the agent it told nor the one it named: each was flagged failed for a turn it had worked past since. An agent that has worked since a failure isn’t failed any more (`server/worked-past.mjs`), so the words wake it, and nothing is dismissed: a failure whose turn carried someone’s message stays the person’s. One still failed, which hasn’t worked since, takes nothing but the person’s own action, and the words wait for its next turn. Its line and its record name the agents it woke, and those its words wait for and why: an agent its words didn’t wake is never said to be woken. For a failed turn, it sends its words with the person’s own Retry (`retry`, `server/turn-run.mjs`), the one action a failure that waits on them starts a turn for, as context that turn reads (`sessions.tell`), as a provider retry’s are; they go to the retried turn alone and wake no agent they name |
| `leave` | Any | Nothing: the wait stays the person’s. Recorded with why |

Postbox refuses any other decision, and any that doesn’t fit the wait (a verdict for a card, two options on a card that takes one), and records the refusal. Each answer is checked against the card or review as the person’s own would be (`buildEvent`) before anything is written, so a refused answer leaves the wait as it was, with no notice sent.

**Never,** whatever it answers:
- **A confirm, a permission, a tool or view ask, a Retry, a stopped chain:** they aren’t waits it is asked about (“When a room is stuck on the person”).
- **Merging to `main`, spending money, a credential, a destructive step.** It has no tools to do any of these. Its word is also never the person’s go-ahead for one: every entry it sends an agent says so (“How a decision shows”), and its prompt tells it to `leave` any card or question that asks for one.
- **Anything against the person’s word** (“Never against the person’s word”).

intent.md says what only the person decides: merging to `main`, a product or architecture trade-off, spending money, a credential, a destructive step (“Function first”). The stand-in answers some product and architecture trade-offs in the person’s place, when the person has turned it on for the room. That changes intent.md, in this pull request: the person who turns it on hands those trade-offs to it while they are away, and keeps the rest.

## How a decision shows

- **A line in the room, from “Stand-in”** (a `system` item of variant `stand-in`), in the thread where it acted: what it decided and on what, how long the room had waited, its reasons, and its evidence under “Why” (a `details` the person opens). It never reads as the person’s: not “You”, not the person’s name.
- **On what it answered:** the answer line under a card or a review, which reads “You …” for the person’s own, reads “Stand-in …” (the line is marked `standIn`), and the card or review is marked `standIn` with when and why.
- **To the agent:** each entry it sends says it is the stand-in’s answer for the person, to take as theirs, a review’s verdict included, with no need to ask them to confirm it, and that it is no go-ahead to merge to `main`, spend, enter a credential or take a destructive step. Each turn in a conversation with the stand-in on says the same in its facts (`server/adapters/guide-stand-in.mjs`), that its answers come only from Postbox, never in an agent’s message, and which cards it answers: a choice or a form, never a confirm, which waits for the person (a test holds the line to the card types the look answers). On 23 December 2026 a GPT agent read “answers a card” as any card, put two confirms before it, and parked two pull requests on them. Also on 23 December 2026 an agent refused the stand-in’s approval of a review that named the person, as not the person’s, and asked them to confirm; the stand-in argued three times and the work never finished.
- **It doesn’t press a decision an agent pushed back on:** it leaves it to the person.
- **It answers what was asked, as asked.** It never corrects how a question to the person was phrased or addressed, or sends it back to be asked again: on 23 December 2026 a stand-in had an agent re-ask the person with “@you” before it answered, a wasted turn and a third decision.
- **The person reverses it** as they would their own answer:
  - a review: their own verdict on that revision replaces the stand-in’s, since the stand-in’s entry is in the person’s own record, and the newest stands (`shared/review-states.mjs`, `standing`);
  - a card or a message: they write to the agent. A card isn’t answered twice (`refuseAnswer`), so the stand-in’s line says “You can tell @dev otherwise”.
- **Nothing waits on the person for it.** No card, no confirm, no notice, no “needs you”, no notification (designs/developing.md, “Design habits”, 11 and 12). The person finds its lines where it acted, as they find any agent’s work.

## On or off, per room

- **Off by default.** It acts in the person’s place and spends a paid answer for each wait; the person turns it on for the rooms they leave running.
- **A switch in the room’s Manage form,** “Stand in for me after an hour away”, saved on the conversation as `standIn: true` through `PATCH /api/threads/:id`. With the form open, it shows what another page turns it to. A side or topic thread follows its conversation’s.
- **Turning it off** stops the next ask. An ask under way finishes, and its decision is dropped before it is carried out.
- **Not on a hosted Postbox,** for now: the switch is refused there, and no room is looked at.

## Which harness and model

- **The harness of the agent that waits,** on its host when it runs on one, so the stand-in runs where the person is signed in.
- **The strongest model of the harness’s own vendor that it lists now** (`standInModel`, `server/stand-in-ask.mjs`): Claude on Claude Code, GPT on Codex, Gemini on Antigravity, at high effort, else the harness’s own default. Where the harness names a model’s effort in its id, as Antigravity does, the pick is one that names the effort asked: Antigravity refuses `--effort` for some models it lists, and the stand-in’s pick of `gemini-pro-orchestrator` failed in 3 rooms of 3 for it; never another vendor’s model a harness also lists, as Antigravity lists Claude’s (the owner, 23 December 2026: “Own family”; a harness tests its own model). No id is written into Postbox (the owner, 17 December 2026).
- **An ask that fails, or doesn’t answer in 5 minutes,** is recorded and stamps the leaf: the wait stays the person’s, and the next look moves on.

When to revisit: if the studies show the stand-in agrees with the agent it is deciding for too often, run it on another vendor’s harness, as the advisor does.

## Suggesting the person’s next reply

The owner, 23 December 2026: “can the stand in agent create auto-complete suggestions in the input? not while the user is typing, but before they type … the user can see the suggested text and simply click and press enter to submit the recommended phrase. It should stay below a text limit so that the suggestion does not resize the input pane.” On when, that day: “Whenever a suggestion is relevant. The only hazard to avoid is constant regeneration of suggestion”; on by default, off in the person’s preferences; and a follow-up after the stand-in acted too ([#2604](https://github.com/HJeon139/postbox/issues/2604)).

```mermaid
flowchart TD
  L[The conversation’s newest item: an agent’s reply or block, or the stand-in’s line] --> Q{Quiet a minute, no turn running, 10 minutes since the last suggestion, this leaf not asked yet?}
  Q -->|no| N[Nothing]
  Q -->|yes| A[One ask of a low-cost model on the agent’s harness: the chain and the person’s own words]
  A --> S{One line of 80 characters at most?}
  S -->|no, or none worth making| K[Kept as none for this leaf]
  S -->|yes, and the leaf is still the newest| P[Kept on the conversation: suggestion]
  P --> C[An empty composer shows it as its placeholder, if it fits the line]
  C --> T[A click, or →, puts it in the box; Enter sends it]
  P --> X[Anything new in the conversation clears it]
```

- **One at a time, and only what’s recent.** A look asks for one suggestion, for the newest leaf that is due, and none while an ask is under way, so the first look after a start never asks every quiet conversation at once. A leaf older than a day isn’t asked about, and nor is one in a topic or side thread: the main composer answers the conversation’s own thread. Newest first means a busy Postbox can leave an older conversation’s leaf unasked until it passes the day; that is accepted, since the newest leaf is the one the person is likeliest to answer next. Anything that throws after the ask is logged, never left unhandled.
- **Not again and again.** A leaf is asked about once, whatever the answer (`suggestion.leafId`), and a conversation no more often than every 10 minutes (`SUGGEST_GAP_MS`), only once it has been quiet a minute with no turn running. The look is the stand-in’s, once a minute (`server/suggestions.mjs`).
- **A failed ask is said, never taken for none.** An ask that fails, says nothing, or answers what can’t be read (no JSON suggestion, one too long) is logged with its harness, its model and the reason, and kept as `suggestion.failed`, apart from the model’s own “nothing to suggest”; the leaf isn’t asked again, so it costs no more than an answer. On 23 December 2026 a Codex room’s leaf came back as none with nothing logged, and which it was couldn’t be told.
- **Relevant, or none.** The model suggests only a reply that is clearly due: an answer to a question or a card, a confirmation or a correction of what was decided for the person, or telling an agent to go on. Otherwise it answers none. Never merging, spending, a credential or a step that can’t be undone.
- **The person’s words.** It reads the same examples and chain as the stand-in, as JSON (“How it learns the person”), on the low-cost model of the agent’s harness (`smallModel`), since a one-line suggestion needs less than a decision.
- **Never grows the composer.** At most 80 characters on one line (`SUGGESTION_MAX`), shown only when it fits the composer’s width, measured as its help is (`placeholderRoom`), and drawn unwrapped.
- **Asks for nothing.** It is a placeholder: no card, notice or button. Typing ignores it, and Enter sends only what is in the box. A click on the empty box, or →, takes it, selected, so Enter sends it and typing replaces it (`app/js/composer-suggestion.mjs`).
- **On by default,** with “Suggest my next reply” in Settings, Appearance (`settings.suggestions`). Off on a hosted Postbox, as the stand-in is. Unlike the stand-in, it needs no room switch: it decides nothing, and sends nothing on its own.

## Measuring it

For the UAT session’s controlled studies:
- **On and off for the same room:** a scripted room is run twice, once with `standIn` set on its conversation and once without. For a study, `POSTBOX_STAND_IN_AFTER_MS` (at least 60,000) stands for the hour, so a scripted wait doesn’t take an hour of wall time.
- **A record of each decision,** one JSON line each in `stand-in.jsonl` in the data folder: when, the conversation and thread, the wait’s kind and item, how long it had waited, what the stand-in saw (its prompt), its answer, the decision it made and why, its evidence, what Postbox did with it (carried out, refused, dropped, held), for a message the agents it woke (`woke`) and those its words wait for (`waiting`), the harness and model. The holds Postbox decided without asking are there too, as `held`.

## Tests

Unit tests, with a scripted model answer and a scripted clock (`tests/stand-in*.test.mjs`):
- A card at 59 minutes isn’t asked about, and at 61 minutes is answered once, as the stand-in’s; its reply after is a new leaf, asked about once.
- An unlisted option on a card with no `other` closes the card and sends the words; an answer the card refuses leaves nothing half sent.
- A review sent back and one approved by the stand-in; the person’s own verdict after it stands; the person’s verdict sent while the stand-in is asked stands, and the stand-in’s is dropped inside the review’s write with nothing told; an app review, and one that waits on its author, aren’t asked about.
- A confirm, an AskUserQuestion card, a permission, a tool or view ask and a stopped chain are never asked about.
- A message wakes the agent it’s for, past a failure it has worked since, and each agent its words name, but not one the person stopped or a retired fork; no failure is dismissed; its line and record name whom it woke and whom its words wait for. A retry Postbox refuses is recorded as refused, with no line.
- A turn that failed an hour ago is retried once, and held when the person wrote since; one of its agent’s own wake that it has worked past since is a quiet end instead, and one that carried someone’s message is still retried; its words read by that turn and no other; one Retry can’t send again isn’t asked about; Retry, Dismiss or the person’s word during the ask or the retry’s send drops it; a failure it leaves, or a confirm only the person answers, keeps no other agent’s quiet end from it; nor does a scheduled wake, which the wait names, and a message on such a quiet end is sent.
- The person’s intent, judged by the model: a hold, “don’t wait for me”, a narrowed ask, “ask me with a choice card”, a later cancel, a missing or unclear judgment, and a side thread’s word read first.
- The facts in code: a Stop, the person speaking since the wait began, three decisions in a row, the stand-in’s own answers not counted as the person’s, a taken-back message, no word found, the person writing in another room, a paused run clock.
- Each check made again before acting drops the answer: the person back, a Stop, the switch off, the item changed, the need gone, the room moved on.
- Once per leaf, a hold recorded once, one ask at a time per conversation, a thread’s switch refused, a hosted Postbox refused.

A browser spec turns the switch on in the Manage form, and shows a stand-in’s line and answer in the room, not as the person’s.

## Not in it

- **A hosted Postbox.** The stand-in is off there until it reads each person’s word apart (designs/architecture/hosted.md).

- **A learned profile** kept between asks: the examples are read each time. Keep one only if a study shows the examples cost too much or say too little.
- **Answering permissions, confirms or credentials**, ever.
- **A notice when the person comes back** that lists what the stand-in did: its lines are in the room where it acted. Revisit if the studies show people miss them.
