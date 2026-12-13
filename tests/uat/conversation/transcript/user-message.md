# Your message

![Your message](../../screenshots/user-message.png)

**Where:** Right-aligned in the transcript.

## Why it exists

Your turns must be distinct from the agents’ at a glance.

## Expected functionality

- Right-aligned card with time and “You”; Markdown rendered; @mentions highlighted; attachments as chips.
- A message with `@all` says under it whom it went to, “Sent to @alpha, @beta and @gamma”, since its text doesn’t, and later joins don’t change it (#2261).
- When this Postbox knows more than one person (#1742), another person’s message has their name where yours has “You”, on a line of its own. On your own computer there is one person, so every message of yours reads “You”. `npx playwright test tests/browser/sender.spec.mjs` checks both.
- Sending a message doesn’t save your profile: Settings › Profile still starts from your account’s name until you save.
- Turns typed in an attached Claude Code terminal say “from terminal”.
- Reply in thread is always visible under it.

## Steps to reproduce

1. Run the demo (`node tools/demo.mjs --port 4180`) and open <http://127.0.0.1:4180/> while it plays; keep the tab open.
2. Send “**bold** and @indexer” in a conversation.

**Pass if:** Bold renders, the mention is highlighted and wakes @indexer.

## Related

- [message actions](message-actions.md)
