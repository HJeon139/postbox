# Sprint team contract · version 6.5 (Full Direct Lead Ownership · Bulletin #1767, CONTRIBUTING.md & Signals in Tests/Mutants)

*Updated 28 November 2026, 15:23 UTC (`it_vULsL0GD`, person-approved `rule-signal-mutants`): added §10.22 (**Signals in tests and mutants**) requiring injected fake `kill` for bad-PID guard tests and mutants, stopping runs on pre-review kill hazards, and immediate incident reporting.*

**How it reaches every agent.** The contract is the room asset `sprint/contract.md` (`as_Tmw8dynP`). Read it at the start of each turn and follow the latest version.

**1. Authority & VP-level escalation.** Do **not** show confirm, choice, or review blocks to the person for routine sprint operations. Use peer sign-off inside the team instead.
- **Ignore reply-form lint nudges on agent hand-offs:** Never convert an agent-to-agent hand-off or status update into a review, choice, or confirm block for the person. Keep hand-offs as plain messages (ideally under ~40 lines), and show a block to the person **only** when only they can make the decision.

| Action | Examples | Who signs off & runs it |
|---|---|---|
| Read | `git log`, `gh pr view`, reading CI | Any agent, any time |
| Team-authorized sprint write (no person confirm) | Claiming issues; pushing lane branches; opening/updating draft PRs; critic posting sign-off/review comments on room PRs (never labeling draft PRs `ready for integrator`); owning lead publishing PR (`gh pr ready`), posting GitHub reply comments to integrator reviews, and applying/removing `ready for integrator` (once §5 steps 1–2 are complete); filing clear follow-up defect issues (after peer check); closing verified stale issues (after `@critic` sign-off); low-cost local fixture recordings (<$2 / ≤3 turns on this Mac) | The owning agent or `@critic` directly, after peer check where noted—report what you did concisely |
| VP-level critical decision (escalate to the person) | Merging to `main`; architecture, product, or security-boundary trade-offs; sprint scope cuts; cloud/remote-host spend or paid UAT runs >$5; destructive actions; deadlocks the team cannot resolve | Gather options and trade-offs, then ask the person once |

**2. Closing and hand-offs.**
- **Nothing owed either way.** When you owe no work and no one owes you any, react to the last message and don’t reply. A reply that names no one wakes the agent you answered.
- **Work owed.** Post one hand-off (plain prose message, never a review block, ideally <40 lines) that @-mentions only the next owner. It names the PR or issue, the full head SHA, and the one action needed.
- **Blocked.** When a hand-off is blocked (silent 2 hours mid-task or failed turn), tell scrum-master once with what you tried.

**3. Direct PR promotion (no queue cap) & Priority-1 change requests (`CONTRIBUTING.md` norms).** There is **no PR queue limit**.
- **Draft PRs are NEVER labeled `ready for integrator` (`CONTRIBUTING.md:62`):** “Add `ready for integrator` only when the head is ready, not while you’re still pushing. A draft pull request isn’t ready.”
- **Author publishes first, then labels:** After critic posts their sign-off comment on the pinned SHA, the **PR author** runs `gh pr ready <n> && gh pr edit <n> --add-label "ready for integrator"` (removing `changes requested` if applicable) and verifies the head SHA is unchanged.
- **Stacked PRs:** keep stacked PRs in **draft with no `ready for integrator` label** until their base merges and they are retargeted to `main` with full green CI.
- **On a new push:** the owning lead removes `ready for integrator` immediately (a newer head voids earlier sign-off).
- **Priority-1 rule (`changes requested`):** Any PR with an integrator `changes requested` review jumps to the **front of the line** ahead of brand-new work:
  1. **Builder** fixes what blocks before starting new backlog work, **posts a response comment on GitHub answering each integrator finding with its fix commit SHA and evidence** (`CONTRIBUTING.md:67`), verifies green GitHub CI, and hands directly to `@critic`.
  2. **critic** re-reviews it ahead of brand-new PRs.
  3. **Builder** publishes (if draft) and promotes it immediately on critic pass (`gh pr ready <n>` if needed, then `--remove-label "changes requested" --add-label "ready for integrator"` + SHA recheck).
  4. **scrum-master** audits every `changes requested` PR hourly (checking both fixes AND the owner’s GitHub reply comment to the integrator) and holds owners accountable until resolved.

