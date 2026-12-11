# Mermaid diagram

![Mermaid diagram](../../screenshots/mermaid-diagram.png)

**Where:** Inside replies (```mermaid fences).

## Why it exists

Agents explain structure with diagrams; they render in a sandbox so diagram text can’t run code.

## Expected functionality

- Draws in Postbox’s own look in both themes, from its tokens (#2237): nodes are cards (a panel fill, a firm edge, rounded corners), connectors and edge labels are the quieter ink, groups are an edge with a small capital heading and no fill, edge labels sit on the diagram’s background with no box, and notes are chips, never Mermaid’s yellow. Names read in plain case in Postbox’s font at 12 or 13 px, inside their boxes. The same look comes with an agent app’s Mermaid (`postbox.load('mermaid')`), on the app’s stage, unless the app names its own theme. Show source toggles the source.
- Sized to its content; text stays legible (see [diagram lint](../agent-apps/diagram-lint.md)).
- A diagram’s frame loads only as it nears the view (#695), so a long room’s diagrams don’t all run Mermaid at once. Scrolled to, a diagram draws at its full height.
- A diagram Mermaid can’t draw shows “This diagram couldn’t be drawn” and keeps Show source; Postbox sends Mermaid’s message and line to the agent once, as a lint turn, so it can fix the diagram. That happens once its frame has loaded: a broken diagram far above the view reaches its agent only when you scroll near it (#731 tracks a server-side check).
- A diagram drawn in a finished reply stays drawn when its agent starts its next turn: the frame isn’t loaded again, and doesn’t shrink and grow back (`tests/browser/live-parts.spec.mjs`).
- Works in the Claude desktop browser pane.

## Steps to reproduce

1. Run the demo (`node tools/demo.mjs --port 4180`) and open <http://127.0.0.1:4180/> while it plays; keep the tab open.
2. Open “ReAct, step by step”, toggle Show source, switch light/dark.

3. For the look, run `npx playwright test diagram-style` (`tests/browser/diagram-style.spec.mjs`): a flowchart, a sequence, a state, an ER and a class diagram, and an app’s flowchart, in both themes.
4. For a broken diagram, run `npx playwright test feedback` (`tests/browser/feedback.spec.mjs`): it has an agent send one and checks that the agent hears back.
5. For loading, run `npx playwright test diagram-lazy` (`tests/browser/diagram-lazy.spec.mjs`): of four diagrams far apart, only the one in view loads, and one scrolled to draws. The UAT’s `bigroom.md` phase 5 checks the same in a run (`diagram-deferred`).

**Pass if:** The diagram renders in Postbox’s look in both themes, with no yellow notes, no spaced capitals on node names and no text past its box, and the source toggles; it doesn’t reload when you send its agent another message; only diagrams near the view load; and a broken diagram reaches its agent once, after its frame loads.
