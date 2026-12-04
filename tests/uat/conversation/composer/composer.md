# Composer

![Composer](../../screenshots/composer.png)

**Where:** Bottom of a conversation.

## Why it exists

Where you write to agents; it must say who will answer.

## Expected functionality

- Enter sends, Shift+Enter adds a line; drafts are kept per conversation.
- A message leaves the composer the moment you press Enter, and shows as a “Sending” row above the input until it’s in the conversation, however slow the server is. Pressing Enter again sends nothing more, and you can type and send another message at once. A message the server refuses comes back to the composer, ahead of anything you typed since, and a notice says why. A `/` or `!` line that goes to the server does the same (#2102).
- Stop, and every other button that writes to the server, dims from the press until its answer, and takes no second press meanwhile (#2102). Send itself doesn’t dim: a second message goes by the button while the first is unanswered, and they post in the order you sent them.
- A second press at the same point does nothing when the button under the pointer changed since the first: pressing Send twice doesn’t stop the reply it started, pressing Stop twice doesn’t stop the next agent, and pressing a queued message’s Send now twice doesn’t send the next one ahead (#2102). The press after that works, as does any press once you move the pointer.
- The placeholder says who replies and holds the help that doesn’t change (“Reply to indexer · @ to wake an agent, / for commands, ! to run”; only “Reply to indexer” where the box is too narrow for the rest, as on a phone). The composer is its input row, a card that floats over the end of the conversation with no band across the window, and one fixed line under it (#1463), which is empty until something applies and never moves the box; a longer hint ends in “…”, and its whole text is in the line’s tooltip. A topic thread’s line keeps its note (“Replies stay here · @ brings in another agent”) while there’s no draft. A `!` hint’s long folder is cut in the middle, so its last part stays on screen (#1437). Once you type, that line says who replies (the last speaker in a room, and in a topic or side thread the agent that spoke there last, else the one it started with: “Replying to x”); Stop replaces Send while an agent works.
- A draft that @-mentions agents wakes those, and only those: the hint says “Wakes critic, not researcher (last speaker)” in place of “Replying to”, since the agent it would otherwise go to isn’t woken. It reads the message at its next turn, as every agent in the conversation does; @-mention it too to wake it (#107).
- A draft that opens with an agent’s name and “:” or “,” (“critic: …”, “Researcher, …”) mentions no one, so it would go to the agent that replies, not the one it names: the hint asks “Did you mean @critic?”, and its click adds the @. Nothing shows for a name later in the draft (“What did the researcher find?”), or for the agent that replies anyway. The end-to-end tester reads a message by the same rule (#134).
- Scrolled a little above the end, Tab through the last replies: each button, option and link you reach shows above the composer, with its focus ring, never under it or under the Jump to latest pill. A click on a message there doesn’t move the view (#232).
- A topic or side thread’s composer is as tall as the conversation’s, and with a thread panel open the two boxes sit at the same height, side by side. The line under each is one fixed row, so a shorter hint doesn’t lower its box (#116). The thread panel’s composer floats over the panel’s thread as the conversation’s does: a card with no border across the panel, the thread showing beside and below it, its last message scrolling clear above it, and a control you Tab to there kept in view above it (#1500).
- / opens the [command menu](command-menu.md), as does Commands and skills in the composer’s one menu button (+), with adding a file or an agent (#1437); a line that starts with ! runs a [command](../transcript/command-item.md) in the conversation’s folder. The hint line says what Enter will do with either. In a topic or side thread’s composer, / and ! don’t run anything: a line that starts with ! says so in the hint before you send it, and goes to the agent as a message ([#104](https://github.com/HJeon139/postbox/issues/104)).
- With no hint to show, a conversation’s line holds one bar per backend its agents run on that reports a quota (Claude Code, Codex, Antigravity): “Claude Code 42% of 5 h”. A click on a bar, or the chevron at the line’s end, opens Settings › Backends, with each window’s figure, reset and when it was updated, kept current while it’s open (#1496). A bar is labeled with its backend, never an agent, and isn’t colored as an alarm. A figure older than an hour is marked “~42%”, its age in Settings › Backends, and a window past its reset shows no number. The line is as wide as the input card, split evenly, one part per backend; each bar’s track fills its part, with its words below it. On a narrow screen the bars shorten their names, then show only their percent, which is never cut (#1463). Running out shows in the agent’s row, not here (#442).
- Messages sent while an agent is busy move to that agent’s counted mail button in the Agents section (#427). Its dialog keeps Send now, multiline Edit and Remove for each message in a bounded list; an agent-to-agent wake has no Edit. Each row says what waits, in your words: your message’s words, even from a thread or a part of the conversation the page hasn’t loaded; your answer to a card, by the card’s title; what you allowed or chose on a permission, tool, browser or wake card (“You allowed @builder once to run npm test”); the slash command you ran; the line an app posted in your voice (#1456). Each row’s text is two lines tall, so words that arrive after the dialog opens move no button; when it’s cut, the text is a button that opens the whole of it, by click, Enter or Space. A long queue fetches only the rows in view. When the agent finishes, compatible messages for it in this conversation are delivered as one turn, with each sender and time (#374). Nothing above the composer repeats the mail buttons (#1437); where the Agents section is hidden, as on a phone, the room’s form, from the gear after the title, opens each agent’s queue: pick the agent in Members. The composer stays within a quarter of the window in the conversation and the thread panel. Messages waiting only for the browser to reconnect stay in the composer as at most two rows and a count of the rest, and never duplicate across repaints. A later post from a waker replaces the older queued request’s context and still reaches its target once, even without a new mention. Removing one item leaves the others; Send now delivers only the selected item first.
- Messages typed offline are sent when the connection returns.
- Files attach from + (Upload from computer), by pasting, or by dropping them, whatever their size, as long as the disk keeps 1 GB free; a file that would leave less is refused with that reason. An upload takes as long as it needs while it keeps moving; one that stalls is stopped, and its chip says the connection dropped or stalled (#2022). While a file uploads, its chip says how much has gone (“uploading… 42%”), then its size once it’s attached (#870). A file dropped anywhere in the conversation attaches to its composer; a file dropped on an open topic or side thread panel attaches to the panel’s composer, and only there.
- A sent image the server shows inline (PNG, JPEG, GIF or WebP) appears as a thumbnail with its name and size ([screenshot](../../screenshots/image-attachment.png)). The thumbnail is a link: click it, or Tab to it and press Enter, and the full image opens in a new tab. Every other file, an SVG included, is a file chip that downloads.
- A file’s chip, in the composer and once sent, shows the name the upload kept: a control, invisible or bidi character in it is “_”, so “report” + U+202E + “fdp.exe” never reads as reportexe.pdf (#991).

## Steps to reproduce

1. Run the demo (`node tools/demo.mjs --port 4180`) and open <http://127.0.0.1:4180/> while it plays; keep the tab open.
2. In “Index planning”, send several messages while @indexer works. Open its mail button in the Agents section, edit one message, remove another, and use Send now.

**Pass if:** The composer stays its normal height, with no waiting line above it; the mail count follows the queue; the bounded dialog edits and acts on one message at a time; no row reads “A message from @you.”; and queued messages are delivered when @indexer finishes or at once with Send now.
3. In “Asset explorer”, drag a PNG screenshot and an SVG from your desktop onto the transcript, and send. Then send a file whose name you gave a right-to-left override (U+202E) before its extension.

**Pass if:** Both attach to the composer before you send. The PNG shows as a thumbnail with its name and size, and the image doesn’t jump while it loads; Tab to it and press Enter, and the full image opens in a new tab. The SVG shows as a file chip. The renamed file’s chip, in the composer and in the sent message, has “_” where the override was.
4. Choose Reply in thread under a message, so the topic thread panel opens. Drag a file onto the panel’s replies, then another onto the conversation beside it. Open the panel’s + menu.

**Pass if:** The first file attaches only to the panel’s composer, and the second only to the conversation’s. The panel’s + menu says “Or drop files on this thread”.
5. In the panel’s composer, type `!gh --help`.

**Pass if:** Before you send, the hint says “! runs commands only in the conversation’s own composer. Here, this goes to the agent as a message.”
6. In a room where @researcher spoke last, type `critic: what’s your biggest concern?`, then `@critic what do you think?`, then open a topic thread and a side thread.

**Pass if:** The hint asks “Did you mean @critic?”, and its click makes the draft “@critic: what’s your biggest concern?”. With the @, it says “Wakes critic, not researcher (last speaker)”. Each thread’s composer says “Replying to x”.

`npx playwright test send-at-once press-once press-place` covers a slow or refusing server and the double presses, which the demo doesn’t stage: the “Sending” row in the frame of the press, one request for two presses, and the draft coming back. `npx playwright test attachments` covers steps 3 and 4 with a drawn PNG and SVG, and an SVG named with the override, attaches and sends a 30 MB recording (`attachments-large`), and shows an upload’s progress and a stale page token (`attachments-progress`), `npx playwright test commands` covers step 5, and `npx playwright test composer-address` covers step 6.

## Related

- [plus menu](plus-menu.md)
- [mention menu](mention-menu.md)
- [command menu](command-menu.md)
