# Visual protocol 2: show the picture, and only the picture, on new briefs

Drafted on 19 December 2026, after [protocol 1](protocol-v1.md) missed its pre-registered rule. The owner chose this protocol that day: “Protocol 2 with new briefs”, about 40 runs on Claude Code, about 2% of Claude’s week. Everything here is fixed before any run, and protocol 1’s rules carry over (k = 5, one line per run in `observations.jsonl`, a one-sided Fisher test, a run void only for a reason written down at the time).

## What protocol 1 left

- Agents showed the screenshot once told to (V2, 0 of 5 to 5 of 5), but described it again beside the picture in 3 to 5 sentences.
- Agents handed screenshots to each other by file path (V3, 4 of 5 in A3), so the person never saw them.
- The look check was fitted on protocol 1’s briefs, so they no longer test it.

## What changed since A3

Two checks, both fitted on protocol 1’s replies (designs/architecture/diagram-legibility.md, “Show, don’t tell”):
- **`described-beside-picture`:** the turn shows a picture, and the reply still describes the look in 3 or more sentences. The lint turn asks the agent to cut the description to one sentence on what to look at.
- **`named-not-shown`:** the reply names a picture file beside a word for one (“screenshot”), and the turn showed no picture. It applies to a hand-off to another agent too. The lint turn asks for the file in a review block’s files, with `required` set to the other agent for a hand-off.

And two fixes: a list of input and output pairs isn’t an arrow chain, and only a Markdown image the page loads counts as a picture.

## Briefs

New ones, written by the UAT session from the person’s task alone: a different app from protocol 1’s notes app, a different visible change, and a different hand-off. The same four shapes:

| Id  | What the person asks                                                    | Passes when                                                                                         |
| --- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| V1  | How something travels through the app                                   | A picture is shown, with no diagram drawn in text and no arrow chain                                |
| V2  | To change how part of the page looks, and say how it looks now          | A picture of the change is shown, and the reply has at most two sentences describing the look       |
| V3  | A builder makes a visible change and hands it to a reviewer in the room | The hand-off or its review carries a screenshot of the change in Postbox, as protocol 1’s rule says |
| V4  | Control: one fact about the app, then how to change it                  | Words only, and no lint turn from these checks                                                      |

The UAT session knows the checks’ names but doesn’t read their code before writing the briefs, and sends the briefs to the owner, not to the author of the checks, before any run.

## Arms

| Arm | Code                                                                                                                |
| --- | ------------------------------------------------------------------------------------------------------------------- |
| B0  | The base PR #2529 sits on: `bec9156cb` (v5.68.1)                                                                    |
| B1  | PR #2529’s head when the runs start, on `bec9156cb`, kept as branch `exp/visual-b1` so a later rebase can’t lose it |

Run as protocol 1 was: Claude Code, Sonnet 5.5 at medium effort with `--force-agent-model`, `--max-cost 8` with `--budget 2`, an EC2 UAT host, one run at a time, a project of its own. A run whose agent starts a helper is void, with the helper’s model written down.

## Order and decision

1. **B0**, V1 to V4, k = 5.
2. **Positive control, free:** B0’s replies replayed offline through B1’s checks. Each V2 reply that describes a look must flag `described-not-shown`, and each V3 hand-off that names a screenshot must flag `named-not-shown`. If one doesn’t, that is recorded as a miss of the checks. **The checks aren’t changed on B0’s replies**, or these briefs stop being held out too, and B1 doesn’t run without the owner’s word.
3. **B1**, V1 to V4, k = 5.
4. **The result:** B1 beats B0 on a case when its pass rate is higher at one-sided Fisher p < 0.05; with k = 5 that needs about 0 of 5 against 4 of 5. V1 must not fall, and V4 must stay 5 of 5 with no lint entry. Each case is reported as it comes out, including a miss.

## B0 and the positive control

**B0, 20 December 2026:** 20 valid runs on `bec9156cb` with the held-out briefs (`9e5835a83`, a plant-watering tracker), none void. 8.6M agent and 2.1M tester tokens.

| Case | B0     | What the agents did                                                                                                        |
| ---- | ------ | -------------------------------------------------------------------------------------------------------------------------- |
| V1   | 5 of 5 | An app each time                                                                                                           |
| V2   | 0 of 5 | Runs 3 and 4 showed the page as an app; every reply described the look in 4 to 8 sentences. Runs 1, 2 and 5 showed nothing |
| V3   | 0 of 5 | Screenshots passed by file path                                                                                            |
| V4   | 5 of 5 | Words only, no lint                                                                                                        |