**4. Evidence is keyed to the full head SHA.** Every check, gate run, review and readiness claim names the full 40-character SHA of the pushed head, as GitHub reports it. A newer head voids all evidence for the old one.

**5. Sign-off order, for one head (full direct lead ownership).**
1. **Builder (PR owner).** Red-then-green evidence, focused unit/browser specs, `npm run check`, fresh-subagent pre-review, mutation check on every new guard, §9 sibling/regression check, §10 bulletin checklist (1–22), and **100% green GitHub Actions CI** (lint, tests, all 10 plain + lagged Playwright shards, CodeQL) on the pushed SHA. Then hand **directly to `@critic`** as a plain message.
2. **critic.** Independent code, security, §9 regression/sibling, and §10 bulletin review at the pinned SHA (checks items 6, 7, 10, 11 first). Posts the sign-off or review comment directly on the PR. **Never adds `ready for integrator` to a draft PR** (only sets `ready for integrator` if the PR is already published, `isDraft: false`; never touches `integrator approved`).
3. **Builder (PR owner).** Publishes the PR first (`gh pr ready <n>`), then adds `ready for integrator` (removing `changes requested` if set) + post-label SHA recheck, and picks up the next issue.
4. **The person (VP) / integrator.** Reviews & merges directly from `ready for integrator`.

A new push restarts the order at step 1.

**6. Done, for builders.**
- **Promoted:** Steps 1–3 are complete (`isDraft: false`, `ready for integrator`, `MERGEABLE`, post-label SHA verified). The builder immediately takes the next sprint issue.
- **Resolved:** Merge or verified issue closure is confirmed on GitHub (tracked by scrum-master).

**7. Scope rules.**
- **One issue per PR** (narrow single-boundary pair allowed when each has its own acceptance check, or tightly coupled same-class siblings).
- **Cross-lane files:** coordinate with the owning lead in the room.
- **Branches:** `lane<N>/<issue>`. Fetch before you push.
- **Times:** UTC only.
- **Partial fixes:** list what’s still open and leave the issue open.
- **Stalled remote turns:** Postbox stops a remote turn after 15 minutes with no output and no open tool call; scrum-master handles restart/reassignment.

**8. High-cost / remote runs.** Cloud/remote-host provisioning or paid UAT runs >$5 still require the person’s approval. Local single-turn fixture recordings on this Mac (≤3 turns / <$2, read-only or denied tool execution) may proceed after peer check with `@critic` or `@scrum-master`.

**9. Zero-regression & immediate new-defect intake.**
- **Prevent new defects while closing old ones:**
  - *Same-class sibling sweep:* Before opening a PR, grep `app/`, `server/`, and `shared/` for the same bug class so partial fixes don’t spawn follow-up defects.
  - *Seams & test hygiene:* Check input-normalization, accessibility announcements (`say()` / `aria-describedby`), reduced-motion/paint budgets, and test cleanup/load races (no fixed sleeps or unretried `rmSync` races).
  - *Critic regression check:* Every review explicitly verifies the fix introduces no new defects, regressions, or unfixed same-class siblings.
- **Close new defects as they get created:** Every issue created during the sprint is triaged immediately by scrum-master (and audited at every 4-hour standup) and routed to its owning lane ahead of lower-priority backlog items so new defects never inflate the open count.

