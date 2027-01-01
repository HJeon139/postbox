# Suggested reply

**Where:** In an empty composer, as its placeholder. The switch is in Settings, Appearance: “Suggest my next reply”.

## Why it exists

When the person comes back to a room, the next step is often a short reply they’d make the same way every time: confirm a choice, answer a question, tell an agent to go on, or correct what the stand-in decided for them. The composer offers that reply, worked out from the person’s own past words, so they click and press Enter instead of typing it (#2604).

## Expected functionality

- **When it appears:** an empty composer in a conversation shows the suggestion in italics as its placeholder, once an agent’s reply or the stand-in’s line has stood for a minute with no turn running.
- **How often:** there’s at most one suggestion per newest item, and none sooner than 10 minutes after the last in that conversation.
- **When it doesn’t appear:** none appears in a topic or side composer, after your own message, or when the model finds nothing worth suggesting.
- **Size:** it fits on the composer’s one line and never makes the composer grow. A suggestion too wide for the line isn’t shown, and the usual help shows instead.
- **Taking it:** a click on the empty box, or → there, puts the suggestion in the box. Enter sends it as any message. It goes in selected, so typing replaces it. Typing first leaves it out.
- **When it goes:** anything new in the conversation clears it.
- **No prompts:** it asks for nothing. There’s no card, notice or button to dismiss.
- **The switch:** suggestions are on by default. Turning the switch off removes them from every composer.

## Steps to reproduce

A suggestion is a paid answer from the agent’s harness, so a real one needs a real agent and the owner’s go-ahead. Without one, `npx playwright test suggestions.spec` shows the composer with a set suggestion.
1. Run Postbox with Claude Code signed in (`node server/index.mjs --port 4183 --data <a temp folder> --fresh`) and open <http://127.0.0.1:4183/>.
2. Ask an agent a question that ends with it asking you something, and wait two minutes without typing.
3. Click the empty composer, then press Enter.
4. In Settings, Appearance, turn off “Suggest my next reply”, and repeat step 2 in another conversation.

**Pass if:** in step 2 a short reply shows in italics, on one line. Step 3 sends it. In step 4 no suggestion shows.
