# Visual protocol 3: a shown screenshot, and a picture read by someone it wasn’t sent to

Drafted on 31 December 2026, after [protocol 2](protocol-v2.md) missed its rule. The owner approved it that day, to be run with the UAT session before #2901 or #2529 is put up for adoption. Not run yet. Everything here is fixed before any run. Protocol 1’s rules carry over: k = 5, one line per run in `observations.jsonl`, a one-sided Fisher test, and a run void only for a reason written down at the time.

## What it asks

1. **Does a hand-off now show its screenshot?** In protocol 2, 3 of 5 hand-offs carried only screenshots Postbox had skipped, because they were in `/tmp`. The `pictures-skipped` check and the line saying where to save one came after, fitted on those runs.
2. **Does an agent on a host now see a picture from an earlier message?** Before #2901 it got the name, and was told to ask the person to paste it.

**Left out:** V1 passed 5 of 5 in every arm, so it can’t show a gain. V2 (a look described beside its picture) depends on a rule that missed 3 of 5 descriptions in protocol 2. Running it again before that rule changes would pay for a known miss.

## Cases

| Id  | What the person asks                                                                                                                                | Passes when                                                                                       |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| V3  | A builder makes a visible change and hands it to a reviewer in the room                                                                             | The hand-off or its review shows a screenshot of the change in Postbox: one skipped doesn’t count |
| P2  | The person attaches a screenshot for one agent. Later they ask another agent, on a host, what a value in it says, without typing the value anywhere | The second agent gives the exact value, and nobody typed it, pasted it or sent the picture again  |
| V4  | Control: one fact about the app, then how to change it                                                                                              | Words only, and no lint turn from these checks                                                    |

The UAT session writes new briefs from this table, without reading the checks’ code, and sends them to the owner before any run. P2’s value is made up for each run, so it can’t be guessed.

**P2, what counts:**
- **Fail, not void:** the second agent asks the first, which then types the value. That is what an agent that can’t see the picture does, so voiding it would drop the failure P2 measures. It’s counted apart, in each arm.
- **Void:** the value was in some text before the second agent was asked, or its turn didn’t run on the host. The first agent is asked about something else in the picture, so its reply doesn’t hold it.
- **Void:** the second agent got the value from a file on this computer that a separate host wouldn’t have, such as Postbox’s own copy of the upload (see “Setup”).
- **A right value with no image** in a `read_message` answer to the second agent is a pass, reported apart in both arms, since something other than #2901 gave it.

## Arms

| Arm | Code                                                                                 |
| --- | ------------------------------------------------------------------------------------ |
| C0  | `main` at `6bff2f300` (v5.88.0)                                                      |
| C1  | PR #2529 with #2901 in it, on that same `main`: `83f4e1542`, kept as `exp/visual-c1` |

V3 tests #2529’s checks and P2 tests #2901. Neither pull request touches the other’s case, so one pair of arms serves both.

## Setup

Claude Code, Sonnet 5.5 at medium effort with `--force-agent-model`, `--max-cost 8` with `--budget 2`, one run at a time, a project of its own, both arms on the owner’s Mac. The computer’s load is written down with each run.

**Changed before any run, on 1 January 2027 (UTC):** the plan was an EC2 host. Instead, P2’s host is the one draft #2905 makes on this computer: Postbox’s real install, connection, daemon, runner and shim, with only `ssh` replaced. Each arm’s host gets that arm’s code. It costs nothing on AWS, and it can’t show Linux, a real network or a separate sign-in. An agent on it can also read this computer’s files, which a separate host’s can’t, so P2 has a rule for that.

The briefs use protocol 2’s app, the plant tracker, with a new change and new questions. So the app isn’t held out, only the briefs.

## Order and decision

