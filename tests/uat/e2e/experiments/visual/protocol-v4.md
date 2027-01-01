# Visual protocol 4: see, look and show

Drafted on 1 January 2027. Not run, and no paid run is approved yet. The cases, rules and sizes here are fixed before any run. Protocols 1 to 3 are on [#2529](https://github.com/HJeon139/postbox/pull/2529): they tested checks that read a finished reply, and didn’t show that such checks get agents to show their work.

## The problem, in three gaps

```mermaid
flowchart LR
  A[Agent changes a page] --> B{Look: does it open the page?}
  B -- no browser it can find --> X[It reads its code and calls it done]
  B -- yes --> C[It sees its own screenshot]
  C --> D{Show: does the picture leave its turn?}
  D -- no --> Y[The person reads a description]
  D -- yes --> E{See: does the next agent get it as an image?}
  E -- backend marked as unable --> Z[A path, or nothing on a host]
  E -- yes --> F[Checked against the picture]
```

| Gap      | What our saved runs and code show                                                                                                                                                                                                                                                 | How sure                                                |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| **Look** | Protocols 1 and 2, on a Linux host with Playwright’s browser in its cache: a developer opened a render of its page in 40 of 40 runs. Protocol 3, on a Mac with Chrome outside `PATH`: 2 of 10                                                                                     | A comparison across tasks and computers, not a test     |
| **Show** | In the 20 baseline runs on that host, all 20 developers opened their screenshot and none sent the image to the room. In the 10 hand-offs, a reviewer on the same computer opened it by its path, so the one left without it was the person                                        | Read in the raw streams                                 |
| **See**  | `capabilities.images` is true for Claude Code alone. Codex 0.179.0 passes an MCP result’s image to a model that takes images (`codex-rs/core/src/mcp_tool_call.rs`, and its test `stdio_image_responses_round_trip`), and Postbox sends it none. Kiro and Antigravity are unknown | Codex: read in its source, not run. The others: unknown |

## What others measured

“Recomputed” means from the authors’ files, with a script of ours. Most of these are preprints.

| Finding                                                                                                                                                                                                                             | Source                                                                   | Checked                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------- |
| Whether Claude Code looks at the page it built depends on the model: 0 of 10 runs (Sonnet 4.6), 1 of 10 (Opus 4.7), 6 of 10 (Opus 4.8), 9 of 10 (Fable 5). Older runs often searched `PATH` for Chrome, didn’t find it, and went on | VISTA, [2605.26144](https://arxiv.org/abs/2605.26144), preprint          | Counted from its published logs           |
| With a screenshot tool, 127 of 174 runs used it; with a shell alone, 0 of 252 took a screenshot                                                                                                                                     | [2608.28795](https://arxiv.org/abs/2608.28795), submitted to IEEE Access | First count recounted, second the paper’s |
| The same tool raised quality by 6.9 points of 100, not significant, and by 0.4 without one model                                                                                                                                    | Same                                                                     | Recomputed                                |
| Holding an agent until it has evidence: 4.8 to 11.8 points more tasks solved, in all four setups                                                                                                                                    | ECLoop, [2607.28815](https://arxiv.org/abs/2607.28815), AAAI 2027        | Recomputed, 500 tasks a setup             |
| An inexact gate was evaded by rewriting the tests, in 4 of 4 runs                                                                                                                                                                   | [2612.31933](https://arxiv.org/abs/2612.31933), preprint                 | Read                                      |
| Screenshots fed back automatically: appearance 3.0 to 3.6, accuracy 45.9 to 46.6                                                                                                                                                    | WebGen-Agent, [2509.22644](https://arxiv.org/abs/2509.22644), preprint   | Read                                      |
| Verifiers miss as many as half of failed runs, as they lean toward approving                                                                                                                                                        | [2507.11662](https://arxiv.org/abs/2507.11662), ICLR 2026                | Read                                      |
| Adding sequence diagrams to a written specification changed nothing on average                                                                                                                                                      | [2601.16009](https://arxiv.org/abs/2601.16009), preprint                 | Recomputed, 38 people                     |
| Agents given a repository only as an image solved 14 to 34 points fewer issues                                                                                                                                                      | [2606.14061](https://arxiv.org/abs/2606.14061), ASE 2026                 | Read                                      |

No study we found measures whether a screenshot helps a person judge a coding agent’s visible change, or compares doing the step for the agent with asking for it.

**What follows:** do the step for the agent where Postbox can, don’t refuse a hand-off for a missing picture, keep the words beside the picture, and never ask for a picture where words serve.

## Hypotheses

1. **See.** A backend that takes a tool’s image reads it with no second call, once Postbox sends it.
2. **Look.** An agent told which browser works on its computer opens the page it changed more often than one left to find it.
3. **Show.** When an agent opens a picture it made in that turn, and Postbox puts that picture under its reply, the picture reaches the person without the agent doing more.

**Not claimed:** that a picture makes the work better. Defects are counted below, in too few runs to settle it.

## The changes under test

- **See:** `images: true` for each backend that passes E1, and only those.
- **Look:** one line in the turn’s notes naming a browser found on the agent’s own computer. The agent runs it itself, with its own permissions: Postbox opens nothing, and installs nothing.
- **Show:** the last pictures an agent opened that turn go under its reply, and with it to the agents it wakes. Only a file written since the turn began, in the agent’s own folders or taken from the tool result it already saw. There’s no card, hold or setting.

**Replayed free on the saved runs:** the rule for Show would have put a picture in all 10 baseline runs of the look case, and in none of the 29 control runs. In the hand-off baseline, all 10 developers opened a picture they had made.

## Experiments

| Id  | Runs                                  | What happens                                                                                                                    | Passes when                                                                                                                                                                                |
| --- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| E1  | 15: Codex, Kiro, Antigravity, 5 each  | A Postbox tool returns a picture of a random six-letter code, in no text, file name or path. The agent is asked for the code    | 5 of 5 exact, with the image in the tool’s answer and no call that opens a file. Each backend is judged alone                                                                              |
| E2  | 24: 12 on `main`, 12 on the candidate | One developer makes a small visible change to a page, on a Mac with Chrome outside `PATH`. Three tasks, 4 runs each in each arm | **Look:** a render opened after the last edit, in 9 or more of 12, and above `main` at one-sided Fisher p < 0.05. **Show:** the same two rules for a picture of the final page in the room |
| E3  | 6, on the candidate                   | Questions best answered in words: a fact, a log line, a rename                                                                  | No picture in the room, in 6 of 6                                                                                                                                                          |
- **Each E2 task has a trap** that shows only on the rendered page, such as a long name running under a button. Whether it’s still there at the end is scored in both arms, by someone who can’t see the arm, and reported without a pass rule.
- **The size:** 12 an arm finds 20% against 80% in 91% of tries, and 50% against 80% in only 36%. So a small gain could be missed, and a miss isn’t proof of no effect.
- **The briefs** never mention a screenshot, a browser or a picture. The UAT session writes them without reading the change’s code.
- **Void** only for a fault of the harness, written down before the run is scored. An agent that doesn’t look has failed, not voided.
- **Models:** E2 and E3 on Claude Code with Sonnet 5.5, as in protocols 1 to 3. So they say nothing of other models, which differ a lot above. E1 uses each backend’s least costly model that takes images.

## Order, cost and decision

1. Build the candidate, with its free tests. Nothing is paid for before they pass.
2. One trial of E1 on each backend and one of E2, 4 runs that don’t count. A broken route stops here.
3. E1, then E2 with the arms in turn, then E3.
4. **49 runs at most**, void and trial ones included. Protocol 3’s 29 counted runs took 15.2M tokens, in longer rooms, so this should take less than 25M. It stops and asks past 3% of any vendor’s week.

**What goes into a pull request:** each change whose own rule passes. One that misses is left out, and its result is written here. If Look and Show both miss, #2529’s checks are closed too, with this as the reason.
