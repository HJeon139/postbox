# The room line

**Where:** Top bar, after the conversation’s title, in a conversation; the conversation’s row in the sidebar; and each agent’s row in the Agents section.

## Why it exists

Twice on 25 November 2026 a room went idle while its work still waited, and a person found it by looking: every agent read “idle”, as in a finished room (#1746). The line tells the two apart from the room’s records, never from what an agent said (designs/508/1746-waiting-states.md, “One line for the room”).

## Expected functionality

- While something needs the person, the line shows nothing: the top bar says so already.
- While a turn runs, it reads “Working: 1 agent” or “Working: 2 agents”.
- While an idle agent waits on something that ends by itself, it reads “Waiting:” and what: “dev’s background work”, “ci wakes at 3:10 PM”, “ana out of quota until 4:00 PM”, “bo retries at 2:12 PM”, “lee’s run clock is paused”.
- With none of these, it reads “Quiet”, unless a progress block in the room has a step still pending, running or stalled and nothing has happened in the room for 10 minutes: then “Stalled for 12 min: nothing is running or scheduled, and 2 steps are open in ‘Release plan’”.
- It never alarms: no sound, no count in the tab title, no “needs you”, no focus move, and it doesn’t push the top bar’s buttons. It shortens with “…” first, and its whole text is its tooltip.
- The conversation’s row in the sidebar reads “· waiting” or “· stalled” where it read “· idle”.
- An agent’s row in the Agents section says “wakes itself at 3:10 PM” while a wake it scheduled is still to come, and “run clock paused” while its run clock is paused.

## Steps to reproduce

1. Start Postbox on a port and a data folder of your own, and make a room with one mock agent.
2. Have it show a progress block with a step still pending, and end its turn. The line reads “Quiet”.
3. Leave the room for 10 minutes. The line reads “Stalled for 10 min: …”, naming the block, and the sidebar row reads “· stalled”.
4. Have the agent schedule a wake in an hour. The line reads “Waiting: <agent> wakes at <time>”, the sidebar row “· waiting”, and the agent’s row “wakes itself at <time>”.
5. Have it show a form. The line is empty while the form waits on you.

**Pass if:** each step reads as above, and nothing in steps 2 to 4 adds to the tab title, the “needs you” count or a notification.

## Related

- [top bar](top-bar.md)
- [rail row](../rail/rail-row.md)
- [agents section](../rail/agents-section.md)