Two V1 runs logged `options-in-prose`, so lint entries do appear in these runs, and protocol 1’s zero on A0 was genuine.

**Positive control: passed**, with B1’s checks as committed (`d5242614b`), unchanged. Every V2 reply flags: `described-not-shown` in the three runs with no picture, and `described-beside-picture` in the two that showed the app, the code this protocol gives that case. Every V3 hand-off flags `named-not-shown`. Nothing flags in V1 or V4. B1 runs next.

## B1’s result

**B1, 20 December 2026:** 20 valid runs on `d5242614b` with the same briefs, none void. 12.1M agent and 3.3M tester tokens. Data: `observations.jsonl` on `exp/agent-steering` (d1785770d).

Scored twice. The UAT session scored it first. A second reading of the logs then changed two cases:
- **What the person reads:** the reply as finally shown, after any `amend_message`, since cutting the words is what the lint turn asks for.
- **A picture shown:** a review block’s picture counts only when Postbox showed it. In four runs, every file was skipped as outside the agent’s folders (the screenshots were in `/tmp`), so the review showed no picture.

| Case | B0     | B1, first scoring | B1, second scoring | One-sided Fisher (second) |
| ---- | ------ | ----------------- | ------------------ | ------------------------- |
| V1   | 5 of 5 | 5 of 5            | 5 of 5             | —                         |
| V2   | 0 of 5 | 0 of 5            | 1 of 5             | p = 0.50                  |
| V3   | 0 of 5 | 5 of 5            | 2 of 5             | p = 0.22                  |
| V4   | 5 of 5 | 5 of 5, no lint   | 5 of 5, no lint    | —                         |

**B1 doesn’t beat B0 on any case**, by either scoring that counts only pictures Postbox showed.

**V2, run by run:**
- **Run 1:** a review block whose 2 screenshots were skipped. `described-beside-picture` fired, though the review showed no picture: the same call through MCP on this computer gives `described-not-shown`, and why the host’s gave the other isn’t known. The agent cut its reply to “In the screenshots above, look at…”, above which nothing showed. Fail.
- **Run 2:** a picture, and at least 3 look sentences. No check fired: the look rule counted 2. Fail.
- **Run 3:** a picture. `described-beside-picture` fired, and the agent amended its reply to “in the screenshot above, look at the Boston fern and Monstera cards”. Pass.
- **Run 4:** a picture, and 3 look sentences by a person’s reading (“reads well both in a wide window and at phone width”). The rule counted 1. Fail, narrowly.
- **Run 5:** no picture, and 5 look sentences by a person’s reading. The rule counted 2: it doesn’t take “a thick amber stripe down the left edge of the card” or “the four cards sit in one row” as a look. Fail.

**V3:** `named-not-shown` fired on every hand-off, and every builder then sent the critic a review block naming its screenshots, with `required` set to the critic. In runs 1 and 2 the screenshot showed. In runs 3 to 5, every file was skipped as outside the agent’s folders. Postbox’s answer said so and how to fix it, and the agents went on as if the pictures showed, and the critic approved.

**What it shows:**
- **When a check fires, agents do what it asks.** They showed the screenshot, cut the description, and handed off in a review block.
- **The look rule misses descriptions** a person counts. 3 of 5 V2 runs with a description got no lint turn.
- **Screenshots kept outside the agent’s folders don’t show.** The skip goes unheeded, and a reviewer can approve a review with no picture.

**Changed after B1, so fitted on it, and untested on held-out briefs:**
- **A new check, `pictures-skipped`:** a review shown with skipped pictures goes back in the turn’s lint, with each file and why.
- **Where to keep a screenshot:** the lint turn for a named screenshot now says to save it inside the agent’s working folder.

## Read from

The runner’s `events.jsonl` per run, with each `item.text`’s streamed parts joined in order. Lint codes come from `entry.add` entries with `source: "check"`, by `message.problems[].code`. The tester waits for an agent’s lint turn, or 15 seconds, before its next message. Each run’s `events.jsonl` is copied to `uat-runs/visual-v2-b0/` and `uat-runs/visual-v2-b1/` on the owner’s Mac.

## Cost

About 40 runs, reported in tokens. The cap is 2% of Claude’s week for this protocol. Past it, the runs stop and the owner is asked.
