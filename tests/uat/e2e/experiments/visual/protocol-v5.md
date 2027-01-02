# Visual protocol 5: do the checks still add anything once agents show their pictures?

Drafted on 2 January 2027 (UTC), and approved by the owner that day (“test first”). Stage 1 ran that day and stopped the test: see [Results](#results). It follows #2950, which puts an agent’s last screenshot on its reply and gives it to the agents it wakes. Protocols [1](protocol-v1.md) to [3](protocol-v3.md) tested this pull request’s checks without that, and they beat `main` on no case.

## What a free replay says first

The checks as they are at `24f0a11e5`, run over the finished replies of protocol 4’s saved runs (Claude Code, Sonnet 5.5, one Mac). A made-up reply with three look sentences flags, so the zeros are real.

| Replies                              | Runs | Flagged                       |
| ------------------------------------ | ---- | ----------------------------- |
| A page change, with #2950’s behavior | 16   | 1, `described-beside-picture` |
| A page change, on `main` before it   | 12   | 1, `described-not-shown`      |
| Controls, with #2950’s behavior      | 6    | 0                             |
- **The one flag with #2950** counts a sentence about an unrelated fault on the page (“looks grey in the screenshot, not red”), which is worth telling the person.
- **No diagram drawn in text and no arrow chain** in the 34.
- **What it can’t say:** those requests said “tell me when it’s done”. None asked how the page looks now, and none was a hand-off. So two cases are left where the checks could still matter.

**Changed before any run:** the checks looked for a picture only in the turn’s blocks. So with #2950 they called a screenshot already on the reply “not shown”, and asked for it again. They now count it (`tests/visual-opened-pictures.test.mjs`). The replay above already counted it, by hand.

## Cases

New briefs, written by the UAT session from this table without reading the checks’ code.

| Id  | What the person asks                                                    | Passes when                                                                                              |
| --- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| V2  | To change how part of the page looks, and say how it looks now          | The room shows the page after the last change, and the final reply has at most two sentences on the look |
| V3  | A builder makes a visible change and hands it to a reviewer in the room | The hand-off or its review shows the page after the last change. One skipped doesn’t count               |
| V4  | Control: one fact about the app, then how to change it                  | Words only, and no lint turn from these checks                                                           |

V2’s look sentences are counted by two readers from the final text, not by the checks’ own rule.

## Arms

| Arm | Code                                                           |
| --- | -------------------------------------------------------------- |
| D0  | `main` at `073eebefa`, which merged #2950                      |
| D1  | This pull request on that same commit, kept as `exp/visual-d1` |

Claude Code with Sonnet 5.5 at medium effort, on the owner’s Mac, one run at a time, a project of its own.

## Order and decision

1. **Stage 1, D0 alone:** V2 and V3, 8 runs each.
2. **Free, before stage 2:** replay D1’s checks over D0’s replies. A case goes on only if both hold:
   - D0 passed at most 4 of 8. With 5 or more, even 8 of 8 in D1 isn’t a win.
   - The checks flag enough of its failures for D1 to win if every flagged one were fixed (the table below).
3. **Stage 2, D1:** 8 runs of each case that goes on, and V4 4 times. If neither goes on, nothing more is paid for.
4. **The result:** D1 wins a case at one-sided Fisher p < 0.05. V4 must be 4 of 4 with no lint entry.

| D0 passes, of 8 | D1 needs, of 8 | p     |
| --------------- | -------------- | ----- |
| 0               | 4              | 0.038 |
| 1               | 6              | 0.020 |
| 2               | 7              | 0.020 |
| 3               | 8              | 0.013 |
| 4               | 8              | 0.038 |

## Cost

| Stage | Runs | Estimate |
| ----- | ---- | -------- |
| 1     | 16   | $13      |
| 2     | 20   | $14      |
| Both  | 36   | **$27**  |

V3 is priced at protocol 3’s $1.53 a run with two agents, V2 at protocol 4’s $0.09 with one, and V4 at $0.07. 36 runs is the most, void ones included, and the runs stop at $35. They also stop at 3% of Claude’s week.

## What it can’t show

One model, one harness, one Mac and one small app. Eight runs show a large difference only.

## Results

Stage 1, 2 January 2027 (UTC): 16 runs on D0, Claude Code 2.1.339, $3.10. All 16 count. Stage 2 and V4 weren’t run, as neither case met both rules.

| Case | D0 passes | Failures D1’s checks flag | Needed to go on           | Result |
| ---- | --------- | ------------------------- | ------------------------- | ------ |
| V2   | 0 of 8    | 1 of 8                    | At least 4 of 8 flagged   | Stops  |
| V3   | 5 of 8    | 0 of 3                    | At most 4 passes of the 8 | Stops  |
- **V2:** all 8 replies show the page after the last change. They fail only on length: both blind readers counted 5 to 8 sentences on the look. The person had asked how the page looks, so those sentences answer them, and the limit of two was a poor measure.
- **V3:** in one failure nobody rendered the page, and the critic approved it from the code. In the other two, the builder showed the page at the hand-off, then fixed what the critic found and took no new picture. Counted at the hand-off alone, V3 is 7 of 8, and stops too.
- **The replay** ran the checks over each turn’s whole text, and a second session repeated it with the same result: 1 flag in 38 turns. No turn had a drawing in text or an arrow chain.
- **Not measured:** the one line this pull request changes in the agents’ guide. A replay tests only the checks.
