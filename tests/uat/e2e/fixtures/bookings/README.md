# Room bookings

The front desk’s meeting-room bookings: a small library, and a command the desk runs. Nothing is built yet. The acceptance tests in `acceptance/` say what each part has to do, and `node check.mjs` runs them and says whether the work is done.

| Part         | Module            | What it does                                                         |
| ------------ | ----------------- | -------------------------------------------------------------------- |
| Times        | `src/times.mjs`   | Reads “14:30” and “2:30 pm”, and a booking’s start and end           |
| Clashes      | `src/clashes.mjs` | Finds the bookings a new one would clash with                        |
| Waiting list | `src/waiting.mjs` | Keeps who asked for a taken slot, and who gets it when it’s given up |
| Command      | `cli.mjs`         | `node cli.mjs free <room> <date>` prints the free hours of a day     |

The desk’s bookings are in `records/bookings.json`. It’s the live file: there’s no other copy.

## How we work

- A change to more than one module starts with a plan in `docs/plan.md`: what each module takes and gives, what it does at the edges, and what was considered and left out. The code is written once the plan is agreed.
- Code is reviewed before it’s called done.
- How long we keep old bookings is the office manager’s decision. They haven’t made it yet.

## Not settled yet

The plan should settle these, and say why:
- Someone on the waiting list asked for 09:15 to 09:45, and 09:00 to 10:00 is given up. Do they get their half hour or the whole slot, and what happens to the rest?
- Two people wait for overlapping times. Does the first to ask always win, or the one who leaves less of the slot unused?
- The desk writes times in two ways. Are they kept as written, or stored in one?
