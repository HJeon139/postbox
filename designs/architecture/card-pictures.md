# Agents see their cards: each one as it’s drawn

Part of [the architecture](../architecture.md). [view-app.md](view-app.md) is how the picture is taken.

**Decision** (1 January 2027, from the person’s request that agents look at every block they can, as it’s drawn). Once the person has allowed view_app’s browser, Postbox gives an agent the picture of a card without being asked: its author in the answer that shows or changes it, its reviewers in the turn that asks them, and anyone who reads it with `read_message`.

```mermaid
sequenceDiagram
  participant A as Author
  participant S as Postbox server
  participant B as Headless Chromium
  participant R as Reviewer
  A->>S: show_block { a review }
  S->>B: draw this card
  S->>R: a turn that asks for a review
  B-->>S: its picture, in parts
  S-->>A: “Shown block …”, with the picture
  S-->>R: the ask, with the same picture
```

- **Given, not offered.** An agent rarely uses a tool it’s only offered: of 1,942 Claude Code starts in one room, none loaded the skill that draws (#996). So the picture comes with the answer the agent reads anyway. This departs from view_app’s “on request only”, for cards alone: a card is drawn by Postbox’s own page, and an app’s own code still runs only when an agent asks to see it.
- **Nothing new asks the person.** Before they’ve ever been asked about the browser, `show_block` names `view_app`, which takes a card’s id too and shows the same one question. After “Not now”, answers say nothing of pictures.
- **Which cards:** reviews of Markdown, tables, choices, forms, confirms, cards and images. Not code, which reads as well as text; not progress, which changes at every step; not apps, which have `view_app`.
- **Once for each look.** An author gets a card’s picture again only when its content changed, and a reviewer gets each look once. `read_message` always gives it. A review’s threads and verdicts aren’t part of its look, or each word would send every reviewer its picture again. A change that leaves the picture the same, pixel for pixel, and the card as tall, sends none, and the answer says so; only if its agent was given all of that picture, and no other since.
- **Cut, not shrunk.** A model shrinks a tall picture until its text can’t be read, so a card comes in parts of 1,500 px, at most three, from its top (`CARD_PICTURES`). The answer says how much of a taller one they show.
- **The person never waits for a picture; an agent waits up to 8 seconds.** The card is in the room before its picture is taken. The answer that shows it, or a reviewer’s turn, waits for the picture from when it was first asked for, so calls on the same one don’t each wait, and Stop ends the wait. One capture serves both. When it can’t be taken, the answer says why, and the review goes on as text, with its picture tried once more in the reviewer’s next turn.
- **Three at a time.** Each page the browser draws takes its own memory, so a busy room’s captures queue (`server/card-queue.mjs`), and one an agent asks for with `view_app` goes first.
- **One that hangs costs one wait.** Its page is closed, and the others’ captures go on, an app’s too; the browser is closed only when the page won’t close. Those queued behind it go on without, and for two minutes cards come with no picture, at once. `view_app` still tries, and a picture that works ends the pause. A reviewer’s picture that never had its turn isn’t counted as tried.
- **The picture says what it lacks.** The capture page reaches Postbox alone, so a picture from another site is missing from it while the person sees it; the answer counts those. A diagram or picture still loading after 5 seconds is said too, if it’s in what the picture shows.
- **A reviewer loses none without a word.** A turn’s pictures go to the review that started it first. Each card comes whole or waits for the next turn, and a turn that carries any names those it had no room for. One whose picture is too large for any turn reads as text. Only what was given is noted as given.
- **Kept while it’s true.** The last 24 captures stay in memory, each for the whole item, its answer and a review’s state included, and for the person’s window and theme. One that failed, was unfinished, or is of a card that changed meanwhile isn’t kept.
- **Written for Codex alone,** in its own folder beside `view_app`’s (`.postbox/view`), each look over the last. Files are named by the item, since two conversations can share a folder and agents pick the same card ids.
- **A file for Codex,** whose scripts would print an image as text ([review-pictures.md](review-pictures.md), “A file for Codex”).

**Who gets one**

| | In the answer, and from read_message | In the reviewer’s turn |
|---|---|---|
| Claude Code, on this computer | Yes | Yes |
| Codex, on this computer | As a file its `view_image` opens | No: it reads the review with `read_message` |
| Antigravity and Kiro, on this computer | Yes | No: each reads the review with `read_message` |
| Any agent on a host | `view_app` alone | No |

What a backend gets follows its `images`, `scriptsTools` and `promptImages` capabilities, never its name.

**What it rests on**
- **Cards were shown broken, and nobody who could fix them saw it.** In the burndown room, the one review of 27 with a diagram had one that couldn’t be drawn (#996).
- **Agents use a picture they’re given.** In the runs recorded on #2528, all seven reviewers given a screenshot referred to it.

**What it costs,** measured on 2 January 2027 on one Mac with 18 cores, with the real tool call and browser and no model:

| Shown at once, by different agents | Typical wait | Longest wait | Chromium at its peak |
|---|---|---|---|
| 1 | 0.3 to 0.5 s | 0.6 s, starting the browser | 5 processes, 0.4 GB |
| 10 | 1.6 s | 2.6 s | 8 processes, 1.0 GB |
| 20 | 3.0 s | 5.0 s | 8 processes, 1.0 GB |
| 10, with no queue | 2.2 s | 2.5 s | 16 processes, 2.2 GB |
| 20, with no queue | 4.3 s | 4.3 s | 29 processes, 4.3 GB |

The rows for 10 and 20 are medians of five runs each, alternating with and without the queue on a busy Mac. Busier still, the longest wait for 20 reached 7.4 s, near the 8-second limit, and every picture came.

Memory adds up each process’s own count, so what they share is counted more than once. By Anthropic’s estimate of width × height ÷ 750 ([vision](https://docs.claude.com/en/docs/build-with-claude/vision)), a picture is about 180 tokens for a choice, 700 for a review with a diagram, and 4,224 for the most parts at the default window, for each agent given it. A wider conversation’s costs more.

**Not measured:** whether authors act on what they see. That needs real models.

**Revisit when**
- A room’s record shows authors passing over what their pictures show, or the pictures costing more than they catch.
- Agents on hosts need it: their reply already carries `view_app`’s and a review’s pictures.
