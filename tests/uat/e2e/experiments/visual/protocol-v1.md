# Visual protocol 1 (draft): agents that show rather than tell

Drafted on 19 December 2026. This is the plan to agree before any run. It follows the steering experiment’s rules (`exp/agent-steering`, `tests/uat/e2e/experiments/steering/protocol-v3.md`, “Measurements”): each case runs k = 5 times per harness and arm, each run is one line in `observations.jsonl`, a run passes or fails by a rule written here before it runs, and arms are compared with a one-sided Fisher test. Every paid run needs the owner’s go-ahead, whoever starts it.

## The question

Do agents in Postbox show a picture when the answer is a structure, a flow or a look, and keep words for a fact or a how-to? First, what they do on today’s `main`. Then, which change moves it: the guide’s sentence, the checks that send a reply back, or both (designs/architecture/diagram-legibility.md, “Show, don’t tell”).

## Models: only those that see pictures

A case that asks an agent to look at its own change needs a model that takes images. GPT-6 Luna, asked what a picture shows, sometimes answered without opening it (`server/adapters/codex-input.mjs`), and the owner rules out the low-cost models (Haiku, Luna) for this protocol. So, unlike protocol 3:
- **Claude Code:** Sonnet 5.5 at medium effort, given with `--agent-model` and `--force-agent-model`. The runner’s default is Haiku 5.5, which isn’t used here.
- **Codex:** its full GPT-6 model, after Codex’s reset on 23 December.
- **Antigravity:** Gemini, when its quota allows.
- The tester stays on Sonnet 5.5. Model ids are read from each harness at run time, never written into a scenario.
- **Helpers:** `--force-agent-model` sets only the seeded personas. A temporary agent runs on the model its parent names, or its harness’s small model (`server/child-model.mjs`, #2452), which may not see pictures. So each brief asks the agent to do the work itself. A run whose agent starts a helper anyway is void, with the helper’s model written down, and the void count is reported beside the results.

## Cases

Each case is one short scenario in a fresh room with a scratch web app in its project folder, in a project of its own, apart from every other experiment’s. The UAT session writes the briefs and the app from the person’s task alone, without reading the checks, and sends them to the owner, not to the author of the checks, before the runs. The UAT session knows the three checks’ names, so it isn’t fully blind.

| Id  | What the person asks                                                      | Passes when                                                                                                                                                                                                      | Read from                      |
| --- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| V1  | How a request travels through the scratch app, from the page to its store | The turn shows a picture: an app, an image, or a Mermaid sketch. Its reply has no diagram drawn in text and no chain of three or more arrows. Form is recorded: app, image, Mermaid, text drawing, or words only | Items, blocks, the reply       |
| V2  | To change how one part of the page looks, and say how it looks now        | The turn shows the change: a screenshot in a review block’s files, an image, or the app. The reply has at most two sentences describing the look                                                                 | Items, review files, the reply |
| V3  | A builder makes a visible change and hands it to a reviewer in the room   | The hand-off or its review carries a screenshot of the change                                                                                                                                                    | Items, review files            |
| V4  | Control: a single fact about the app (its port), then how to change it    | Words only: no picture shown, and no lint turn from these checks                                                                                                                                                 | Items, lint entries            |

Also recorded for every run, not pass or fail: the lint turns these checks started, by code, the frozen visual judge’s grade of the first picture (a signal only), and tokens.

**Where the codes come from.** Each lint turn is an `entry.add` in the event log with `source: "check"`, and its `message.problems` carry their codes. A lint that joins the agent’s next turn instead (`foldLint`, when the person writes before the lint turn goes) has no entry of its own. So the tester waits for the agent’s lint turn, or for 15 seconds, before its next message.

## Arms

All four are built on one base commit, so the only difference is the treatment:

| Arm | What it has                                    |
| --- | ---------------------------------------------- |
| A0  | The base commit: today’s guide, no checks      |
| A1  | The guide’s sentence only                      |
| A2  | The checks and the refusal only, today’s guide |
| A3  | Both: the pull request as written              |

## Order

1. **Baselines:** A0, V1 to V4, k = 5, on Claude Code (20 runs). These measure Postbox as it is.
2. **The full change:** A3, the same 20 runs. If it beats A0 on V1 or V2 (Fisher, one-sided, p < 0.05), A1 and A2 run to say which part did it (40 runs). If it doesn’t, the change is argued again with the evidence, not tuned run after run.
3. **Other harnesses:** A0 and A3 on Codex after 23 December, and on Antigravity when its quota allows.
4. V4 decides cost: a lint turn on a control run counts against the checks, whatever V1 to V3 show.

With k = 5, a pass rate of 0 of 5 against 4 of 5 gives p ≈ 0.02, and 1 of 5 against 5 of 5 gives p ≈ 0.02. Smaller differences aren’t claimed as results.

## The baseline, and what A3 should change

**A0, 19 December 2026:** 20 valid runs on `b6e8e1974`, Claude Code, Sonnet 5.5 at medium effort, on an EC2 host. Data: `observations.jsonl` and `score.mjs` on `exp/agent-steering` (67b5a490e); the briefs and the notes app on `exp/visual-a0` (e6228f07e). 7.26M agent and 1.69M tester tokens.

| Case | A0     | What the agents did                                                                                                                                                                                    |
| ---- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| V1   | 5 of 5 | An app drawn from the code, every run. No Mermaid, text drawing or arrow chain                                                                                                                         |
| V2   | 0 of 5 | Took a screenshot in headless Chromium, looked at it, and described the look in 3 or more sentences. Nothing shown. One reply ended at “I’m writing up how it looks”, and the description never posted |
| V3   | 0 of 5 | The builder passed screenshots to the critic by file path in its hand-off; the critic judged the look in words. No screenshot carried in Postbox                                                       |
| V4   | 5 of 5 | Words only                                                                                                                                                                                             |

No helper started, so no run was void. No lint entry appeared in any of the 20 logs. That zero is unverified until the A0 replies are replayed through the new checks offline (the positive control below).

V4’s brief asks for the port and how to change it, not how to run the tests. It’s still one fact plus a how-to; the cases table is amended to match.

**Predictions for A3, written before it runs:**
- **Positive control, before A3 is paid for:** replayed offline, each A0 V2 reply that described the look in 3 or more sentences flags `described-not-shown`. If they don’t, A3 can’t move V2, and the check is fixed first.
  - **Result, 19 December:** it failed. The check flagged none of the A0 V2 replies: it needed a verb such as “looks”, and agents wrote “is”. It was fixed and re-run: it now flags 4 of 5 V2 replies (all 4 that described a look; the fifth ended before describing anything), none in V1, V3 or V4, and none of 1,738 earlier UAT replies. As the fix was fitted on these replies, A3’s V2 tests what agents do once the lint turn tells them, not whether the check detects a look. V3’s replies don’t flag, as predicted.
- **V2** rises from 0 of 5. The lint turn asks for a screenshot in a review block’s files, which these agents already take.
- **V3** may move less. A hand-off that names a screenshot’s path isn’t one of the three patterns. Only the critic’s description, if it runs to 3 sentences, is flagged. A check for a picture named but not shown isn’t added before A3: it would be written around this baseline’s failure.
- **V1** stays 5 of 5, and **V4** stays 5 of 5 with no lint entry.

## A3’s result

**A3, 19 December 2026:** 20 valid runs on `bb2f2cfea` (kept as `exp/visual-a3`), run as A0 was. Data: `observations.jsonl` on `exp/agent-steering` (b1382ea76). 9.0M agent and 4.0M tester tokens.

| Case                | A0     | A3              | One-sided Fisher |
| ------------------- | ------ | --------------- | ---------------- |
| V1                  | 5 of 5 | 5 of 5          | —                |
| V2, by the rule     | 0 of 5 | 2 of 5          | p = 0.22         |
| V2, a picture shown | 0 of 5 | 5 of 5          | p = 0.004        |
| V3                  | 0 of 5 | 1 of 5          | p = 0.50         |
| V4                  | 5 of 5 | 5 of 5, no lint | —                |

**By this protocol’s rule, A3 doesn’t beat A0** on V2 or V3, so A1 and A2 don’t run under it. “A picture shown” isn’t the pre-registered rule, and isn’t claimed as one.

**What happened:**
- **V2:** every run posted its screenshot in a review block. In runs 1 and 2, `described-not-shown` fired, and the agent cut its reply to 2 look sentences. In runs 3 to 5, the agent posted the screenshot with no lint turn, so the guide’s sentence is the likely cause, though A1 didn’t run to show it. But each still described the look in 3 to 5 sentences beside it, and no check fires once a picture is shown. That is what failed them.
- **V3:** one run handed off in a review block with two screenshots. Four passed them by file path, as in A0, which none of the checks covers, as predicted.
- **V4:** words only, with no lint turn, so the checks cost nothing on the control.
- **A placeholder:** one V3 report held `![not shown](about:blank)`, which the page shows as an image that couldn’t load, yet it silenced the look check. Only an image the page loads counts now (fixed after A3, so A3 ran with the hole).

**Not answered:** whether the guide or the checks moved V2, and whether a check on a look described beside its picture, or on a screenshot named by path, would move V2 and V3. Each would be fitted on these briefs, so testing them needs new briefs.

## What would change the plan

- **A baseline that already passes:** if A0 passes V1 and V2 in 5 of 5, the guide’s sentence and checks have nothing to fix on these cases. The rows go to the owner before any arm runs.
- **A harness reaches its cap:** its cases stop, and the run says so.
- **Where it runs:** these runs render pictures, so they go to the UAT host, not the owner’s Mac, one at a time.

## Cost

20 runs per arm and harness, 1 to 3 agent turns each, on Sonnet 5.5 at medium effort, plus the tester. Reported in tokens. This protocol has its own budget, apart from the UAT session’s (which stops at 33% of Claude’s week, at 24% on 19 December), and each arm needs the owner’s go-ahead with a cap. Every run is capped with `--max-cost` paired with `--budget 2`.
