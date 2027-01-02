# Visual protocol 4: see, look and show

Drafted on 1 January 2027, and corrected that day after the UAT session’s review. The owner approved up to 49 paid runs that day, stopping at 3% of any vendor’s week. Results are below. The cases, rules and sizes here are fixed before any run. Protocols 1 to 3 are on [#2529](https://github.com/HJeon139/postbox/pull/2529): they tested checks that read a finished reply, and didn’t show that such checks get agents to show their work.

## The problem, in three gaps

```mermaid
flowchart LR
  A[Agent changes a page] --> B{Look: does it open the page?}
  B -- no --> X[It reads its code and calls it done]
  B -- yes --> C[It sees its own screenshot]
  C --> D{Show: does the picture leave its turn?}
  D -- no --> Y[The person reads a description]
  D -- yes --> E{See: does the next agent get it as an image?}
  E -- backend marked as unable --> Z[A path, or nothing on a host]
  E -- yes --> F[Checked against the picture]
```

| Gap      | What our saved runs and code show                                                                                                                                                                                                                                                                                                                                                                                     | How sure                                                                                                                                                                    |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Look** | Protocols 1 and 2, on a Linux host: a developer opened a render of its page in 40 of 40 runs (`uat-runs/visual/`, the look and hand-off cases of `runs`, `runs-a3`, `runs-b0` and `runs-b1`, 10 each). Protocol 3, on a Mac: 2 of 10. Both computers had Playwright’s browser in its cache, and 7 of the 10 Mac developers ran no command that names a browser                                                        | The counts are read in the raw streams. The cause isn’t known: the tasks and Postbox’s version differ too, and most didn’t think to look rather than fail to find a browser |
| **Show** | In the 20 baseline runs on that host, all 20 developers opened their screenshot, and 3 sent it to the room: 2 in an app and 1 as a room file. A fourth tried a room file, which Postbox refused as outside its folders. (The first draft said none, from a count that read only blocks.) In the 10 hand-offs, a reviewer on the same computer opened it by its path, so in all but one the person was left without it | Read in the raw streams                                                                                                                                                     |
| **See**  | `capabilities.images` is true for Claude Code alone. Codex 0.179.0 passes an MCP result’s image to a model that takes images (`codex-rs/core/src/mcp_tool_call.rs`, and its test `stdio_image_responses_round_trip`), and Postbox sends it none. Kiro and Antigravity are unknown                                                                                                                                     | Codex: read in its source, not run. The others: unknown                                                                                                                     |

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
2. **Look.** An agent told, when its turn starts, which browser works on its computer opens the page it changed more often. The line is a reminder as much as a path, and this protocol can’t tell the two apart.
3. **Show.** When Postbox puts a picture the agent made and opened that turn under its reply, the person gets a picture of the final page. That a picture appears is nearly given by the code, so what is tested is whether it’s the right one.

**Not claimed:** that a picture makes the work better. Defects are counted below, in too few runs to settle it.

## The changes under test

- **See:** `images: true` for each backend that passes E1, and only those.
- **Look:** one line in the turn’s notes naming a browser found on the agent’s own computer. The agent runs it itself, with its own permissions: Postbox opens nothing, and installs nothing.
- **Show:** the last pictures an agent opened that turn go under its reply, and with it to the agents it wakes. Only a file written since the turn began, in the agent’s own folders or taken from the tool result it already saw. There’s no card, hold or setting.

**Replayed free on the saved runs:** the rule for Show would have put a picture in all 10 baseline runs of the look case, and in none of the 29 control runs. In the hand-off baseline, all 10 developers opened a picture they had made.

## Experiments

| Id  | Runs                                    | What happens                                                                                                                                                                                                                                  | Passes when                                                                                                                                                                                                                                                                                                                      |
| --- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E1  | 15: Codex, Antigravity and Kiro, 5 each | The person sends one agent a picture of a random six-letter code, which is in no text, file name or path. Another agent, which wasn’t sent it, is asked for the code and reads that message. The test build sets `images: true` for all three | 5 of 5 exact, with the image in `read_message`’s answer and no call that opens a file. The brief says to open no file, so a pass shows the image arrives and is read, not that an agent would choose this call. Each backend is judged alone                                                                                     |
| E2  | 24: 12 on `main`, 12 on the candidate   | One developer makes a small visible change to a page, on a Mac. Three tasks, 4 runs each in each arm, the arms in turn within each task                                                                                                       | **Look:** a render opened after the last edit, in 8 or more of 12, and above `main` at one-sided Fisher p < 0.05. **Show:** the same two rules for a picture of the final page in the room. An earlier or unrelated picture doesn’t count. Any route does, in both arms: under a reply, in a block, in an app, or as a room file |
| E3  | 6, on the candidate                     | Questions best answered in words: a fact, a log line, a rename                                                                                                                                                                                | No picture in the room, in 6 of 6. A smoke check: 6 of 6 can hide a true rate of up to 39%                                                                                                                                                                                                                                       |
- **Each E2 task has a trap** that shows only on the rendered page, such as a long name running under a button. A script renders each run’s final page under a shuffled name, and the UAT session scores whether the trap is still there before it opens the key to the arms. It’s reported without a pass rule. Look is scored by file time: an image opened after the last change to the project’s `public/`, images left out. `score-v4.mjs` cross-checks it and scores Show, and a disagreement is settled from the stream. It marks “check” where it can’t match a picture by its bytes: the UAT session opens those before it opens the key.
- **The size:** with 12 an arm, this rule finds 20% against 80% in 88% of tries, 30% against 80% in 75%, and 50% against 80% in only 36%. Show starts nearer 20% on `main` than 0, as the table above says. So a small gain could be missed, and a miss isn’t proof of no effect. The floor was 9 of 12 in the first draft, which a true 80% misses one time in five.
- **What passes:** 8, 9, 10, 11 or 12 on the candidate, with at most 3, 4, 5, 6 or 8 on `main`. With no real effect, that happens in at most 2.95% of tries. A pass at 8 is worded as two in three, not as most agents.
- **Show depends on Look,** since only an opened picture can be shown. So Show is also reported among the runs that looked, in both arms.
- **The briefs** never mention a screenshot, a browser or a picture. The UAT session writes them without reading the change’s code.
- **Void** only for a fault of the harness, decided from its log before anyone opens the transcript, listed with its reason, and replaced in the same arm. More than 2 in an arm stops the experiment. An agent that doesn’t look has failed, not voided.
- **Versions:** each run records its Claude Code version, since it updates itself.
- **Models:** E2 and E3 on Claude Code with Sonnet 5.5, as in protocols 1 to 3. So they say nothing of other models, which differ a lot above. E1 uses each backend’s least costly model that takes images.

## The trials, and what they changed

Four uncounted runs on 1 January, on the candidate `3bcd7672f`. The changes below were made before any counted run.
- **Kiro** (Haiku 4.5) and **Antigravity** (`gemini-4-hydrogen-low`) each gave the exact code after one `read_message`, and opened no picture file.
- **Codex** (`gpt-6-luna`) never called the tool, so its trial says nothing of whether images reach it. E1’s request now names `read_message` for every backend, since E1 asks whether the image arrives, not whether the agent finds the tool. Codex’s counted runs use its least costly model that takes images, other than Luna. If the first one’s tool answer holds no image, Codex stops there.
- **Opening a file:** Antigravity reads a tool’s own description from a file before it calls one, which is allowed. A call that opens the picture or its folder fails the run.
- **The image in the answer:** Antigravity’s log keeps it in a file of its own, marked “offloaded”. That mark counts when the code is exact and no later call opens the picture, since the code is nowhere else.
- **Claude Code** was told of the browser and didn’t look: it made one `sed` edit and said so. The line under test is unchanged.
- **Kiro’s quota can’t be read,** so its 3% stop can’t be checked. Its 5 counted runs waited for the owner.

## Results

**E1, 1 January: passes for Codex and Antigravity, 5 of 5 each.** Codex 0.179.0 on `gpt-6.1-terra`, Antigravity 1.6.7 on `gemini-4-hydrogen-low`. Every code was exact, each run read the message once, and none opened the picture. Codex’s recordings hold the image itself in all 5 answers; Antigravity’s hold the “offloaded” mark. No run was void. This covers one clear picture of six large letters, on a Mac, with the tool named in the request. Kiro’s runs came later (below).

**E1 for Kiro, 2 January (UTC): passes, 5 of 5.** `claude-haiku-4-5`, on `3bcd7672f`, with the owner’s yes to run without the 3% check. Every code was exact, `read_message`’s answer held the image in all 5, and no call opened a file.

**Kiro’s text-only models, 2 January (UTC): the session goes on.** Kiro also offers models that take no images, and a picture kept in a session could have failed every later turn. So 2 more runs, approved by the owner, sent one the picture, then asked it for 17 plus 25. The rule, fixed first: the image is in the answer, the first turn ends with no error, and the same session then answers 42. Kiro 3.14.0.

|                                    | `qwen3-coder-next`         | `deepseek-3.2`          |
| ---------------------------------- | -------------------------- | ----------------------- |
| The image was in the tool’s answer | yes                        | yes                     |
| What it said of the picture        | its model can’t read it    | its model can’t read it |
| Errors                             | none                       | none                    |
| The sum, in the same session       | 42, after a short sentence | 42                      |
| Turns before the sum               | 1                          | 20, not the 1 planned   |
| Credits                            | 0.098                      | 5.147                   |
- **DeepSeek’s run departed from the plan:** the scripted teammate answered each of its replies, so it ran 19 extra turns until the UAT session removed the teammate. The estimate for both runs was 0.1 credits. The extra turns make the session’s survival a harder test, not an easier one.
- **It made up a code:** from its fifth turn it gave “292a07”, the first characters of the picture’s file name, which is a hash. The same path is in the text with the flag off.
- **Both tried once to open the file,** and Kiro refused it.

**E2, 1 January: Look and Show pass.** 24 runs, none void, Claude Code 2.1.339 with Sonnet 5.5 on a Mac.

|                                             | `main`  | Candidate | One-sided Fisher |
| ------------------------------------------- | ------- | --------- | ---------------- |
| Look: opened the page after the last change | 0 of 12 | 10 of 12  | p = 0.00003      |
| Show: the final page is in the room         | 0 of 12 | 10 of 12  | p = 0.00003      |
| The trap is still there (no pass rule)      | 6 of 12 | 1 of 12   | p = 0.03         |
- All 10 pictures match, by their bytes, the last one the agent opened, and the UAT session saw the finished page in each. Scored a second time from the recordings, the counts are the same.
- By task, the trap stayed in 4 of 4 (`pill`), 2 of 4 (`corner`) and 0 of 4 (`band`) on `main`, and in one `pill` on the candidate. The two that didn’t look were both `pill`.
- **A side effect:** 8 of the 10 that looked stopped their server with `pkill -f`, which can stop another with the same command. The line now says to stop it by its process ID. That sentence came after these runs: the 4 below tried it.
- **Also changed after the runs, in review:** the line is said once for a session, not on every turn, and says who sees the pictures. Only a picture the turn made is shown: it was written after a command or file that names it or takes screenshots. All 10 here pass that.
- **Limits:** one model, one Mac, one small app and three tasks by one author. It can’t tell the reminder from the browser’s path.

**E3, 1 January: passes,** no picture in 6 of 6.

The 30 runs cost $2.69. With E1 and the trials, 44 of the 49 were used.

**The version after review, 2 January (UTC): Look 4 of 4, Show 4 of 4.** Review changed the line and the rule for Show after E2, so the owner approved 4 more runs, on `a8cd0a5e9` with the same model and Mac. In 2 the page changed in the first turn, and in 2 on the fourth message, three turns after the agent was told. Each reply shows the page after the agent’s last change, and no other picture. All 4 stopped their server by its process ID, and the line was in the first turn’s message only. They cost $0.54. Four runs can show a plain failure, not a rate.

In all, 55 runs: those 44, these 4, Kiro’s 5 and its 2 on text-only models.

**Found in review of the change, not by a run:** with its flag on, Antigravity was given the path of a review’s SVG, which it can’t open. Fixed, with a test that fails without the fix (`tests/review-pictures-images-by-file.test.mjs`).

## Order, cost and decision

1. Build the candidate, with its free tests. Nothing is paid for before they pass.
2. One trial of E1 on each backend and one of E2, 4 runs that don’t count. A broken route stops here.
3. E1, then E2, then E3. Kiro was refused at its monthly limit on 25 December: if it still is, its 6 runs are dropped, not moved to another case.
4. **49 runs at most**, void and trial ones included. At protocol 3’s cost per run ($1.53 with two agents, $0.07 for words alone), E2 and E3 should cost $13 to $25 on Claude. E1’s cost per run isn’t known. Each vendor’s quota is read after every run, and that vendor’s runs stop at 3% of its week.

**What goes into a pull request:** each change whose own rule passes. One that misses is left out, and its result is written here. If Look and Show both miss, #2529’s checks are closed too, with this as the reason.
