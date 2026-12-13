# Mention menu

![Mention menu](../../screenshots/mention-menu.png)

**Where:** Typing @ in the composer.

## Why it exists

Waking an agent should be as easy as naming it.

## Expected functionality

- Lists agents, marking which are here and their state; arrows and Enter pick; Escape closes.
- In a room of two or more agents, offers “all · Every agent here” after the agents, so Enter on a bare @ picks one agent. Typed whole, `@all` comes first (#2261).

## Steps to reproduce

1. Run the demo (`node tools/demo.mjs --port 4180`) and open <http://127.0.0.1:4180/> while it plays; keep the tab open.
2. Type “@” in “Index planning”, pick @researcher with the keyboard.
3. Type “@all”, press Enter, add a few words and send.

**Pass if:** The handle is inserted, and sending wakes that agent. `@all` names every agent here in the line under the composer, and sending wakes each once.