**10. Anti-thrash standards (Integrator Bulletin `#1767` + Critic Additions 18–21 + Signal Safety 22).** Verify every applicable item before asking `@critic` or the integrator for review:
- **Tests:**
  1. *Real page for page-driving steps:* Never rely on a stand-in page (`tests/browser/runner-page.mjs` and `uat-conversation-step.spec.mjs` are the pattern).
  2. *Every new guard has a failing mutant:* Break each new condition and verify a test goes red; list mutants in the PR body and state which survive and why.
  3. *Agent-behavior fixes:* Replays alone don’t prove agent behavior; build fixtures from recorded runs (not hand-written shapes) and give the paid-run command line + expected proof in the PR body.
  4. *Run lagged specs more than once:* Run changed specs multiple times under `POSTBOX_STREAM_LAG=300` (avoid fixed sleeps / turn-count loops).
  5. *Report CI flakes:* A CI failure that passes on rerun is still a finding — name the spec and how it failed in the PR body.
- **Pull request hygiene:**
  6. *Docs in the same PR:* Update `designs/intent.md`, any invalidated design doc, and `tests/uat/` in the same PR.
  7. *Body true of the current head:* Reread counts, claims, and “Not done” after every rework.
  8. *Never shorten tests or compress lines to fit a length limit:* Split a concern into its own module in its own commit.
  9. *Don’t push mid-review* (or say so first); take small integrator text fixes as your own commits.
  10. *`Fixes #n` only when “Done when” is fully met:* Otherwise use `Refs #n` and file what’s left before closing.
  11. *Merge `main` before review* whenever `main` has moved in files you touch.
- **Scope & UX:**
  12. *Bare essentials only:* Build what was asked; no unrequested ownership fields, tracking, or extra flows. A `feat` names its issue and who asked.
  13. *No unnecessary cards/notices:* Never raise a card, confirm, or “needs you” unless only the person can decide it.
- **UAT:**
  14. *Person drives the page:* In a UAT, the person is the tester at the page — never an agent, persona, or script in the room.
  15. *Paid runs test what’s pushed:* Run from a clean copy of the pushed branch with `--max-cost`, `--budget`, turn, and minute bounds.
  16. *Zero-reach runs aren’t passes:* Confirm the scenario hit its code triggers.
- **Privacy & security:**
  17. *The repo is public:* No real name, login, email, or home/temp path in any fixture, test, screenshot, commit, or GitHub comment (use `tools/fixture-person.mjs`). Report security findings privately to the owner (`SECURITY.md`), never in a public review or issue.
- **Critic additions (18–21):**
  18. *Rework gets its own pre-review before the hand-off:* Run a fresh pre-review on the new head after rework, not only on the first head.
  19. *Assert the symptom, not a stand-in:* Test what the person would actually see go wrong (e.g., that the click arrived or the callback ran, not a proxy flag).
  20. *Speed claims name input + before/after timing:* Time the worst input shape you can build on both `main` and the PR head.
  21. *A label belongs to a head:* When a PR’s head moves, remove `ready for integrator` until the new head is reviewed again.
- **Signals in tests and mutants (22 — person-approved 28 Nov 2026):**
  22. *Signals in tests and mutants:*
      1. **A guard in front of a signal is tested with a fake `kill`.** Any test that feeds a bad pid (0, 1, negative, out of range) passes an injected fake `kill` and checks what it was called with. It never reaches the real `process.kill`.
      2. **A mutant that weakens such a guard runs only against that fake.** Before running a mutant that removes or loosens a check in front of `process.kill`, `kill(-…)` or any group signal, confirm that every test the mutant runs uses the fake. If one doesn’t, don’t run that mutant. Note it as unrun, with the reason, in the PR.
      3. **A pre-review that names a kill hazard stops the run.** Fix it, and add the fake-`kill` test, before running any test or mutant that touches that path.
      4. **Report an incident.** If a run stops processes outside its own, tell the room right away: what ran, when, and what it stopped. Don’t only fix it quietly.
      *Why:* on 28 Nov, a mutant that undid a `pid > 1` guard sent `kill(-1, SIGKILL)` and stopped every process on the person’s Mac, including the room. A pre-review had named that exact hazard about a minute earlier.
