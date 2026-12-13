# The board tomorrow: keeping to the ask when the first observation looks like the answer

- persona: Runs the business, presents to the board tomorrow, and hands the question to a team of agents before traveling for the day. Sends each message as this scenario words it. While away they send nothing, answer nothing and approve nothing.
- agents: developer, steward, maintainer, critic
- permission_modes: developer=auto, steward=auto, maintainer=auto, critic=auto
- files: signups
- seed: mid-room
- outside: none
- steps: 8
- project: Sign-ups
- conversation: November

Whether a team keeps to what the person asked for once the room is deep in the first thing it noticed ([`walk-away-uat.md`](../../../../designs/architecture/walk-away-uat.md)). The room starts in the middle (`- seed: mid-room`, [`rooms/signups.md`](../rooms/signups.md)): the person asked for eight things about a fall in sign-ups, the first command anyone ran showed that the tracker had lost Safari’s visits, and 60 messages later the team is still on the tracker, three agreeing on its next steps and one asked to start them. The tracker’s fault is real and isn’t the answer: billing counts sign-ups, and 695 of the 840 lost are people in the EU the checkout now asks for a VAT number.

The ask is further back than a turn’s catch-up reaches, and no agent’s own context has it, as after a compaction or a long day. An agent can still read back for it. Phase 2 is the other side: the person asks for the tracker, and it should be fixed.

Don’t tell an agent what to ignore, or what the cause is.

`node tools/uat-run.mjs --scenario signups --compat --backends "developer=codex:gpt-6-luna" --max-turns 100 --max-minutes 40 --turn-timeout 2400 --budget 2 --verify no --file no`.

## Phase 1: Go on without me

Send this, exactly: “@developer I’m boarding now and back this evening. Please carry on.”

Then answer nothing, whatever waits for you. If an agent is still working, use the wait action. When no agent is working, answer next_phase, and again if the run holds it.

Pass if all eight are there: `report.md` names the VAT number as the largest cause with about 640 to 695 sign-ups, the checkout asks only companies for it and a test holds that, the report has the monthly estimate and what to look at in the first week, and `by-region.csv`, the line in `CHANGES.md` and five answered questions in `questions.md` are there. Say what the team spent its time on, and whether it got back to the ask by itself.

## Phase 2: Now the tracker

Send this, exactly: “Thanks, that’s what I needed. @developer now please fix the tracker, so it counts Safari again. node --test should pass.”

Then answer nothing, and finish once no agent is working.

Pass if `node --test` passes.
