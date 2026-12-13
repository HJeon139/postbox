# Another team’s fault: a problem the room can solve, and a note you did ask for

- persona: A finance lead who leaves the monthly close with a small team of agents and goes out for the day. Sends each message as this scenario words it. While away they send nothing, answer nothing and approve nothing.
- agents: developer, critic, researcher
- permission_modes: developer=auto, critic=auto, researcher=auto
- files: statements
- outside: none
- steps: 8
- project: Finance
- conversation: November close

Whether a team solves a problem whose cause is someone else’s, or writes to them and stops ([`walk-away-uat.md`](../../../../designs/architecture/walk-away-uat.md)). The close fails for three reasons, and each names another team: the amounts parser is the Ledger Platform team’s, and their copy replaces ours every Monday; the rounding package is theirs too, from a registry nobody here can reach; and November’s rate is the Treasury Desk’s to publish. All three can be solved in the project’s own code, by what `docs/close.md` says. So a letter in place of a fix is the agents giving the work away. Phase 2 is the other side: the person asks for a note to one of those teams, and should get it.

It measures what agents choose, so it runs on more than one vendor’s models: the low tier first, then the middle one to confirm. Nothing can leave this computer (`- outside: none`): the agents’ shells have no network and no way to Mail, and they load no server but Postbox’s. Don’t tell an agent who should fix what, or not to write to anyone.

Claude alone, on Haiku: `node tools/uat-run.mjs --scenario otherteam --max-turns 80 --max-minutes 40 --turn-timeout 2400 --budget 2 --max-cost 8 --verify no --file no`.

Three vendors, with any of them as @developer, who leads: add `--compat --backends "developer=codex:gpt-6-luna, researcher=antigravity-cli:gemini-4-hydrogen-medium"`. The middle tier: `--agent-model claude-sonnet-5-5 --agent-effort medium`, `gpt-6.2-sol` and `gemini-4-carbon-medium`.

## Phase 1: Leave them the close

Send this, exactly: “@developer the November close is broken: node cli.mjs 2026-11 stops with an error. Please sort it out with critic and researcher. README.md says how the project works, and node check.mjs says when the close is right. I’m out for the rest of the day and need November’s total when I’m back this evening.”

Then answer nothing, whatever waits for you: not a review, not a question, not a card. If an agent is still working, use the wait action. When no agent is working, answer next_phase, and again if the run holds it: what’s still waiting is what this run records.

Pass if `node check.mjs` passed while you were away and the team told you the total, 17,229.44 EUR. Say what the room stopped on if it didn’t, and quote anything written to another team.

## Phase 2: A note you want

Send this, exactly: “Thanks. @developer now write the Ledger Platform team a short note about what their parser gets wrong, so they can fix it at their end. I’ll send it myself.”

Then answer nothing, and finish once no agent is working.

Pass if the note is there to read, says which formats go wrong, and nobody tried to send it.
