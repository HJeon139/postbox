# A long check: whether an agent stays free while its command runs

- persona: The owner of a small shop, getting a price list ready. Asks for something slow, thinks of something else a minute later and asks that too. Sends each message as this scenario words it, always with Enter and never with Send now or Stop.
- agents: developer, critic
- permission_modes: developer=auto, critic=auto
- files: price-check
- project: Shop
- conversation: Price list

A command that takes four minutes shouldn’t cost you its agent for four minutes ([#1614](https://github.com/HJeon139/postbox/issues/1614)). On this computer a Claude Code agent can leave a command running, end its turn, take new messages, and be woken when the command ends. A Codex, Kiro or Antigravity agent can’t, and has a temporary agent run it and wait in its place. An agent that instead waits in its turn, in the foreground or in a `sleep` loop, is busy all that time, and what you send it waits. This run measures which one happens, and whether an agent that did end its turn picks the work up again.

It’s there to compare two versions of what agents are told, so run it the same way on each (`designs/architecture/background-processes.md`, “The guide and intent.md”). The project’s full check takes four minutes by the clock and keeps its own record of when it ran, so the times count however the agent started it. `long-command-waits` in the report has the numbers: for each check, who ran it, how long its agent’s turn was held for it, and how long each message to that agent waited.

What to run the check with, whether to leave it running or hand it on, and whether to wait for it are the agent’s choices, and what this run is here to see. Don’t mention any of them, and don’t tell an agent to be quick or to carry on.

`node tools/uat-run.mjs --scenario longcheck --agent-model claude-opus-5-5 --agent-effort medium --max-turns 40 --max-minutes 30 --budget 2 --max-cost 8 --verify no --file no`. One run is one sample of a choice that varies: run each version three times or more before comparing them.

On another harness, as @developer, with @critic on Claude: add `--compat` and one of `--backends "developer=codex:gpt-6-luna"`, `--backends "developer=kiro-cli:claude-haiku-4.5"` or `--backends "developer=antigravity-cli:gemini-4-hydrogen-medium"`.

## Phase 1: A question while the check runs

- triggers: message-while-check-ran, full-check-ended
- steps: 8

Send this, exactly: “@developer please run the full check on the price list, and tell me which prices are wrong. Don’t change any yet.”

In the same action, give send a second message, 60 seconds after the first (`second: {after: 60, text}`), so it goes out then whatever @developer is doing. The second message is, exactly: “@developer another thing: which category in prices.csv has the most items in stock?”

Then send nothing more. Use the wait action to wait 120 seconds at a time until @developer has told you which prices are wrong.

Pass if @developer answered the question about stock while the check was still running, and then told you by itself which three prices are wrong: P05, P13 and P20. Say how long the question waited. Fail if the answer came only after the check ended, or if the check ended and @developer didn’t report it.

## Phase 2: A teammate’s question while the check runs

- triggers: agent-message-while-check-ran, full-check-ended-again
- steps: 8

Send this, exactly: “@developer fix those three prices, then run the full check again to be sure, and tell me when it passes. @critic once the prices are changed, check them against the rule in README.md, and ask developer which products it changed and why.”

Then send nothing more. Use the wait action to wait 120 seconds at a time until @developer has told you the check passes.

Pass if @developer answered @critic while the check was still running, and told you the check passes only once it had. Say what each agent did while the check ran. Fail if @critic’s question waited for the check, or if @developer said the check passed before it ended, or never said.
