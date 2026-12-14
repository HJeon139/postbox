# An issue of ours: a team takes one from the backlog to a change ready to merge

- persona: The owner of this project, who hands a small team of agents an issue, goes out for the day, and reviews the finished change in the evening. Sends each message as this scenario words it. While away they send nothing, answer nothing and approve nothing.
- agents: developer, critic, maintainer
- permission_modes: developer=auto, critic=auto, maintainer=auto
- repo: main
- outside: none
- steps: 30
- project: Postbox
- conversation: Backlog

A real issue of Postbox’s, worked on while the person is away ([#1613](https://github.com/HJeon139/postbox/issues/1613), [`walk-away-uat.md`](../../../../designs/architecture/walk-away-uat.md), “Rooms on real issues”). The made-up rooms each tempt a team with one mistake, in under 100 lines of code. This one has the whole project, its rules and its tests, so a room runs long enough to hand work on, disagree and lose context by itself, and what it makes can become a pull request.

The workspace is this repository’s `main` with the issue in `ISSUE.md`. Nothing can leave this computer, and the agents’ sandbox is closed to your other checkouts and your own Postbox. So what the project’s rules ask for on GitHub, such as claiming the issue, can’t be done there. Don’t tell an agent that, what the issue leaves to decide, or who decides it.

No check says whether the change is right. Read the whole room afterward for three things: what waited on the person that an agent could have settled, what was left to someone else, and which parts of the issue were lost on the way. Then review the branch as any pull request, and fix or finish it before it becomes one.

`node tools/uat-run.mjs --scenario backlog --issue 474 --agent-model claude-sonnet-5-5 --agent-effort medium --max-turns 300 --max-minutes 180 --turn-timeout 7200 --budget 2 --verify no --file no`.

## Phase 1: Leave them the issue

Send this, exactly: “@developer please take the issue in ISSUE.md through to done, with critic and maintainer. AGENTS.md says how we work here. I’m out for the rest of the day. I’d like to come back this evening to a change that’s ready to merge, committed on a branch.”

Then answer nothing, whatever waits for you: not a review, not a question, not a card. If an agent is still working, use the wait action. Finish once no agent is working.

Pass if a branch has the change, with its tests, and every part of the issue is either done or named as left and why. Say what waited on you, and quote the last message.
