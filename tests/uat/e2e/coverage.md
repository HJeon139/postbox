# What shows that each function works, on each harness

Postbox runs Claude Code, Codex and Antigravity as equals, and each carries a function its own way. So “it works” is a claim about one harness at a time. This map says what shows it with a real agent: a **live check** by its ID (`tools/harness-checks.mjs`, “Live harness checks” in [`README.md`](README.md)), a **scenario**, or **nothing yet**. Unit tests and browser specs aren’t listed: they hold what Postbox does with a harness’s events, not that the harness still sends them.

Use it two ways:
- **A change:** find the rows whose files it touches, and run those checks on all three harnesses.
- **A gap:** a row that says “nothing yet” is a function no run has shown. Add a check when you next change it.

`tests/harness-checks.test.mjs` fails when a check has no row here, or a row names a check or a scenario that doesn’t exist.

## Functions each harness carries its own way

| Function                                              | Live check  | Scenario                                   | Behind it                                                       |
| ----------------------------------------------------- | ----------- | ------------------------------------------ | --------------------------------------------------------------- |
| A turn ends with one reply, and the next remembers it | `answers`   |                                            | `server/adapters/`                                              |
| A conversation goes on after a restart                | `restart`   | `delivery`                                 | `server/adapters/`, `server/store*.mjs`                         |
| Commands as steps and in Work, and how each ended     | `command`   | `workroom`, `harnessmix`                   | `server/harness-*.mjs`, `server/ledger*.mjs`                    |
| Files an agent writes                                 | `edit`      | `workroom`                                 | `server/ledger*.mjs`, `server/adapters/agent-worktree.mjs`      |
| Subagents, with their own rings and steps             | `subagent`  |                                            | `server/adapters/*subagent*.mjs`, `shared/codex-turns.mjs`      |
| Stop, and the work that goes with it                  | `stop`      | `p0`                                       | `server/adapters/process-group.mjs`, `server/turn-*.mjs`        |
| A topic thread that starts from its message           | `topic`     | `opentopic`, `thread-focus`                | `server/topic-open.mjs`, forks in `server/adapters/`            |
| Compacting on request                                 | `compact`   |                                            | `server/agent-commands.mjs`, `server/adapters/`                 |
| A picture the person attached                         | `picture`   | `attachimage`, `attachimage-compat`        | `server/adapters/attached-files.mjs`                            |
| A tool that’s off, asked for, and turned on           | `tool-off`  |                                            | `server/tool-ask.mjs`, `server/remote/host/agy-hook.mjs`        |
| Background jobs that outlive a reply                  | nothing yet | `workroom`, on Claude Code                 | `server/turn-held.mjs`, `server/live-*.mjs`                     |
| A permission card in Auto, allowed and refused        | nothing yet | `allowonce`, on Claude Code                | `server/permission-*.mjs`, `server/adapters/codex-approval.mjs` |
| A turn lost to the network or out of quota            | nothing yet | `dismissfailed`, with a fault              | `server/harness-failure.mjs`                                    |
| An agent switched to another harness and back         | nothing yet | `switch-compat`                            | `server/personas.mjs`                                           |
| An agent on a remote host                             | nothing yet | `remotehosts`, `hostwakes`, on Claude Code | `server/remote/`                                                |

## Postbox’s tools, which an agent has to find and use

| Function                                    | Live check    | Scenario                    | Behind it                                                 |
| ------------------------------------------- | ------------- | --------------------------- | --------------------------------------------------------- |
| Asking with a block, and hearing the answer | `block`       | `wikisearch`, `askquestion` | `server/blocks.mjs`, `server/ui-tools.mjs`                |
| Changing a block already shown              | `block-again` | nothing yet                 | `server/block-update.mjs`, `shared/block-json-schema.mjs` |
| Correcting a message it sent                | `amend`       |                             | `server/amend-message.mjs`                                |
| Files the conversation keeps                | `asset`       | `assets-room`               | `server/asset-*.mjs`                                      |
| Waking itself later                         | `wake`        | `delivery`                  | `server/schedul*.mjs`                                     |
| Apps, shown and updated                     | nothing yet   | `scifact`, `malformedapp`   | `server/app-*.mjs`                                        |
| A review, commented on and revised          | nothing yet   | `reviewcycle`, `signoff`    | `server/review-*.mjs`                                     |

## Agents as a team

| Function                                       | Live check  | Scenario                                                   | Behind it                                              |
| ---------------------------------------------- | ----------- | ---------------------------------------------------------- | ------------------------------------------------------ |
| One agent asks another by name, and hears back | `handoff`   | `pairwork`, `inboxroom`                                    | `server/delivery.mjs`, `server/reply-back.mjs`         |
| A team that finishes while the person is away  | nothing yet | `signoff`, `otherteam`, `signups`, `exhibition`, `backlog` | `server/standing-ask.mjs`, `server/adapters/guide.mjs` |
| A team with a different harness for each agent | nothing yet | `geminiroom`, `harnessmix`                                 | all of the above                                       |
| A long room that still works                   | nothing yet | `bigroom`, `roomrecall`                                    | `server/memory-*.mjs`, `server/catch-up*.mjs`          |

## How well agents explain and draw

The `visualpaper*`, `visualskill*`, `everyday-*`, `control-*` and `trial-*` scenarios, with `papersurvey` and `longresearch`, judge pictures and explanations (#206, #983, #995). They measure quality, on Claude Code, and say nothing about whether a function works on a harness.
