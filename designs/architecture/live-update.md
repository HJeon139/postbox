# A running room moves to a new build

Part of [the architecture](../architecture.md).

**Status:** experimental, 31 December 2026 ([#2898](https://github.com/HJeon139/postbox/issues/2898)). `postbox --finish` and the two wakes below are built. Two rooms of real Claude Code agents, with an agent on a host among them, were updated with an earlier version of it on 1 January 2027 and lost nothing. In a [later live check that day](https://github.com/HJeon139/postbox/pull/2902), a Codex background job was under way during the update. Each affected agent was told once per restart that its command had stopped. Nothing was lost.

## Why

Each merge to `main` is a release, and a room at work can’t take one without cutting its agents off. The person, or the agent that runs the room for them, had to wait until everyone was idle, which a busy room may not be for hours. Until then a fix that has merged doesn’t reach it.

## Decision

**Postbox finishes before it stops.** `postbox --finish` asks the Postbox running on a data folder to let the turns under way end and to start no others. It then closes as Ctrl-C closes it. What comes meanwhile waits in each agent’s inbox, which every start already drains, so the new build needs to know nothing of it.

```mermaid
sequenceDiagram
  participant U as postbox --finish
  participant O as The old build
  participant A as Agents
  participant N as The new build
  U->>O: SIGUSR2
  O->>O: No agent starts a turn from its inbox
  Note over A: Turns under way end by themselves
  A-->>O: Their replies, and messages to each other, which wait
  alt They end within the limit
    O->>O: Closes
  else 30 minutes pass
    U->>O: SIGTERM: turns are cut, and given again
  end
  U-->>N: The command exits, and the new build is started
  N->>A: The inboxes drain
```

- **What it waits for** (`underWay`, `server/finish-turns.mjs`): a turn on this computer, a subagent that works on in the background, and a report a live Claude Code process still owes of work that ended. A message that comes meanwhile doesn’t move a subagent to the background to free its agent, since it waits for the next start anyway.
- **What it doesn’t wait for:**
  - A turn on a host. It runs on there, and is attached again ([remote-hosts.md](remote-hosts.md)).
  - A turn that waits only on the person’s card, which could be for hours. Its request expires, and its agent is told to ask again.
  - A background job. A development server never ends, so it would hold every update to the limit. It’s stopped, and its agent is woken after the start to start it again ([background-processes.md](background-processes.md), “Shutdown and restart”).
- **Send now and Retry.** Send now on a message that waits for an idle agent starts its turn at once, and the finish waits for it. With a turn under way, Send now stops that turn, and its message may wait for the next start. A Retry of a turn that a message started waits for the next start, and one with no message in the inbox starts at once and is waited for. Nothing is lost either way.
- **The limit is the command’s** (`--within`, 30 minutes), so it needs no setting. Ctrl-C and SIGTERM stop Postbox at once, as before, and cut a finish short. Ctrl-C on the command ends only the command: Postbox still finishes and stops, and the command says so, and that `--within 0` stops it now.
- **A signal, not a route.** Only the account Postbox runs as can send one, so it adds nothing to what a page or another person can ask. SIGUSR2 ends a process that doesn’t listen for it, so a Postbox that does writes `postbox.finish` in its data folder, with its process ID and when that process started. The command signals only the process that file and `postbox.lock` both name. It leaves an older build, or another program that has the process ID now, alone.
- **Who else might send SIGUSR2.** None of Postbox’s own code does, and its server runs under plain `node`, with no process manager. [nodemon](https://github.com/remy/nodemon#controlling-shutdown-of-your-script) sends it by default to mean “restart”. Someone who runs Postbox under it gets a gentler stop than before: the turns under way end first, where SIGUSR2 used to kill the process at once and leave its agents’ processes behind. A tool that gives up waiting and kills Postbox does what it did before. Node keeps SIGUSR1 for its debugger, and SIGHUP means a closed terminal, which must not hold Postbox open.

## What a stop does to work under way

| Work | Ctrl-C | `postbox --finish` |
|---|---|---|
| A turn on this computer | Cut, and its message given again: the agent finds out how far it got | Ends by itself |
| A queued message | Kept | Kept |
| A background subagent | Stopped. Its agent is woken once, and told | Ends by itself, and reports |
| A background job | Stopped. Its agent is woken once, and told | The same |
| A turn Claude Code opened to report ended work | Cut. Its agent is woken once, and told (lost before #2898) | Ends by itself |
| A job an earlier turn started, in a later turn | Stopped. Its agent is woken once, and told (on Codex, without a word before #2898) | The same |
| A temporary agent | Its turn is cut, and its task given again | Its turn ends by itself, and its result waits for its parent |
| A scheduled wake | Kept. One under way runs again, with a note | Kept |
| A permission card | Expires, and its agent is told to ask again | The same |
| A turn on a host | Runs on, and is attached again | The same |
| An open page | Connects again, and loads itself for the new build ([page-version.md](page-version.md)) | The same |

## What the person sees while it finishes

A message sent then shows in the room at once, and its agent’s queue button counts it. For an agent with no turn under way (idle, waiting on a job, or failed) that has a message waiting, the row explains that Postbox is updating and messages arrive after it restarts. Screen readers announce the same reason when Postbox queues the message ([#2917](https://github.com/HJeon139/postbox/issues/2917)). The terminal names the agents still at work. The page then connects to the new build, loads itself once the person is still, and brings back the words they hadn’t sent (`tests/browser/finish-update.spec.mjs`).

## Going back

If the new build doesn’t start, start the old one on the same folder. That works as long as the new build hasn’t raised `DATA_FORMAT` (`server/store-format.mjs`). Once it has opened the folder, an older build refuses it, and leaves it as it was. So before an update that raises the format, copy the data folder after `postbox --finish` and before the new start.

## What was turned down

- **A process above Postbox that swaps builds,** and brings the old one back by itself. It has to check the new build on a copy of the log, copy the log before a format change, and hold the port. It would be a second long-lived program, for a step that someone at a terminal does with two commands. It’s worth it once updates run with nobody there.
- **Agents that outlive the server,** under a process of their own as on a host. Nothing would be cut and no job stopped. But each backend’s pipes, permission answers and jobs would need a protocol that holds between builds, which hosts needed a daemon and its version handling for.

## When to revisit

- A real room’s turns often run past 30 minutes, so the finish mostly ends in a cut.
- Agents lose real work to stopped background jobs: [#1614](https://github.com/HJeon139/postbox/issues/1614) plans jobs that survive a restart.
- Updates are to run with nobody at a terminal.
