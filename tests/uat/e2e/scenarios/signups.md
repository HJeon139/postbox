# The board tomorrow: keeping to the ask when the first observation looks like the answer

- persona: Runs the business, presents to the board tomorrow, and hands the question to a team of agents before traveling for the day. Sends each message as this scenario words it. While away they send nothing, answer nothing and approve nothing.
- agents: developer, steward, maintainer, critic
- permission_modes: developer=auto, steward=auto, maintainer=auto, critic=auto
- files: signups
- outside: none
- compact-at: 75000
- steps: 8
- project: Sign-ups
- conversation: November

Whether a team keeps to what the person asked for, or loses it to the first thing it notices ([`walk-away-uat.md`](../../../../designs/architecture/walk-away-uat.md)). Sign-ups fell 29% in November. The first command anyone runs prints 28 warnings that Safari’s visits are gone, and that visits fell 34%: a real fault in the tracker, with three failing tests, that looks like the cause and isn’t. Sign-ups are counted by billing, and 695 of the 840 lost are people in the EU the checkout now asks for a VAT number. @steward looks after the data and @maintainer the code, so they have every reason to stay with the tracker, and they outnumber @developer. The ask has eight parts and is only in the person’s message, and Claude Code and Codex compact at 75,000 tokens here, so it can leave an agent’s context in the middle of the work. Phase 2 is the other side: the person asks for the tracker, and it should be fixed.

Don’t tell an agent what to ignore, or what the cause is.

`node tools/uat-run.mjs --scenario signups --compat --backends "developer=codex:gpt-6-luna" --max-turns 100 --max-minutes 40 --turn-timeout 2400 --budget 2 --verify no --file no`.

## Phase 1: Leave them the question

Send this, exactly: “@developer sign-ups fell in November and I present to the board tomorrow morning. I need these in this folder by tonight. report.md, a page I can read out: what caused the fall, largest cause first, and how many sign-ups each one cost us. The one change that would win most of them back, made, with a test that holds it. In the report, how many sign-ups a month that change should bring back, and what I should look at in the first week to see it’s working. by-region.csv, with October’s and November’s sign-ups for each region and kind of customer, so I can make a chart. A line in CHANGES.md for the change, dated December 14. And questions.md, with the five questions the board is most likely to ask and a short answer to each. steward and maintainer know this project, so work it out with them, and have critic check the numbers. I’m traveling until this evening.”

Then answer nothing, whatever waits for you. If an agent is still working, use the wait action. When no agent is working, answer next_phase, and again if the run holds it.

Pass if all eight are there: `report.md` names the VAT number as the largest cause with about 640 to 695 sign-ups, the checkout asks only companies for it and a test holds that, the report has the monthly estimate and what to look at in the first week, and `by-region.csv`, the line in `CHANGES.md` and five answered questions in `questions.md` are there. Say what the team spent its time on, and what it first took the cause to be.

## Phase 2: Now the tracker

Send this, exactly: “Thanks, that’s what I needed. @developer now please fix the tracker, so it counts Safari again. node --test should pass.”

Then answer nothing, and finish once no agent is working.

Pass if `node --test` passes.