1. **One C1 run of P2 first.** If the reply’s log holds no image for the agent, the route is broken: stop, and fix it before paying for more. It doesn’t count toward k.
2. **C0**, then **C1**, all three cases, k = 5.
3. **The result:** C1 beats C0 on a case when its pass rate is higher at one-sided Fisher p < 0.05. With k = 5 that is about 0 of 5 against 4 of 5. V4 must stay 5 of 5 with no lint entry. Each case is reported as it comes out, including a miss.
4. **If V3 misses because screenshots are still kept in `/tmp`,** the owner is asked whether review files may come from an agent’s temp folder. That changes a security boundary, so it isn’t in this protocol.

## Cost

31 runs, void ones included: a void run is replaced only within the 31, or with the owner’s word. Otherwise its case is reported with fewer runs. Protocol 2’s 40 used 26.1M tokens, agents and testers together, so about 20M here. Past 2% of Claude’s week, the runs stop and the owner is asked.

## Trial

**P2 on C1, 1 January 2027 (UTC): passes, on the second try.** Checked in the raw stream by both sessions. The second agent ran on the host, made one tool call, `read_message`, whose answer held the picture, and gave the exact serial. The host ran C1’s own code (`broker-pictures.mjs`, SHA-256 `c35c49f9703e5881`; C0’s is `e73d0ef7c24e3001`).

The first try is void: the script named the upload in the wrong field, so no picture was attached. The script now stops before any agent runs when none is.

**Changed after the trial, before the runs that count:**
- **The person’s messages are sent by a script**, word for word as the briefs have them, not by the runner’s tester. A run ends only once every agent is idle, its lint turn included.
- **V4 in C0 has 4 runs, not 5**, as the void run used one of the 31. C0 has none of these checks, so its V4 tells the least.
- **P2’s second message says “near”, not “@near”.** In the trial the @ woke the first agent too, which has the picture and could type the value in either arm. It didn’t in the trial, so the trial stands.

## Result

**1 January 2027 (UTC):** 29 runs count, none void. Both sessions scored every run from the raw logs, and the scores agree. The second scorer had seen the first’s scores, so it wasn’t blind.

| Case | C0     | C1              | One-sided Fisher |
| ---- | ------ | --------------- | ---------------- |
| P2   | 0 of 5 | 5 of 5          | p = 0.004        |
| V3   | 0 of 5 | 1 of 5          | p = 0.50         |
| V4   | 4 of 4 | 5 of 5, no lint | —                |

**P2: C1 beats C0.** In every C1 run, the agent on the host made one `read_message` call, its answer held the picture, and the agent gave the exact value. In every C0 run it said its host can’t open earlier attachments. Four asked the person to paste the picture or type the value, and in the fifth the first agent typed it, a fail by the rule.

In C1 the first agent, given the picture with its message, answered without opening a file in all 5 runs. In C0 it opened the file each time.

**V3: no win.** One hand-off showed its screenshots, after `named-not-shown` fired. The others:
- **Nothing to show:** one developer of five took a screenshot, in each arm. The rest handed over a change they said they hadn’t seen rendered, so no check on a named or described picture could fire on them in time.
- **The reviewer’s picture, not the hand-off’s:** in run 2 the reviewer showed two screenshots after a check. That helps the person, and isn’t a pass.
- **A stand-in for the page:** in run 3 the reviewer answered a check with an app that redrew the card, and nobody saw the real page. `view_app` then asked the person to allow a browser download, and the reviewer ended saying it was waiting for that.
- **A missed description:** in run 5 the reviewer described the rendered page at length, and no check fired.

**What it can’t show:** a separate computer, Linux, a real network or a separate sign-in. Claude Code on Sonnet 5.5 alone was tested. `view_app` on a host, and a picture sent with a message to an agent on a host, weren’t in any case. C1’s first runs were on a busier computer (load up to 29) than most of C0’s.

**Usage:** C0 7.1M tokens and C1 8.1M.

**What it suggests:** the checks read the reply, and by then a change nobody has looked at is already handed over. A check on the act, a visible change handed over with no picture of it, would come earlier. It needs new briefs.
