# The work ledger: built from tool calls, counted from diffs

Part of [the architecture](../architecture.md).

**Decision** ([#132](https://github.com/HJeon139/postbox/issues/132)). Each conversation keeps a ledger of what its agents’ turns changed, ran and published, and what they cost ([`server/ledger.mjs`](../../server/ledger.mjs), with the shared counting and totals in [`shared/work.mjs`](../../shared/work.mjs)). It lives in the store as `state.work[conversationId]`, a list of entries (`turn`, `file`, `change`, `command`, `commit`, `push`, `branch`, `external`, `publish`, `read`, `restore`) added and patched by `work.add` and `work.patch` events, so the Work view and the list under each turn’s last reply update live like everything else. A `publish` is an app the turn showed or updated, at its version, or a block it showed, read from the store when the turn ends; a `read` is a Read, Grep, Glob, WebFetch or WebSearch call’s path, pattern, URL or query (#195). The list’s rows come from the same entries (`turnRows` in [`shared/work-list.mjs`](../../shared/work-list.mjs)), so the list and Work can’t disagree. File copies and command output go to the blob store, never into the log.

```mermaid
flowchart LR
  S[a harness’s stream] --> M[its adapter, through the harness-event contract]
  M -->|"toolUse: whole input, before it runs"| L[ledger]
  M -->|"toolResult: tool_use_result"| L
  M -->|"taskEnded, usage"| L
  L -->|"read the file before / after"| F[(person’s files)]
  L -->|copies, output| B[(blob store)]
  L -->|"work.add / work.patch"| ST[(store)]
  L -->|"each command: HEAD and branches"| G
  W[Work view] -->|"GET …/work/git"| G["git, read only"]
```

**What it rests on**
- **Recorded, not guessed.** Two real turns are fixtures ([`ledger-edits.jsonl`](../../tests/fixtures/claude-code/ledger-edits.jsonl), [`ledger-push.jsonl`](../../tests/fixtures/claude-code/ledger-push.jsonl)). They show what the stream gives on the event that carries a tool’s result (`tool_use_result`):
  - Edit and Write give the file’s contents before the change (`originalFile`, null for a file Write created), and git’s line counts.
  - Bash gives its `stdout`, `stderr` and `interrupted`, a `backgroundTaskId` for a background command, and `gitOperation` with `commit: { sha, branch }` and `push: { branch }`. A `vcs_state_changed` system event names the repository’s folder.
  - A failed command’s result starts “Exit code N”.
  - A background command ends with `task_notification` (its tool call’s id, a summary with its exit code, and its output file), and that can come after the turn’s first `result`.
  - `total_cost_usd` and `modelUsage` are running totals for the session, across `--resume`, not for the process: three resumed `claude -p` turns of one session (claude 2.1.310, Haiku) reported `total_cost_usd` 0.003123, 0.005951 and 0.008789, and `modelUsage` input tokens 2, 4 and 6, while each result’s own `usage` was that turn’s, 2 input tokens each ([#295](https://github.com/HJeon139/postbox/issues/295)). So a turn’s cost is its result’s total less the session’s total before the turn, and its tokens are its results’ own `usage` ([`server/adapters/claude-usage.mjs`](../../server/adapters/claude-usage.mjs)). The adapter saves the session’s totals as a turn ends (`ctx.state.spent`), so a turn replayed after a restart still subtracts the last. A fork’s total includes the session it forked: a `--fork-session` reported 0.011635 against its parent’s 0.008787. So a fork from the latest point of the session before subtracts that session’s total, any other fork’s cost is unknown rather than counted again, and a new session subtracts nothing.
  - A subagent’s results carry no `tool_use_result`.
- **The file before.** It’s read synchronously the moment the call’s whole input is known, which can lose the race with the tool. The tool’s own `originalFile` replaces that read whenever the result has one, so only a subagent’s edits rely on the race.
- **Counted from the diff.** Lines are counted with Myers’ algorithm the way `git diff --numstat` counts them: a missing final newline changes the last line. A file’s count is against the copy from before the agents’ first change in the conversation, so edits that are put back count as nothing. Each turn’s own change is kept too, so the lines written along the way show beside the lines kept. Kept lines count toward the agent that changed a file last, so the agents’ rows add up to the conversation’s.
- **Git is only read.** Where each file stands comes from `git status --porcelain`, `git log -1 -- <file>` and `git branch -r --contains`, run with an argument array and `GIT_OPTIONAL_LOCKS=0`, so an agent committing at the same moment never meets Postbox’s lock. A commit’s files and lines come from `git show --numstat`, so they match git.
- **Restore never overwrites newer work.** It writes the copy from before atomically beside the file, or removes a file an agent created, and only when the file on disk still matches the agents’ last change. The conversation gets a line in the person’s voice, which is how the agents learn of it.

**What a command committed.** In a git folder, the ledger reads HEAD and the branches, local and remote, as each command starts and again when it ends ([`server/ledger-commands.mjs`](../../server/ledger-commands.mjs)), read-only, without git’s optional locks. Reading them is quick, and a commit takes longer to make.
- **What's recorded:** a commit HEAD or a moved branch gained since the command’s own start, with a committer date from after it started, is recorded on the branch that gained it. That covers a commit inside `… && git commit -q` that the tool call didn’t report (#156).
- **What isn't:**
  - A commit the command’s start already had.
  - One a remote branch has, as after a pull or a rebase onto it, unless the command pushed.
- **Commits that left:** a commit HEAD no longer has, nor any branch (amended, reset or rebased away), is marked as left.
- **A new repository:** in a folder that became one during the command (`git init`), its commits are recorded.
- **Overlaps:** a commit made while commands overlapped in one repository is recorded under each of them, each in its own conversation, marked as overlapping.
- **Where it compares:** always in the repository the command’s start was read in. Claude Code’s own folder for git (`vcsCwd`) can be left over from an earlier command, so it doesn’t count here.
- **The room’s registry of worktrees and branches** ([#718](https://github.com/HJeon139/postbox/issues/718)) is read from the commit ledger. Work’s version-control list shows each commit’s agent, host, branch, worktree root when known, and push state. “Newest recorded” marks the latest recorded commit still on a branch for each agent and checkout. Git’s own head may be later. A commit Git finds unpushed and over a day old says “Not pushed, over a day old”. Agents call `read_worktrees` to read the same records grouped by agent, host, checkout and branch, including the count of old local-only commits. A commit that can’t be verified has unknown push state. An older entry may have only its command folder. See `shared/work-local-only.mjs`, `server/work-detail.mjs` and `server/work-registry.mjs`.
- **Tests:** `tests/work-git.test.mjs` uses a repository in memory, and `tests/process/ledger-git.test.mjs` runs the same cases against real git in temp folders.

**What it doesn’t see yet.** A file a command changes (a formatter, a script, `sed -i`) isn’t listed: only the file tools name files. Comparing `git status` and `git diff --numstat` as a command starts and ends was tried in #226 and set aside. Git answers for the start about 10–30 ms after Postbox hears of the command, and a quick `sed` can finish sooner. #240 takes the snapshot before the command runs, through Claude Code’s PreToolUse hook. A background command still running when its process ends is shown as having said nothing about how it ended (#129). Artifacts (recordings, reports, screenshots) and servers or ports a command started aren’t picked out yet.

**A turn on a remote host** ([#120](https://github.com/HJeon139/postbox/issues/120); [remote-hosts.md](remote-hosts.md)) is recorded from its stream only (`server/ledger-remote.mjs`). Its files are on the host, and a path there may name a different file here, or one of the person’s own, so the ledger never reads, diffs or restores a file for it, and never runs git or reads a command’s output file for it. An edit is kept as a step (kind `edit`: the file, the host, how many edits) with no copy and no lines. Commands, branches, commits and pushes are kept as the stream reports them, with their host, and effort as for any turn.

## Where it shows

Work is one of the conversation’s side views in the right pane ([front-end.md](front-end.md), “The right pane”): a compact form beside the conversation (`mountWorkPane`) and a full form over the window (`mountWork`). Both forms summarize the same public ledger. The compact form reads one overview of the current totals, a few files and commands, and the newest eight turns. It asks for a turn’s entries when you open the turn and for eight more lines when you ask for earlier turns. The pane applies live commands, file changes, publishes and turn updates to that overview. Live stream frames for work patches carry the small set of previous public fields needed to apply file, command and turn changes that the pane hasn’t loaded; the stored event log carries only the patch itself. When a page reconnects and a replayed patch from the backlog names an entry the pane doesn’t hold, the overview marks itself stale and re-reads from the server. It re-reads the totals and git state at the same boundaries as the full view: a turn’s end, commit, push or restore. A resync or archive also replaces the baseline. Full-screen Work reads exact totals and up to 50 rows per list in one answer (#2152). Files start at the newest changes, with changes that need review first. The other lists start at the newest entries. A direct link draws the window around its entry. Scrolling to a list’s edge control or pressing it reads the next 50 for that list only. A live change re-reads each list the person scrolled through by the span already drawn, from its first row to its last, with up to 50 rows that arrived where it meets the end new rows join, so every drawn row shows what changed, Git’s answer included; a drawn row that’s gone reopens the lists at their default pages. Opening a file reads its own change history and diff. On a missed read, Postbox retries with a short, increasing delay and leaves a Retry button if the check still fails. The compact form adds nothing to the store.

**Revisit when** the CLI reports files a command changed (then use that, in place of #240’s snapshot), or when Claude Code’s results stop carrying `tool_use_result`.

## Lookups in a work list

The server finds an entry in a conversation’s work list by position indexes ([#2117](https://github.com/HJeon139/postbox/issues/2117), `server/work-query.mjs`): a file by its path, a command by its `toolUseId`, a branch by its name, and a commit by the first 7 characters of its sha.

- **Kept per list in a `WeakMap`, by positions, not object references,** so a held view’s `structuredClone` of a patched entry (`server/store-held.mjs`) stays found.
- **Each kind’s map is built on its first query,** so a turn that only touches files after a load or a `turn.archive` never pays to index commands, branches or commits.
- **Only the reducer appends to a list,** as in `shared/item-index.mjs`. A hit is checked against the entry at its position when it’s read, and a mismatch rebuilds that kind’s map; a miss is trusted.
