# Recalling your messages (Up and Down)

**Where:** The composer of a conversation or a thread, with the caret in it.

## Why it exists

You often send an earlier message again, or rework it: the same ask after a reply, a prompt that went out with a typo, one step of a request with a change. Up brings it back into the box, as the Claude desktop app’s and Claude Code’s message boxes do, so you don’t scroll, copy and paste or retype it (#2641).

## Expected functionality

- Up, with the caret at the very start of the box or the box empty, shows your previous message in this conversation or thread; each press goes one older, and past the oldest nothing changes. Older messages come from the server as you go, however many replies lie between.
- Down, with the caret at the very end, goes one newer; past the newest, what you had typed before comes back exactly.
- Anywhere else in the text, Up and Down move the caret as always, through the rows of a long line that wraps too: Up on the first row goes to the start, and the next Up recalls. With the mention or / menu open, they move through the menu, and with Shift, Alt, Ctrl or ⌘ they do what they always did.
- A thread’s composer recalls only that thread’s messages, and never another person’s.
- Only the words come back: a message’s attachments aren’t recalled, and a message that was only an attachment is skipped. A `/` command isn’t recalled.
- Sending a recalled message, edited or not, sends a new message; the old one stays as it was.
- A screen reader hears the recalled text.

## Steps to reproduce

1. Run the demo (`node tools/demo.mjs --port 4180`) and open <http://127.0.0.1:4180/> while it plays; keep the tab open.
2. In “Index planning”, send two short messages. Type “draft” without sending.
3. Press Up four times (the first takes the caret to the start), then Down four times.
4. Type “@”, then press Up and Down.
5. Press Up, add a word and press Enter.
6. Open a thread, send a message there, and press Up in its composer.

**Pass if:** After the first Up, Up shows your newer message, then the older one, and on to earlier ones the demo sent; Down walks back and ends on “draft”. With the menu open the arrows move its choice. The edited message is sent as a new message and the one it came from is unchanged. The thread’s Up shows only what you sent in that thread.
