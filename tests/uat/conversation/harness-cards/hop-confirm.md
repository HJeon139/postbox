# Add-agent confirm

![Add-agent confirm](../../screenshots/hop-confirm.png)

**Where:** In a conversation, when an agent @-mentions or wakes an agent the conversation doesn’t have (#228). Until it’s retaken, the screenshot shows the wake-limit card this replaced (#1623).

## Why it exists

An agent can’t bring another into your conversation by itself: only you decide who is in it, so the card asks you. Agents waking each other is never asked about, and nothing limits it (#2903).

## Expected functionality

- The card says which agent wants to add which, and its reason; Add or Don’t add.
- Only one waits at a time. Another wake that needs a card while it waits is held on it, however many there are, and the card says whose (#439): Add sends them too, and Don’t add tells each agent its message didn’t go.
- A wake-limit card from before #1623 shows as a line, such as “waker asked to wake woken · allowed”, with no buttons. A room that stopped at the cap Postbox had until 31 December 2026 keeps the line that says so, and its agents go on.

## Steps to reproduce

1. Start a Postbox of your own: `node server/index.mjs --port 4190 --data <a temp folder> --fresh`, and open <http://127.0.0.1:4190/>.
2. In a room with one Claude Code agent, ask it to send a one-line question, by an @-mention, to another agent you have that isn’t in the room, and choose Add on the card.

**Pass if:** The card names both agents and the reason, and Add adds the other agent with a “joined” line, and it gets the question.

## How to check

`npx playwright test tests/browser/agent-wakes.spec.mjs` and `node --test --import ./tests/guard.mjs tests/wakes-no-limit.test.mjs`.
