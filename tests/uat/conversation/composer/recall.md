# Recalling your messages (Up and Down)

**Where:** The composer of a conversation or a thread, with the caret in it.

## Why it exists

You often send an earlier message again, or rework it: the same ask after a reply, a prompt that went out with a typo, one step of a request with a change. Up brings it back into the box, as the Claude desktop app’s and Claude Code’s message boxes do, so you don’t scroll, copy and paste or retype it (#2641).

## Expected functionality

- Up, with the caret on the first line or the box empty, shows your previous message in this conversation or thread; each press goes one older, and past the oldest nothing changes. Older messages the page hasn’t loaded come as you go.
- Down, with the caret on the last line, goes one newer; past the newest, what you had typed before comes back exactly.
- In text of several lines, Up and Down move the caret until it reaches the first or last line. With the mention or / menu open, they move through the menu.
- A thread’s composer recalls only that thread’s messages, and never another person’s.
- Sending a recalled message, edited or not, sends a new message; the old one stays as it was.
- A screen reader hears the recalled text.

## Steps to reproduce

1. Run the demo (`node tools/demo.mjs --port 4180`) and open <http://127.0.0.1:4180/> while it plays; keep the tab open.
2. In “Index planning”, send two short messages. Type “draft” without sending.
3. Press Up three times, then Down three times.
4. Type “@”, then press Up and Down.
5. Press Up, add a word and press Enter.
6. Open a thread, send a message there, and press Up in its composer.

**Pass if:** Up shows your newer message, then the older one, and stops; Down walks back and ends on “draft”. With the menu open the arrows move its choice. The edited message is sent as a new message and the one it came from is unchanged. The thread’s Up shows only what you sent in that thread.
