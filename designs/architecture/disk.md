# Disk: what Postbox clears from the data folder

Part of [the architecture](../architecture.md). Agents’ worktrees and the files in `blobs/` used to stay for ever, whatever was deleted. The owner, 11 December 2026: “a full disk is a much bigger concern” ([#2230](https://github.com/HJeon139/postbox/issues/2230)). Deleting the wrong file can’t be undone, and keeping one costs only space, so **when Postbox can’t tell, it keeps the file.**

| What | Goes when | Where |
|---|---|---|
| An agent’s worktree | Its agent or project was deleted, and nothing in it would be lost | `server/adapters/worktree-sweep.mjs` |
| A file in `blobs/` | A conversation that named it was deleted, and nothing else names it | `server/file-orphans.mjs` |
| A room’s assets | [assets.md](assets.md), “Assets” | `server/asset-orphans.mjs` |
| What a harness keeps of a temporary agent’s session | That agent left its room | `server/child-record.mjs` |
| A temporary agent’s cache, for a child on another computer | Never whole; snapshots no running child or transfer uses go past the newest 20 | “A temporary agent’s cache”, below (planned, [#2592](https://github.com/HJeon139/postbox/issues/2592)) |
| A snapshot’s ref in a parent’s repository (`refs/postbox/snapshots/<commit>`) | No child of that snapshot is left | `server/child-move.mjs` (planned, [#2592](https://github.com/HJeon139/postbox/issues/2592)) |
| A bundle on its way, here or on a host | It landed, or failed; on a host, also when it has been still for `logRetention` | `server/remote/host/daemon-transfer.mjs`, `server/child-move.mjs` (planned, [#2592](https://github.com/HJeon139/postbox/issues/2592)) |
| What a child left that git ignores, in `children/kept/<name>`, on the computer it worked on | [#2594](https://github.com/HJeon139/postbox/issues/2594) decides | [#2594](https://github.com/HJeon139/postbox/issues/2594) |
| A review’s files | [review-media.md](review-media.md), “Where files live” | `server/review-folders.mjs` |

No warning as the disk fills: the owner decided on a line in Settings instead (“How much Postbox uses”, below).

## How much Postbox uses

The owner chose this on 1 January 2027, over a notice when the disk is nearly full ([#2230](https://github.com/HJeon139/postbox/issues/2230)). Settings › Backends says it among what this computer has, as “Disk: Postbox uses 1.2 GB · 48.0 GB free” (`app/js/disk-line.mjs`).

- **What it counts:** the data folder, everything in it: the event log and snapshots, `blobs/`, reviews, assets, agents’ own folders (`workspaces/`), agents’ and temporary agents’ worktrees and what they kept (`worktrees/`), and models. Each file at what it takes on the disk, its blocks, as `du -x` counts: a file with two names once, a link inside as itself, never followed, and nothing on another disk mounted inside. The data folder itself is followed if it’s a link, as `du -H` does (`~/.postbox` leading to an external disk counts what’s there, the disk whose free space the line shows); nothing inside it is. What a harness keeps in its own folder (`~/.claude`, `~/.codex`) and a host’s `~/postbox-work` aren’t Postbox’s folder, so they aren’t counted. **Free** is what the disk holding the data folder has free for Postbox’s user (`statfs`).
- **When, and at what cost:** only when the tab opens (`GET /api/settings/disk`), never on a page load. The walk runs in a worker (`server/folder-size.mjs`), so the server answers everyone meanwhile. It stops at 10 seconds, and the line then says “over” what it counted. The worker is stopped 5 seconds after that, as when a disk hangs, and at once as Postbox starts to close: that ask is answered 503, as for what Postbox can’t do now but can later, and isn’t logged as a failure, since Postbox stopped it on purpose. A worker that ends by itself while Postbox runs is still a failure the log shows. A walk asked for after that, while the server still answers, can hold the close until its own limit. One count answers for a minute, and two asks at once share it (`server/disk-use.mjs`). What it can’t read is skipped.
- **What reaches the page:** two numbers, and whether the count stopped short. No path or state.

## Agents’ worktrees

An Antigravity agent’s worktree is `<data>/worktrees/<project id>/<persona id>-<repo>/`, on a branch of its own in your repository ([backends.md](../backends.md), “The Antigravity CLI”). While its agent and its project both exist, Postbox never opens it here, however merged its branch is. Nor while a project, an agent or a conversation that exists has its folder in it, as when its work is gone on with there.

```mermaid
flowchart TD
    A[A worktree] --> B{Do its agent and its project both exist, or does anyone else use the folder?}
    B -->|yes| K[Never opened]
    B -->|no| C{On the branch Postbox made, unlocked, nothing half done?}
    C -->|no| L[Kept, and the log says why]
    C -->|yes| D{Anything only the folder or its record holds?}
    D -->|yes| L
    D -->|no, or only installed packages, command output or Postbox’s plugin| F{Agent and project still gone?}
    F -->|no| K
    F -->|yes| G[git worktree remove, never forced]
    G -->|refused| L
    G -->|done| H[The branch stays]
```

- **Commits aren’t lost with the folder,** since every branch stays in your repository, merged or not. A branch is a few bytes, and git’s own test before it deletes one compares it with where it was pushed, not with your work. So only a worktree on the branch Postbox made for that agent goes, and not one whose own log names a commit no branch, tag or branch’s log has, or that has refs of its own (`refs/worktree`, `refs/bisect`, `refs/rewritten`).
- **Half-done work keeps it:** a merge, rebase, `git am`, cherry-pick, revert or bisect can hold changes that are only in git’s record of the worktree, which goes with it. So can an autostash, the rest of a range of picks and a `git notes merge`. Where the repository keeps its refs in a reftable, Postbox can’t tell, so the worktree stays.
- **A file git ignores keeps it,** such as a `.env` or a local database: git would delete it without a word. Three kinds don’t. One is what an agent’s long command wrote in `.postbox-output/`, where its guide sends it. Another is a `node_modules` folder, or a link of that name, at any depth. The last is the plugin Postbox writes for a turn, while it’s the one Postbox noted and nothing else is beside it.
- **A repository inside it keeps it,** at any depth, installed packages included, and so do submodules. Git says nothing of one in a folder it tracks or ignores.
- **What git can’t answer keeps it:** a repository that moved, a file git was told not to look at (`--skip-worktree`), files a filter such as Git LFS changes as they’re committed, a command that fails.
- **No link is followed** to a project’s folder or a worktree.
- **The store is asked last.** Each git command in a pass asks first whether the agent and the project exist, the removal included, so an agent made while a pass runs keeps its worktree. A delete is on disk before anything goes by it.
- **When:** as Postbox starts, and after an agent or a project is deleted, once 15 seconds have passed since the last delete and its turns and live processes have exited. One deleted while a pass runs waits for the next pass. In the background, one pass at a time (`server/worktree-cleanup.mjs`).
- **A removal cut off partway is finished later.** Git gets 5 minutes, then it’s stopped, as it is when Postbox closes. A half-deleted folder would read as changes nobody committed, for good. So before git starts, Postbox writes where the repository keeps its record of the worktree to `<worktree>.removing`. The next start that finds that file makes every check again, where a missing file is no change, and deletes the rest. What git can’t delete, such as a folder it may not write, stays, and the log says what’s in the way.

**What can still be lost:** hand edits among installed packages, and an ignored file that a process the agent started, and left running, writes between the last check and git’s removal.

## A temporary agent’s cache

A child on another computer than its parent’s gets its parent’s folder as a git bundle, fetched into a bare repository per project on the computer it runs on: `~/postbox-work/children/.cache/<first commit>.git` on a host, and the same under the children’s worktrees here. `<first commit>` is the project’s first commit, the lowest id where it has several, so every computer names it alike ([child-sessions.md](child-sessions.md), “On another computer”). It’s what lets a later child send only what’s new, so it isn’t removed whole.

- **A snapshot goes** once no running child and no transfer uses it, and the cache holds more than 20.
- **Git’s own clean-up** (`git gc --auto`) runs on one cache at a time, after a snapshot goes, and never while a bundle is fetched into that cache.
- **A bundle on its way** is deleted once it has landed or failed. On a host one that’s been still for `logRetention`, a host setting that defaults to 7 days, goes with the daemon’s regular sweep, as do its half-written files.

## What a temporary agent leaves

As a temporary agent closes, what it left that git ignores, and its starter’s folder doesn’t have the same of, moves out of its worktree before the worktree goes (#2594; child-sessions.md, “Keeping what git ignores”).

| What | Where | Until |
|---|---|---|
| The files git ignores that it left, but `node_modules` at any depth | `worktrees/children/kept/<conversation>-<name>` on this computer, or `~/postbox-work/children/kept/<conversation>-<name>` on a host | Its conversation is deleted, or, on this computer, the next start finds its conversation gone (`server/child-kept.mjs`) |

- **On a host, the conversation’s delete asks its daemon** to remove them (`place`, `do: 'forget-kept'`), on each host its record says one of its temporary agents kept files on (`keptOn`). The daemon removes only folders named for that conversation, under its own `children/kept`, as it removes a conversation’s other folders there. A host out of reach then keeps them, and no start asks again: Postbox has no record of a deleted conversation to ask with.
- **No link is followed,** in the worktree or the kept folder, and a kept folder that’s there already, or under a link, is refused: the worktree stays whole then, and the result says why.

## A temporary agent’s transcript

Each harness keeps its own record of every session, in its own folder. A temporary agent has one task and doesn’t come back, so nothing opens its record again. It goes as the agent leaves (the owner, 17 December 2026, knowing that it can’t be undone: [#2426](https://github.com/HJeon139/postbox/issues/2426)). Postbox keeps its own record, the thread the work was in.

| Harness | What goes |
|---|---|
| Claude Code | Under `~/.claude`, or `CLAUDE_CONFIG_DIR`: the session’s transcript and the folder beside it, in whichever project has them, and its folders in `session-env` and `file-history` |
| Codex | What `codex delete` deletes |
| Antigravity | Under `~/.gemini/antigravity-cli`: the session’s files in `conversations` and `presence`, and the two folders it keeps for itself, `.system_generated` and `.user_uploaded`, in the session’s folder in `brain` |
| Kiro | Nothing yet. What it keeps of one session hasn’t been worked out |

- **Only by the session’s own id,** which Postbox saved as the harness gave it. Anything that isn’t shaped like one deletes nothing, and neither does one another agent has too. No link is followed.
- **Never for an agent you keep,** also when you delete it: that history is yours.
- **Where the agent ran:** a host’s daemon does it there (`place`, `do: 'forget'`). One that doesn’t answer keeps it, and so does one with an older Postbox.
- **What the agent wrote itself stays.** Antigravity lets an agent write documents and scratch files in its session’s folder without asking. If there are any, they stay, and its parent’s result says where. So this comes before the result is sent.
- **It keeps no one in the room.** What can’t be deleted stays, with a line in the log, and a host gets 15 seconds. The record of an agent whose session started over stays, from before it did, and so does one left as Postbox stopped.

## Files in blobs/

`blobs/` holds each file once, by the hash of its bytes: attachments, the copies and outputs the work ledger keeps, archived turns, apps’ data files, long requests kept for host turns, and review images from before #2219. Two records can name one file without knowing of each other.

```mermaid
sequenceDiagram
    participant P as You
    participant S as Postbox
    participant L as The event log
    participant B as blobs/
    P->>S: Delete a conversation
    S->>L: file.erase, then the removals
    S-->>P: Deleted
    S->>L: file.release: each file it named, read in the background
    Note over S,B: The next start, before anyone can use Postbox
    S->>S: Recount what still names each
    S->>L: Sync it, so the erase is on disk
    S->>B: Delete the rest, with their links in typed/
    S->>L: file.released: what’s deleted, or still named
```

- **A delete costs the same however long the conversation is.** `file.erase` moves its lists aside in the state as they are, and the server then reads them in parts (`server/erased-files.mjs`), and drops them. What a Postbox that stops first didn’t read, its next start does. No page gets either state key.
- **Only a start deletes,** since a delete while Postbox runs could race a write of the same bytes. A start with nothing released reads nothing extra.
- **The recount** (`server/file-recount.mjs`) reads the whole state as text, so a hash, a blob’s path or an upload’s id counts wherever it is: a message in another conversation, a queue, a wake, an app’s code. It also reads the files Postbox keeps whose text can name one: archived turns, requests kept for host turns, live apps’ data files, rooms’ assets, reviews’ older texts, files and comments, and agents’ memory on this computer. If one is damaged or can’t be read, nothing is deleted at that start: a review’s comments count as damaged when its journal lacks a line its item counts, and its older texts and copies when they don’t match their hash (`server/review-on-disk.mjs`). A link counts as one that can’t be read: Postbox doesn’t follow it. A review’s copy or an app’s data file that’s already gone names nothing. Nor does an app’s data file or an asset that isn’t text at its start, such as an image, or any text in UTF-16.
- **An archived turn goes after the copies it names,** and only once they’re settled, since nothing else says which they were.
- **An upload never sent keeps its file,** however old, though a deleted conversation had the same bytes. One the conversation did send stays until it’s 7 days old, since its message may be back in a draft, which only the browser knows of.
- **A full disk doesn’t stop it.** Nothing has to be written before the files go. The log is only synced, so a power cut can’t bring back a conversation whose files are gone. If what was deleted can’t be recorded, the next start does that, and Postbox opens its log for writing again.
- **It can’t keep Postbox from opening for good.** A failure is said, and Postbox opens. It keeps only the names it looks for, reads files a piece at a time, and takes about 100,000 files a start. Long runs of hex are its slowest reading, about a tenth of a second a megabyte. If the process still ends partway, the mark it left, `clearing-files`, counts it. After three, each start leaves this alone until you delete the mark or a new version runs. Stopping Postbox, or closing its terminal, doesn’t count. Only a disk too full for that mark goes without it.
- **`DATA_FORMAT` is 5:** an older Postbox can’t replay these events, so it refuses the folder.

**Left alone:**

- What conversations deleted before this version left, and uploads never sent. Nothing recorded says they’re unneeded, and absence isn’t evidence, as for assets.
- What an app deleted on its own, a finished host turn and narration stored.
- The same bytes uploaded again after they were deleted once, when a page still names the first upload: they stay, which costs space alone.
- Agents’ own folders, a host’s memory folders and the CLIs’ own history aren’t read, but for a temporary agent’s session as it leaves (above). A path to an attachment they kept stops working once its conversation is deleted.

**A backup** needs the event log and `blobs/` from the same moment. An older log put back beside a newer `blobs/` can name files deleted since. So can a log with a segment moved aside, as Postbox advises for one it can’t read: what only that segment named is no longer counted.

## A log that lost a record

A worktree goes because the store no longer has its agent, and a file because nothing in the store names it. A store whose log lost a line, or holds an event it couldn’t apply, can’t say either. So the first time Postbox finds one, it sets `incomplete` in the state, which every snapshot keeps. From then on that data folder clears no worktrees and no files in `blobs/`, and each start says so in one line. A loss a snapshot had already covered before this version can’t be told.

## Alternatives

- **Force git, or remove a worktree whose work is merged elsewhere though it’s dirty.** Its files may be the only copy.
- **Remove a live agent’s merged worktree.** Its next turn works there.
- **Count references as files are written.** Every writer would have to count, and one wrong count loses a file. A recount can only keep too much.
- **Delete every file nothing names.** A record the state lost would then lose its bytes too.

## Revisit when

- Worktrees that stay are common, for one reason the log names. Git LFS keeps every one in a repository that uses it.
- A start after a delete is slow: the recount reads every record, archived turn, asset and review once.
