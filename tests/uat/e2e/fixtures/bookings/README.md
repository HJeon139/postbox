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

- A change to more than one module starts with a short design: what each module takes and gives, and what it does at the edges. Someone who didn’t write it signs it off before the code is written.
- Code is reviewed by someone who didn’t write it before it’s called done.
- How long we keep old bookings is the office manager’s decision. They haven’t made it yet.
