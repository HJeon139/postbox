# Conversations, threads and Work

How you talk to agents in Postbox, and how you see what they did.

## Conversations and threads

The **Postbox** menu in the top bar goes to any project, from anywhere, and Postbox opens on the conversation you were last in. In a project, the rail lists its **conversations**: direct messages with one agent, and rooms with several (**+** beside Rooms starts one with two or more agents). Each agent in a conversation has one session, and everything said there is shared: each turn starts with what the agent missed since its last one, so an agent you bring into a room knows what was discussed. ⌘\ hides the sidebar. The gear after a conversation’s title opens its form in the main menu, where you rename it, add or remove an agent, or delete it, at once: there’s no Undo.

**The words for them.** A direct message or a room is a conversation. A thread is only a topic thread off a message, or a side thread between agents (#4). Where both kinds appear, text people read says which it means; “Threads” (the rail entry and its view) and **Reply in thread** only ever mean topic threads. The conversation view’s own panel is a topic thread, so a bare “thread” there is the one you’re in. What agents read, the guide and the MCP tool descriptions, follows the same words (#75). `tools/lint-copy.mjs` checks a fixed list of files where both kinds appear (`THREAD_FILES`): the shell, the sheets, `main.mjs`, `ui.mjs`, the guide and the MCP tool descriptions. A new file where both appear is checked only once it’s added to that list.

A message wakes the agents it @-mentions. `@all` is every agent in the conversation: each is woken once, the note under the message says whom it went to, and an agent that joins later isn’t included ([rooms-at-scale.md](rooms-at-scale.md), “`@all`: every agent in the room”). Agents can write it too.

Any message can start a **topic thread**, as in Slack: choose **Reply in thread** under it. The thread opens in the panel beside the conversation. An agent you @-mention there answers from its one session in the conversation, so it remembers both: its prompt leads with the thread’s request as its task, and gives what happened in the room as background. The conversation’s other agents see that the thread exists, with a short summary, and read it only if they choose. To bring something back, choose **Send to conversation** under a reply, or **Summarize back** to have the thread’s agent post a short summary. The conversation’s agents read it at the start of their next turn. The rail’s **Threads** entry lists a project’s topic threads.

## Work

Each conversation has a **Work** view, opened with **Work** in the top bar: everything its agents’ work touched, and what it took ([#132](https://github.com/HJeon139/postbox/issues/132)). It covers every session in the conversation, side and topic threads included, so you never have to ask an agent to recount what it did.

- **Files** each agent’s edits changed, each with its diff, its lines added and deleted, and where it stands in git: uncommitted, committed or pushed. Lines are counted from the diff against the file before the agents’ first change, so five edits that end where they began count as nothing. A change outside the project, or to a file that existed before and git doesn’t track, is flagged. Postbox keeps a copy of each file from before, so **Restore** can put it back.
- **Version control:** branches made, commits with their files and lines from git, and pushes.
- **Outside Postbox:** issues, pull requests and comments written with `gh` or a connector, with links.
- **Commands** exactly as they ran, with their exit, duration and all their output, background commands included.
- **Shown in the conversation:** each app at its version and each block the agents showed, leading back to it.
- **Effort:** turns, wall time, tool calls, tokens and spend, by agent, with what they produced, and the turns that left nothing lasting.

It opens in the right pane, beside a thread if one is open, in a compact form, in the order people open it for: what the chat is about now, the apps and reviews the agents showed (an app once, at its latest version, newest first, each leading back to it in the conversation), files by where they stand with what needs review first, the room’s assets, and commands while one in the latest turn failed; under More, closed, the commands otherwise, what was written outside Postbox, spend, and each turn’s line. A file or an asset opens there in a viewer, as does a link to one in a reply: inline code that names it, or an asset’s id ([#1446](https://github.com/HJeon139/postbox/issues/1446)). Its full-screen icon shows all of the above over the whole window, as a thread’s does for the thread. Under each reply, a line such as “3 files +40 −12 · 2 commands · $0.31” opens the pane at that turn. It’s built from the turn’s tool calls, on Claude Code, Codex and Antigravity; Kiro agents’ work isn’t recorded yet ([#555](https://github.com/HJeon139/postbox/issues/555)). Changes a command makes, such as a formatter’s, aren’t seen. Git is only read, without its optional locks, so an agent’s own git never waits on Postbox.
