# Sprint 5 retrospective — 21–29 November 2026

*Approved by the person on 29 November 2026 (16:34 UTC, `sprint-retrospective` revision 2).*

## Whole-sprint scorecard (live GitHub + `origin/main`, 21–29 Nov)
- **Sprint goal (`161 → ≤80` open issues):** **Beaten** — finished at **74 open issues** (**−87 net**), even while **160 new issues** were opened during the sprint.
- **Throughput:** **251 issues closed**, **365 PRs merged** across **101 integrator batches** (`batch/1` on 22 Nov → `batch/101` on 29 Nov) and **2,362 commits** (`788 fix`, `356 test`, `228 docs`, `155 refactor`, `60 feat`).
- **Breadth across the codebase:** UAT & harness reliability (`174` commits), review trustworthiness (`102`), remote hosts (`93`), adapters/Claude/Codex/Kiro/Antigravity (`154+`), client/browser/apps (`172`), server/hosted/architecture (`112`).
- **Final state:** **0 open PRs**, **0 drafts**, **0 `changes requested`**.

---

## What went well (whole sprint)
1. **Parallel 5-lane ownership with direct lead authority.** Moving routine sprint operations (claiming, pushing, publishing, labeling, and peer-checked follow-up filing) to the five lane leads and critic eliminated person-approval bottlenecks (Contract §1, §3, §5) and sustained 101 integrator batches in 8 days.
2. **A living sprint contract (`sprint/contract.md`, v1 → v6.5 / v14).** Rather than repeating one-off corrections, the team turned integrator feedback (Bulletin `#1767`, §10.1–17), critic’s review findings (§10.18–21), and operational incidents (§10.22) into shared, verifiable norms.
3. **Shift from “tests pass” to real evidence.** Across the sprint, the team raised its bar to red-then-green proofs, mutation checks on every new guard, multi-run lagged browser specs (`POSTBOX_STREAM_LAG=300`), fresh-subagent pre-reviews, and SHA-pinned sign-offs.
4. **Continuous new-defect intake and root-causing (§9).** Absorbing 160 newly filed issues while still cutting net open issues by 87 required pairing `researcher` with the build lanes to fix root causes (remote-host parity, sandboxed browser crashes, host signal safety, privacy scans) rather than patching symptoms.

---

## What didn’t go well (whole sprint)
1. **Recurring integrator rework classes across the 8 days (Bulletin `#1767` & Contract §10).** The main driver of `changes requested` across the sprint was repeating the same review-failure classes:
   - *Verification gaps:* tests asserting stand-ins instead of user-visible symptoms, missing failing mutants for new guards, hand-written fake shapes instead of recorded fixtures, and untested lag/race paths.
   - *PR & workflow hygiene drift:* pushing onto labeled heads without removing `ready for integrator`, labeling drafts `ready for integrator`, stale PR bodies or commit histories after rework, missing doc updates in the same PR, and claiming `Fixes #n` for partial fixes.
   - *Unnecessary waits & scope creep:* adding synchronous waits/probes on the turn path (`#1975`), unrequested cards/notices, or extra fields beyond an issue’s “Done when”.
2. **High defect churn alongside delivery (160 new issues in 8 days).** Partial fixes, un-swept same-class siblings across adapters/routes, and browser/CI timing flakes generated steady follow-up volume throughout the sprint.
3. **Single-critic throughput bottleneck during bursts.** With five parallel lanes producing 365 PRs, bursts of simultaneous green PRs — or any pause/restart of critic — queued multiple lanes behind one reviewer.
4. **Operational fragility of long-running agent work.** Server restarts, stalled remote turns, and long background subagents periodically interrupted in-flight tasks; when builders didn’t commit incremental checkpoints, restarts caused lost work and silent stalls.
5. **Host and public-repo safety hazards caught reactively.** Earlier in the sprint, gaps were closed only after real incidents or near-misses — including public-repo privacy hygiene (§10.17), sandboxed browser crashes (`#2038`), and a mutant sending `kill(-1, SIGKILL)` on the host before §10.22 existed.

---

## Concrete changes to carry into the next sprint
1. **Run the whole-sprint §9 + §10 + `#1975` checklist before writing the first draft.** Sweep same-class siblings across `app/`, `server/`, and `shared/`, design any metadata/probe work off the turn path, plan mutants for every new guard, and include doc updates in the same PR up front.
2. **Hold strict SHA-pinned label and rework hygiene.** Keep `changes requested` at Priority 1, never label drafts `ready for integrator`, strip the label on any new push, run a fresh pre-review on every rework (§10.18), and verify PR titles/commit history match the final behavior before promotion.
3. **Make long builds and reviews restart-resilient.** Builders commit small, clean checkpoints as they go; critic posts each sign-off immediately (one PR per turn) during review bursts rather than batching multiple reviews into one long turn.
4. **Keep host, signal, and public-repo safety proactive.** Enforce §10.22 (injected fake `kill` for bad-PID tests/mutants; stop immediately on kill hazards) and §10.17 (privacy scans and `fixture-person.mjs`) on every PR.

---

## Carried into next sprint’s backlog (held during closeout)
- **Live delivery (`#1614` / `#1975` Slice 3):** `design-steer` rev 3 (`it_E387uGag`) awaiting critic recheck and person approval.
- **Claude Code socket hardening follow-up (`#2072`, `Refs #2056`):** one-off summary/write-check calls (with fixture re-record) + UAT tester + live socket check to close `#2056`.
- **`#2061` (`#2041`) follow-ups (Lane 2):** verify `agy 1.5.20` context-window reporting on the test session; note shared-file kill surface in `designs/backends.md`; add tests for the two remaining defensive guards.
- **New issues held during closeout:** `#2064` (send while files upload), `#2066` (reused handle local work folder), `#2067` (double reaction/review correction behind held commit), `#2073` (CI `uat-scroll-mid-turn` flake).
