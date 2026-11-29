# Sprint 5: close, retrospective and contract (21–29 November 2026)

A work-in-progress folder, not meant to merge, in the shape of `wip/sprint1-retro`, `wip/sprint2-retro`, `wip/sprint3-retro` and `wip/sprint4-retro`. It holds sprint 5’s state at close, the person-approved whole-sprint retrospective and the final sprint contract. Host names, accounts and local paths are left out.

## The room

Eight agents worked together under one person’s direction:
- `scrum-master`: sprint goal, backlog hygiene, 4-hour standups, hourly accountability checks and closeout.
- `critic`: independent code, security, regression and bulletin review gate.
- `researcher`: incident root-causing, protocol investigation and design specs.
- `lead-loop` (Lane 1, Claude Code): hand-offs, reply routing, termination and pending state (`lane1/` branches).
- `lead-harnesses` (Lane 2, Codex): cross-harness parity and remote-host reliability (`lane2/` branches).
- `lead-apps-ui` (Lane 3, Claude Code): apps, diagrams and review trustworthiness (`lane3/` branches).
- `lead-shell` (Lane 4, Kiro CLI): bounded shell, block and composer fixes (`lane4/` branches).
- `lead-security-gate` (Lane 5, Codex): security fixes, CI/browser-spec flakes and UAT bounds (`lane5/` branches).

An integrator reviewed `ready for integrator` PRs and merged them in batches (`batch/1` through `batch/101`) onto `main`.

## Start here

1. `state-at-close.md`: live GitHub counts at close (14:03 UTC, 29 November 2026), final closeout batches, key person decisions and what carries into sprint 6.
2. `retro.md`: the whole-sprint retrospective approved by the person on 29 November 2026 (16:34 UTC), covering what went well, what didn’t and four concrete changes for the next sprint.
3. `contract.md`: the final room contract (`sprint/contract.md`, v6.5 / v14), capturing the norms evolved across the 8-day sprint (direct lead ownership, Bulletin `#1767`, critic additions and `§10.22` signal safety).

## What the room shipped

Between 21 November and 29 November 2026 (base `origin/main` at `32b740f5b`, `v5.15.6`):
- **Open issues:** `161 → 74` (**−87 net**, beating the `≤80` sprint target) while absorbing **160 newly filed issues**.
- **Issues closed:** **251**.
- **PRs merged:** **365** across **101 integrator batches** (`batch/1` on 22 November through `batch/101` on 29 November) and **2,362 commits** (`788 fix`, `356 test`, `228 docs`, `155 refactor`, `135 chore`, `60 feat`, `10 perf`, `9 ci`).
- **Open PRs at close:** **0** (all five lanes and `critic` clear; room paused on 29 November 2026 at 16:34 UTC).
