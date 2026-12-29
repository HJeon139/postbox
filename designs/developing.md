# Developing

How to review a change to Postbox, and the JavaScript, Node, agent-backend, browser, security and testing rules that make “review it properly” a specific instruction.

This page sits beside three others, and repeats none of them:
- [engineering-practices.md](engineering-practices.md) is the gate and the per-tool rules (Node, Biome, TypeScript, Claude Code, the DOM, axe, Kokoro, tests, commits). Where a rule is already there, this page links to it.
- [architecture.md](architecture.md) is the high-level design, and its child documents in [architecture/](architecture/) record each engineering decision, what it rests on, and when to revisit it.
- [intent.md](intent.md) records the product decisions, and its “Writing” section governs every word this page asks you to write: plain American English, sentence case, curly quotes.

**No section here states a lint level.** `biome.json`, `jsconfig.json` and `package.json` are the authority, and a second copy goes stale silently. This page says what a green `npm run check` still lets through. Every external claim links to a source at the end, and each link there was fetched, not remembered.

Make simple, minimal changes, and don’t reinvent what already exists. In Postbox that means what Node and the browser ship (`node:test`, `node:crypto`, `AbortSignal.timeout`, `structuredClone`) and the helpers the repo already has (`h()` in `app/js/dom.mjs`, `shared/limits.mjs`, `tests/browser/postbox.mjs`), because a new runtime dependency needs a decision recorded in a child of architecture.md first.

## Responding to a prompt

A prompt’s example of a defect is a symptom. Find the pattern and fix the cause, then look for the same class of error everywhere it could be:
- A bug in one adapter is a question about all of them. Postbox has four real backends (`claude-code`, `kiro-cli`, `antigravity-cli`, `codex`) and the mock, so a refusal that doesn’t reach a card on one is checked on the other four.
- A defect the end-to-end UAT found is a check waiting to be written. When a check can catch the class, it goes into `tools/uat/checks.mjs`, as `refusal-without-card` and `settings-leak` did.
- A limit fixed in one place is fixed in all of them: the catalog, the event builder, the kit, the agent guide and the MCP tool descriptions all read `shared/limits.mjs` (#50).

## Rules for every session

The root `AGENTS.md` carries these rules, short, for any agent working in the repo, prompted or not (#315). A change to a rule here changes it there too, in the same commit.

**Ports and data.** Give every server you start a port and a `--data` folder of your own, such as one in your scratchpad: without `--data`, Postbox uses `~/.postbox`, which every clone, worktree and installed copy shares (#90). Chromium needs no port: Playwright and `tools/browser.mjs` drive it over a pipe. Never touch the preview on 4173, another tool’s server on 4320, the clone’s `data/`, or `~/.postbox` (“Running the gate”).

**Length limits** (architecture/code-size.md, “Module and function size”). Biome fails any file or function past its default length (`biome.json`), and a file already past it can shrink but not grow. So:
- **Make room first.** When your change would grow a file at its ceiling, such as `server/runtime.mjs`, `server/ledger.mjs` or `app/js/thread.mjs`, first move the concern your task names into a module of its own, as its own commit, with no other change.
- **What the move may change** (architecture/code-size.md, “What a move may change”):
  - A method becomes a function that takes the instance first: `rt` for `Runtime`, `ledger` for `Ledger`. `this` becomes that parameter, and nothing else in its body changes.
  - The class keeps a one-line method that delegates to it (`agentWake(...a) { return agentWake(this, ...a); }`), so callers and tests don’t change.
  - A static becomes a module constant, and the class keeps an alias (`static APP_HOLD_MAX = APP_HOLD_MAX;` was one, until #1488 removed the limit), since tests read it through the class.
  - A closure inside another function, such as a tool handler in `toolsFor`, takes the variables it read as parameters, and the commit message names them.
  - Module-level helpers and constants the moved code reads move with it, or go to a third module both files import. Never import them back from the old file: that’s a circular import.
- **Check the move before you commit it.** Use a folder of your own, since sessions run at once:

  ```bash
  d=$(mktemp -d)
  # Undo the rewrite: rt (or ledger) back to this. Skip this step for a closure such as update_block,
  # whose original already says rt (toolsFor has const rt = this): diff that one directly.
  perl -pe 's/\brt\b/this/g' server/<new module>.mjs > "$d/undone.mjs"       # for a Ledger move: s/\bledger\b/this/g
  git show HEAD:server/runtime.mjs | sed -n '<first>,<last>p' > "$d/removed.mjs"
  diff -w "$d/removed.mjs" "$d/undone.mjs"                                   # left: the delegators, imports and parameter lists
  ```

  `diff -w` ignores the change of indent from inside the class to the top level. Biome may rewrap a line after the dedent, so check any line it rewrapped by eye.
- **A moved concern comes in under the default.** A new module gets no override in `biome.json`: split moved code past the default in the same pull request, after the move commit. Don’t edit the override of the file you moved from: the integrator lowers it after each merge.
- **New code fits the defaults** in `biome.json`. Never raise a ceiling for it.
- **Tests too.** A new test for a test file at its ceiling goes in `tests/<module>-<concern>.test.mjs`, which must end in `.test.mjs`, or `npm test` never runs it.

**Files.** In a file another session may be changing too, change only the function or block your task names, so the merges stay small. Never reformat code you didn’t change. A move is how you make room (“Length limits”, above).

**Branches.**
- Branch from `main` at the start, and stay based on it. Run `npm run hooks` in your worktree before your first commit, so each commit runs the project lints (#508).
- Don’t rebase onto another session’s branch.
- One commit per issue, as a Conventional Commit (`feat(scope): …`, `fix(scope): …`, `type!: …` for a breaking change; see engineering-practices.md, “Commits and versions”), with `Fixes #n` on its own line, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` when an agent wrote it. CI releases each merge to main (`.github/workflows/release.yml`).

**Gate.** Before you hand off, these pass in your worktree:
- `npm run check`
- `npx playwright test`, and again with `POSTBOX_STREAM_LAG=300`: every browser spec in `tests/browser/`, each file on a Postbox of its own. The lag holds the server’s events back 300 ms, so a spec that reads the page before it has heard a change fails here rather than now and then on main (#174). A change you can see in the UI adds or extends a spec, as the root `AGENTS.md` and engineering-practices.md, “The gate”, say.

Then an adversarial review subagent goes through your diff against the practices doc, and you fix what it confirms, under the scope rule below.

**Scope.** Fix any bug the review finds in your own change. Anything that adds scope (a new behavior, a new check, a wider fix, more test matrix) needs both of these before you take it on:
- **Evidence:** a repro, a measurement, a UAT result, an issue, or the person’s own request. A guess that something might happen isn’t evidence.
- **Intent:** why it serves [intent.md](intent.md): one person directing a team of agents on their own computer, who work together without waiting on the person, with the loop right before the looks.

If it costs more than it gives back to that intent, decline it. Put it under “Declined” in the pull request with the reason, or file a follow-up issue that carries its evidence. Two examples:
- **Accepted:** showing what subagents say and think. The person was waiting, the screen looked idle, and a subagent was busy. The evidence was a UAT run, and it’s a gap in the loop.
- **Declined:** phone-only polish (touch, phone sheets, phone screenshots). Postbox runs on localhost on your own computer, so it doesn’t run on a phone. The 375 px checks stay only because narrow windows and the thread panel squeeze the column the same way. Update the text of the UAT docs your change affects (`tests/uat/`). Don’t refresh their screenshots.

**End-to-end UAT runs on Claude Code, Codex and Antigravity.** The live harness checks (`tools/harness-checks.mjs`) show that each function works on each of them, and the scenarios show teams at work through the page (tests/uat/e2e/README.md, “Which runs a change needs”). A scenario that puts an agent on the Kiro CLI is a compatibility run, with a model that `kiro-cli chat --list-models` lists: `tools/uat-run.mjs` refuses it without `--compat`, and it runs only when a task asks for it or in a batch UAT, which runs on every backend (review-guide.md, “Batch UAT”).

**In a UAT, the person is whoever drives the page.** That’s the runner’s tester, through the page, or you in a browser. A room where an agent, a persona or a script plays the person, the customer or the user isn’t a UAT: nobody used the page, and its records describe a conversation no person had (tests/uat/e2e/README.md, “The person is whoever drives the page”).

**The screenshot tools** (`tools/shoot-app.mjs`, `tools/shoot-uat.mjs`) run only when the task asks for them, or in the reviewing session. **The end-to-end UAT** (`tools/uat-run.mjs`) spends real usage, so it runs only with the owner’s go-ahead for that run, whoever runs it. The reviewing session runs all three on the merged UI: the demo screenshots (not committed), with axe over every scene; the UAT doc screenshots; and, with that go-ahead, the end-to-end scenarios. It reports findings per pull request, including accessibility violations, and commits the refreshed UAT doc screenshots (`tests/uat/screenshots/`) and nothing else under `screenshots/` (“Screenshots”).

**Hand off.**
1. Push your branch and open a pull request against `main` with `gh pr create`. Don’t merge it: the integrator does (CONTRIBUTING.md).
2. Write the body as “The pull request’s body”, below, says, and end it with “🤖 Generated with [Claude Code](https://claude.com/claude-code)” when an agent wrote it.
3. Mark it ready for review with the `ready for integrator` label, or a comment saying so if you can’t set labels (CONTRIBUTING.md).
4. Fix what the review reports on the same branch, with new commits.

**When a task’s prompt is wrong** (a file name, a function, a flag), follow the code, and say so in the pull request.

## Proofreading

Review your own change from one level above the one that made it: an engineer’s code gets a senior engineer’s review, and a senior engineer’s design gets a principal’s. **Apply the standards of the language and the platform, not generic ones**, which is what the sections below exist to supply. “Is this idiomatic?” isn’t a finding until it names the idiom, and “add a test” isn’t one until it names the behavior the test would pin.

Organize the critique on three criteria, in this order:
1. **Correctness.** Does it work, and does it do what the issue asked? **Is every factual claim sourced?** A claim with no link, no fixture and no measurement is hearsay, so check that each link resolves, not just that it’s there. Does it name something that means nothing outside the session that wrote it? Does it hold up at the sizes Postbox is built for: the 20,000 events `server/store.mjs` keeps in memory (`KEEP_EVENTS`), and a table over the 1,000 rows above which architecture/front-end.md plans to virtualize?
2. **Consistency.** With intent.md and architecture.md and its children, with the code around it, and with itself.
3. **Reasoning.** Can a reader get the intent and the behavior without a deep dive?

A comment like `// refuses here (see wave 2 prompt, step 4)` fails correctness: the prompt is rewritten every wave. Postbox’s comments point at what lasts: an issue number (`#126`), or a design section by its title (`designs/architecture/store.md, “The store”`), never by its number, since sections get renumbered. **The defect is a comment the reader can’t understand without following the link, not a comment that links.** Where a comment’s meaning rests on a line of code or a doc, link it with a GitHub permalink pinned to a commit and a line range (`/blob/<sha>/path#L10-L20`).

### Degenerate values are a defect until explained

**A suspiciously round, empty or uniform value is a finding about the harness until it’s shown to be a finding about Postbox.** Review stops on any of these and doesn’t go on until the value is explained in the artifact or fixed:

| Signal | What it usually hides |
|---|---|
| A count that’s exactly 0, or a run that found nothing | The thing was never exercised: no test file matched the glob, no spec matched the name given to `npx playwright test`, the scenario never reached the phase |
| `--pass-with-no-tests` passing, or a spec’s test that finished with no `expect` | Nothing ran: no spec changed, or a step returned before its assertions |
| “Accessibility (axe-core): no violations” on a scene that rendered blank | axe checked an empty frame. Headless Chrome once passed every app while the Claude desktop app’s pane showed them blank (architecture/sandbox.md, “Sandboxed pages that load nothing”) |
| A work ledger row with 0 lines, or a turn that cost $0.00 | The file tool’s result carried no `tool_use_result` (a subagent’s edit), or the turn’s last `result` was never read |
| Every agent in a report on the same model and effort | The runner’s default (`claude-haiku-5-5`, low) replaced the personas’ own, which is right for an integration pass and wrong for a measurement scenario |
| Screenshots that are identical across scenes or themes | The page never changed state, or the theme toggle never applied |
| A fixture with a field nobody has seen in a real stream | It was written by hand, not recorded |

**Three obligations, in order.** Say *why* the value is what it is, in the artifact and not only in a commit message. Then say whether it’s **sound for the claim being made**: a run with no agent turns is sound for a layout check and unsound for a streaming check. Then, if it isn’t sound, fix it rather than caveat it. A reader who quotes the headline won’t carry the caveat with it.

**A counter is not a readback.** Where the claim is that the *right* thing happened, the review asks what was read back and compared. A UAT report once said its agents ran at low effort while a `- models: persona` run kept each persona’s own: `run.json` recorded the runner’s flag, not what the agents were started with, and the report looked for an “Agents ran on” line the runner never writes (cdc3d4c). Both numbers were present; only reading back what ran told them apart.

**Say the degenerate case out loud where it will be read.** Put the fact that explains a suspicious number next to it, not three screens away.

**The same rule governs a green test run.**
- A test that passes against the mock adapter says the runtime’s plumbing works, not that a real backend does. A real backend is shown by a recorded fixture, and then by the end-to-end UAT.
- `npm test` runs `tests/*.test.mjs`. A file named anything else runs nowhere and exits 0, so check that the `tests` count in the summary went up by the number you added (540 as of v0.6.2).
- A claim that a change is clean names the command that proved it, and its exit code.

## What the gate enforces, and what it can’t

**How a pull request is reviewed** is in [review-guide.md](review-guide.md): the steps, the checks that caught real defects, and the review comment’s format. Read it before asking for review, as well as when reviewing.

`package.json`’s `check` script is the list of what a green gate covers, and it’s narrower than the tools’ names suggest. engineering-practices.md, “The gate”, gives the order; this table gives the reach.

| Rule | Checked by |
|---|---|
| Lint and formatting in `app/js`, `app/kit/kit.js`, `app/kit/check.js`, `app/kit/check-layout.js`, `app/kit/diagram.js`, `app/theme.js`, `server`, `shared`, `tools` and `tests` | Biome, with warnings as errors. `app/workbench.css` and `app/index.html` aren’t in its `includes` |
| No new nested ternary on a line a change adds (#685) | `tools/lint-ternary.mjs`, which runs Biome’s `style/noNestedTernary` on the changed files and at the base, and fails a copy of a hit but not a move (#752; architecture/code-quality.md, “How lint-ternary counts”, says how it tells them apart). The gap is accepted: deleting a hit in one file and adding the same text in another changed file passes, as a move. The rule isn’t on in `biome.json` yet, since `main` still has hits; those stay until they’re fixed. A real exception carries `lint-allow ternary: <reason>` on the line lint-ternary names or the line above; it takes no `lint-allow-file`, and a `biome-ignore` for the rule fails Biome as unused (#753). Like `lint-caps`, it compares with the merge base of HEAD with `origin/main` and `upstream/main`, whichever is newer, so a fork’s stale `origin/main` doesn’t blame a change for upstream’s code; nothing is fetched, and a failure names the base and suggests `git fetch` (#786) |
| No dead reference to a design section or a file, and no new comment over 100 words, or note of the file code moved from | `tools/lint-comments.mjs` (“Code comments”, below). Whether a comment is true is a review finding |
| The length of each file and function, with a ceiling for each file that was already past it | Biome, and `tools/lint-caps.mjs` for a ceiling raised in `biome.json` (architecture/code-size.md, “Module and function size”). Lowering a ceiling after a file shrinks is a review finding |
| Types in `shared/` and `server/` | `tsc -p jsconfig.json`. `app/js/`, `tools/` and `tests/` aren’t type-checked at all, and `noImplicitAny` is off, so an untyped parameter is silently `any` |
| No raw colors outside the token blocks | `lint-tokens`, in CSS and JavaScript |
| No `innerHTML` without a named source; no attribute or style names chosen at run time | `lint-dom` |
| American spelling in strings, comments and these docs; curly quotes in what people read in the app | `lint-copy` |
| Every color pair in both themes, and on the app stage | `check:contrast` |
| Unit tests, with no network and no processes | `node:test` with `tests/guard.mjs` (`npm test`) |
| The remote host’s programs as real processes: local child processes and Unix sockets only, never the network | `node:test` over `tests/integration/` (`npm run test:integration`), after `npm test` in `npm run check` |
| Line coverage of the pure modules (the 90% target in architecture/code-quality.md) | Nothing. `npm run test:coverage` reports it and fails on no threshold |
| Browser behavior | `npx playwright test`, normally and with `POSTBOX_STREAM_LAG=300`, in CI’s browser-specs jobs (late on a pull request, both on a batch’s, plain on `main`), not in `npm run check` |
| No axe violations in any demo scene | `tests/browser/demo-a11y.spec.mjs`, with the other specs in CI’s browser-specs jobs |
| Conventional Commits | `tools/lint-commits.mjs` on a pull request in CI; the local hook only after `npm run hooks` |
| The project lints before each commit | `.githooks/pre-commit`, only after `npm run hooks`; CI runs the same lints in `npm run check` either way |
| No private data in a push: tokens, home paths, emails | `.githooks/pre-push`, only after `npm run hooks`, on the commits not yet on `origin/main`; CI checks a pull request’s commits either way, but once they’re public |
| Real agents doing the right thing | The end-to-end UAT, which no CI job runs and which costs real usage |

**These stay review findings, because no checker expresses them:** the invariants and the failure table of anything concurrent or durable, and whether the table is complete; the trust boundary of a change; whether a class sweep found every sibling; a negative control that fails for the stated reason; a `catch` narrow enough to say what it handles; an error that tells a person what happened and what to do; a domain value given a union type instead of a `bool`; a switch that throws on the case it didn’t expect; a promise that’s awaited or handled; a child process with an `error` handler and a kill path; a branch on a structured field rather than on text; a lookup with `Object.hasOwn`; failing closed; a test that asserts a side effect didn’t happen; and a fixture that was recorded. Each is a judgment about a piece of code, not a pattern a linter can match.

### Running the gate

**Verify a change with `npm run check`, not with the commands it runs.** Its exit code is the one a claim of “clean” cites. Run one phase (`npm run lint`, `npm run typecheck`, `node --test --import ./tests/guard.mjs tests/store.test.mjs`) only to iterate on one failure, then run the whole gate again before you call the change done. A change you can see in the UI also passes `npx playwright test`, normally and with `POSTBOX_STREAM_LAG=300` (`npx playwright test <name>` to run some), and adds or extends a spec in `tests/browser/`.

**Turn the hooks on when you set up a clone or a worktree.** Run `npm run hooks` first. It sets `core.hooksPath` to `.githooks` in the clone’s git config, which its worktrees share, so a commit checks its message (`commit-msg`) and runs `npm run lint:project` (`pre-commit`, several seconds), and a push checks its commits for private data (`pre-push`, #2569). It says so in one line, and first names what git stops running: a hook of your own in the clone’s `.git/hooks` (not git’s `.sample` files), or the other `core.hooksPath` it replaces, so you can move what you still need into `.githooks` (#787). A lint that fails stops the commit and names itself, from its last line `lint-<name>: <n> problem(s)`, so it’s fixed before CI fails on it (#508). The lints read the working tree, not what’s staged: an unstaged file a lint rejects stops an unrelated commit, and a staged one already fixed on disk goes through, for CI to catch. A merge and a rebase don’t run `pre-commit`. Only the person skips the hooks, with `git commit --no-verify`, and only in an emergency; CI still runs every lint. An agent never does: a failing hook means fix it and commit again.

**Heavy suites take turns on one machine.** `npm run test:integration`, `npm run test:process` and every Playwright run first take the machine’s heavy-suite slot (`tools/heavy-lock.mjs`), one unless `POSTBOX_HEAVY_SLOTS` says otherwise, and wait with “Waiting for a heavy-suite slot” while it’s in use, and the run that has waited longest goes next; the line says how many are ahead. With every worktree’s suites at once, the load average reached 90 to 150 on 18 cores and failed tests no change had touched. engineering-practices.md, “How `npm run check` runs”, says how a slot is held and freed.

**The person’s computer comes first.** Sessions and agents share it with the person, who is using it too. On 17 December 2026 its screen went out at 22:26 with three heavy browser runs going at once, about 25 test browsers. On 18 December it froze at 9:19 as the person unlocked it, with one run of three workers cycling browsers through specs that keep the page busy on purpose, and a page of 27 MB animated GIFs open, and had to be forced off. A test browser draws through the window server even when headless, so the screen pays for it. So, on a person’s computer:
- **Full browser passes run on CI,** and a UAT room runs its own on its hosts. Locally, run only the specs a change touches, and the neighbors its area needs before a push.
- **Playwright runs two workers** unless `POSTBOX_WORKERS` says otherwise, and one run at a time on the machine (the heavy-suite slot). Don’t raise either to go faster: push and read CI instead.
- **Specs that load the CPU or the screen on purpose** (a busy main thread, slow pictures, layout under load) run on CI or a host, not here. Prove them there, and say so in the pull request.
- **Waiting for another run** is the slot’s job. A loop of your own waits on `pgrep -f "bin/playwrigh[t] test"`: the bracket keeps it from matching its own shell, as `"playwright test"` does, and two such loops then wait on each other forever.
- **Large media stays off the person’s screen.** Measure a recording’s frames with `ffprobe` or `ffmpeg`; don’t open a page of large animations in a browser to look at it.
- **No more than one** `npm ci` or `npm run check` at a time from one session, and check the load (`uptime`) before you start something heavy: past the number of cores, wait.

**Sign off with `tools/signoff.mjs`, not a script of your own** (#845). In sprint 3, each author’s and reviewer’s own scripts failed quietly: a sign-off posted over a `git merge-tree` conflict, a spec list passed as one shell word ran no tests, and a wait that printed nothing for 15 minutes had its turn stopped. `node tools/signoff.mjs <pr>` runs four steps and prints a line as each ends. A failed step doesn’t stop the ones after it, so one run reports every problem:

1. **The head is pushed:** the local HEAD is the pull request’s head on GitHub.
2. **Biome at each commit** from the merge base to HEAD, on the files that commit changes, with that commit’s `biome.json`, in a temporary worktree. A commit that fails is red even when a later one fixes it, since each commit is reviewed and reverted alone. Merge commits are skipped: against their first parent they change every file the base brought in, checked by today’s Biome against an old `biome.json`, so a Biome upgrade on `main` would mark an old merge red.
3. **The merged tree:** `git merge-tree --write-tree` (git 2.38 or later) with the base fetched from the pull request’s base repository, then Biome and `npm run lint:project` on the merge.
4. **GitHub’s checks:** `tools/signoff-checks.mjs`, every check `main`’s rules require, CodeQL included. `gh pr checks` exits 0 with CodeQL missing altogether, so it reads the required names from the branch’s live rules: each `required_status_checks` context, and each `code_scanning` tool, which must have a check run of its own name. A required name with no run fails, as does any check run that failed, required or not. While any run is still going, a missing name may be a job waiting on others, so it counts as not started yet.

- **The browser passes are CI’s.** The sign-off runs no `npx playwright test`. The required check “Demo in Chrome, with accessibility checks” passes only when every shard passed (`.github/workflows/check.yml`, job `end-to-end`): the late pass on a pull request, and both on a batch’s, so step 4 reads it there; the plain pass runs on `main` too, before a release. What CI doesn’t hold is a head merged with current `main`, since `main`’s rules don’t require a head to be up to date: step 3 checks that. With no local gate, it needs no particular Node: CI’s checks ran on CI’s Node.
- **The base.** Before the steps, it reads the pull request and fetches its base branch once, from the pull request’s base repository, by the URL GitHub gives for the pull request. Steps 2 and 3 both use that `FETCH_HEAD`, never a remote-tracking ref: one goes stale in a single-branch clone or one with a narrowed refspec, and a fork’s `origin` is the fork. A fetch that fails fails both steps, each saying why, and it never waits on a credential prompt (`GIT_TERMINAL_PROMPT=0`). The project lints that compare with a base take that fetched commit too (`BASE_SHA`, `tools/merge-base.mjs`).
- **It talks while it waits:** every command it runs prints a line at least once a minute. A `gh` read can’t print while it waits, so each gives up after two minutes (`GH_TIMEOUT_MS`).
- **A signal cleans up.** Ctrl-C, a kill or a closed terminal during steps 2 and 3 passes on to the command running then, and nothing more starts. The temporary worktree is removed (`git worktree remove --force` on its folder alone, never a prune of your other worktrees), and the script exits with the signal’s code.
- **It exits** 0 when every step passed, else with the first failed step’s number (1 to 4), or 64 for a command line it can’t use. It ends with one line to quote in a hand-back: `signoff #845 head=1a2b3c4d load=3.5/18 passed=4 failed=0 -> PASS`. It only reads from GitHub: it never labels, comments or pushes.

**Install the way CI does.** CI runs Node 22 and `npm ci --ignore-scripts`, so the optional packages never download their models or binaries. A result from a machine with `kokoro-js` installed, and CI without it, are two different environments, and a change that touches that path says which one it ran in.

**Use only your own ports and your own data.** Start a server with `--port` and `--data` of your own; a spec’s `startPostbox()` picks a free port and a temp folder for it. Never touch the preview on 4173, another tool’s server on 4320, or the person’s data: `~/.postbox`, which every run without `--data` shares, and a clone’s `data/`. Postbox refuses to start on a folder another Postbox is using, but `--fresh` without `--data` would still empty the person’s store. A spec or tool that talked to a server it didn’t start reports on someone else’s Postbox.

**Stop what you start, by its process ID, and check it’s gone.** A command that starts something in the background (a load generator, a server, a watcher) keeps each one’s ID (`yes > /dev/null & pids+=($!)`), stops those (`kill "${pids[@]}"`), and checks nothing is left (`pgrep -x yes` prints nothing) before it reports. Never stop them by job number (`kill %1`): what a job number means depends on the shell and its job control, and a miss is silent. On November 6, 2026 a loop that loaded the CPU to reproduce a flaky test (#867) ran `(yes & yes & yes & yes & sleep 3; kill %1 %2 %3 %4) &` in zsh, 20 times. One of each four ran on, 20 in all, for a day and a half on 17 of 18 cores until the person noticed. In zsh, `(sleep 302 & sleep 303 & sleep 1; kill %1 %2) &` still leaves `sleep 303` running, with no error. Stop only what you started: never `pkill` or `killall` by name, which ends other sessions’ processes too.

**The screenshot tools and the end-to-end UAT belong to the reviewing session** (`tools/shoot-app.mjs`, `tools/shoot-uat.mjs`, `tools/uat-run.mjs`). It runs them on the merged UI, and the end-to-end UAT only with the owner’s go-ahead, as “Rules for every session” says. Only the UAT doc screenshots are committed (“Screenshots”, below).

**A check that passes needs a negative control before it counts.**
- A type check that reports nothing on a new file under `app/js/` checked nothing: that folder isn’t in `jsconfig.json`’s `include`.
- A new lint rule in `tools/lint-*.mjs` comes with a case in `tests/lint.test.mjs` that it flags.
- A new browser spec or test for a bug is shown failing on the old code, when you can.

### Screenshots

The demo’s screenshots are generated and not committed: a refresh adds a full new copy of every image to history, and the 62 MB it had reached made every clone slower.
- **To see the current ones,** open the `screenshots` artifact of the latest `check` run on `main` (kept 5 days), or run `node tools/shoot-app.mjs` and read `screenshots/latest/app/`. CI takes them only on `main`: a pull request uploads none.
- **What is tracked:** the images a doc embeds. `tests/uat/screenshots/` is the UAT docs’ set, and `tools/shoot-uat.mjs` refreshes it, in the reviewing session’s commit. Under `screenshots/`, only the README’s pictures in `screenshots/readme/` are tracked; `.gitignore` holds the rest.
- **The README’s pictures** show what Postbox does, in the light theme, from the showcase’s replays of real recorded sessions (`tools/demo/showcase/`, whose README says how each was recorded, with which harness and model, and what it cost). `node tools/readme-gif.mjs --out <folder>` records three GIFs, one idea each (`ask`, `team`, `outcome`), and the two stills: it starts its own Postbox on a port and a temporary data folder of its own, plays the replays on the demo’s mock, and films the page with `tools/readme-film.mjs`. Each GIF is the full 1920 × 1080 window at 25 frames a second, with its caption in a band below the window, never over it, and a progress bar along the bottom (decided 17 December 2026). They’re too big for the repository, so they’re published in [a gist](https://gist.github.com/HJeon139/952d2cc0f39201a26b6244726ac6c990) and the README links their raw files at one commit of it, so a retake changes the links in a pull request; only the stills are in `screenshots/readme/`. The stills, `module-graph.png` and `capacity-plan.png`, are the `deps` and `capacity` replays’ v2 apps, cropped to the app. Retake them when the UI they show changes, and look at the frames before you commit: no real paths of your computer, nothing private, and text legible at the README’s width.
- **Nothing private in a picture** (#2569). A picture can’t be searched once it’s committed, so a tool whose pictures get published checks the page’s text while it’s on screen, and saves nothing if a token, an email or a home path shows: `nothingPrivate(page)` for a still, `watchPage(page)` while it films (`tools/page-privacy.mjs`). The README’s recorder does both, with the names of whoever runs it (`whileWatched`, `ownNames`). Record a replay, or a room of real agents made for the picture: a fresh folder and data folder, the fixture person, and no way to reach GitHub. Never record a room of real work. Still look at each picture yourself, for what neither check can see (architecture/code-quality.md, “The privacy checks”).
- **A doc that embeds a new image** gets an exception in `.gitignore` in the same change. A reviewing session doesn’t commit regenerated folders.

## JavaScript

Postbox is plain ES modules (`.mjs`), with JSDoc types, no build step and no framework (architecture/front-end.md, “The front end”). engineering-practices.md, “Node” and “TypeScript”, already covers imports, dependencies, spawning, timers, atomic writes, bounds, `any` and `Object.hasOwn`.

### Errors

**An error that can reach a person says what happened and what to do next** (intent.md, “Writing”). “Claude Code isn’t installed, or isn’t on the PATH. Install it, or set POSTBOX_CLAUDE_BIN.” is the model. A failed turn that says only “hit an error” can’t be fixed by anyone (#61). An HTTP error goes through `httpError(status, message)` in `server/runtime.mjs`, so the status and the sentence travel together.

**Keep the reason when you wrap.** `new Error(`Couldn’t read the snapshot at ${path}: ${e.message}`)` keeps it in the text, as `server/store.mjs` does. Where the original’s stack matters too, pass it as `{ cause: e }` ([`Error.cause`][mdn-error-cause]).

**Branch on `e.code`, never on the message.** Node’s system errors carry a stable `code` ([Node errors][node-errors]). `if (e.code !== 'ENOENT') throw …` in `store.mjs` survives a wording change; a match on `e.message` doesn’t.

**An empty `catch {}` is a decision, and its line says so.** There are about thirty in the repo, and each is defensible only where failure is the expected answer: `localStorage` unavailable, an optional file missing, a best-effort cleanup. Catching everything to make an error disappear is the swallowed reason engineering-practices.md forbids. When you can name the expected error, check for it and rethrow the rest.

**A library function throws; only an entry point calls `process.exit`.** The entry points are `bin/postbox.mjs` (the `postbox` command, which `node server/index.mjs` hands its flags to) and the scripts in `tools/`. An exit code is a process-level decision, and a module that makes it can’t be tested.

**Give a shape a type.** When data has a known shape (an event, a block, a persona, a ledger entry), describe it with a `@typedef`, as `server/adapters/process-group.mjs` does for `Proc`, rather than passing `object` and probing it with `?.` in every caller.

### Types that refuse the wrong call

**A domain value gets a union of strings, not a `bool` or a bare `string`.** `state: 'think' | 'gen' | 'tool'` in JSDoc is checked; a `busy` flag plus a `thinking` flag is two booleans that can disagree. A boolean that really is the argument goes in an options object (`{ keep: true }`), so the call site reads.

**JavaScript has no exhaustiveness check, so a dispatch over a union ends in a throw.** A `switch` over block types, permission modes or ledger entry kinds closes with `default: throw new Error(`Unhandled ${value}`)`, not a silent fallthrough. A test that walks the list (the catalog’s block types, `EFFORT_LEVELS`, `PERMISSION_MODES`) pins that every one is handled, so adding a member forces a decision.

**Treat what an agent or app sends as `unknown` until it’s narrowed** (engineering-practices.md, “TypeScript”). The catalog validates blocks at the MCP boundary, so code past it can trust their shape; code before it can’t.

### Mutable state

**`shared/` is pure, and `shared/state.mjs` is the reducer both sides run.** The browser and the server apply the same events with it, so it reads no clock, no randomness and nothing from Node or the DOM. A timestamp or an id comes in on the event. Nothing in `shared/` imports `node:` today; keep it that way, since the browser loads those files as they are.

**Observe writes into reducer state.** Use the write helpers in `shared/state-writes.mjs` when changing a record or list already in the state, including nested values and deletes. Their observer records the original slot for a snapshot that is still writing. A fresh local record can be constructed directly before it is published into the state. A top-level key can be assigned directly because the snapshot copies the top level at its cut. To remove an entry from a list, write a replacement list through its containing slot. See “Snapshots” in [the store design](architecture/store.md).

**A function either returns a new value or changes its argument, and its name says which.**

**Module state is process state.** engineering-practices.md covers the side that loses data on a restart (#18, #24). The other side is tests: a cached client or a module-level list makes two tests order-dependent. Pass the dependency in, as the `Store`, the `Runtime` and the adapters already take their spawn, fork, clock and folders.

### Lint and type-check exceptions

**Never silence a check to make the gate pass.** A failing check is a finding about the code, and the only answers are to fix the code or to argue in review that the rule is wrong, never to lower the bar in the change that tripped it. These are the same violation, and all of them are refused:
- A `biome-ignore` without a reason, or added to get past a failure rather than to record a decision.
- A `@ts-ignore` or `@ts-expect-error`. There are none in the repo; a boundary that needs a cast casts once, with a comment.
- A `lint-allow` or `lint-allow-file` without a reason. The tools require one, so an empty reason means the reason is being dodged. `lint-ternary` takes only the line-level `lint-allow ternary: <reason>` (#753).
- Turning a rule off in `biome.json`, or loosening `jsconfig.json`, in the same change that tripped it.
- Removing a path from Biome’s `includes` or `jsconfig.json`’s `include`, or adding one to an exclude, so the file stops being read.
- Raising a file’s ceiling in `biome.json`’s overrides, or adding one over the default, including for a new module that holds moved code (architecture/code-size.md, “Module and function size”). `tools/lint-caps.mjs` fails both.

**A real exception is narrow and says why.** `shared/urls.mjs` is the model: `// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters in a URL are exactly what this rejects`. It names the rule, sits on the one line, and tells the next reader whether it still applies. A rule turned off project-wide goes in `biome.json` with the reason in the commit (engineering-practices.md, “Biome”).

### Modules

**One concern per module, small enough to read in one sitting** (architecture/front-end.md, “The front end”). Biome fails a file or function past its default length. Files already past it, such as `server/runtime.mjs` and `app/js/thread.mjs`, have a ceiling at their size on 23 October 2026, so they can shrink and can’t grow (architecture/code-size.md, “Module and function size”). A change that adds a concern to one of them moves it into its own module, and a change that shrinks one lowers its ceiling to the new size.

**A circular import means a missing module.** The shared value belongs in a third module that neither imports back, which is usually `shared/`. Biome’s `noImportCycles` fails a new one, and `tests/import-cycles-scc.test.mjs` holds the cycles still there (#312) to its recorded list, which only shrinks. Only static imports count as edges (`tools/import-cycles.mjs`): a dynamic `import()` loads its module only when its line runs, once the module running it has loaded with all it imports statically, so it can’t cause the load-order bug a cycle can, a value used before it’s set.

**Each test file is named for what it tests**: `tests/store.test.mjs` for `server/store.mjs`, so a reader finds a module’s tests on the first guess. When a module’s test file is at its length ceiling, new tests go in `tests/<module>-<concern>.test.mjs`, such as `tests/runtime-topics.test.mjs`, so a search for `runtime` still finds them (architecture/code-size.md, “Module and function size”). Every test file ends in `.test.mjs`, or `npm test` never runs it.

**`app/kit/vendor/` is never edited.** Mermaid, KaTeX and D3 are vendored with their licenses. A fix to one is an upgrade of the whole file.

## Async in Node and the browser

**Never block the event loop** ([Node’s guide][node-event-loop]). The server streams every agent’s reply through one loop, so a synchronous read of a big file, or a long computation, stalls every conversation at once. That’s why the store appends and snapshots asynchronously (architecture/store.md, “The store”).
- Bounded work that waits on I/O: use the `node:fs/promises` and `async` forms.
- A synchronous call is a deliberate exception and says why. The ledger reads a file synchronously the moment a tool call’s input is known, to win the race with the tool (architecture/work-ledger.md, “The work ledger”).
- Heavy or native work runs in its own process. Kokoro runs in a child process, never in the server (engineering-practices.md, “Narration”).

**Every promise is awaited, returned or handled.** Since Node 15, an unhandled rejection is raised as an uncaught exception and ends the process ([`--unhandled-rejections`][node-unhandled]). A fire-and-forget call gets a `.catch` that reports what failed. The timeout that rejected after the race was won (`tools/cdp.mjs`, d11c333) is the shape to look for.

**Every wait has a bound and a way out.** A fetch, a child process and a poll each carry an `AbortSignal` or a timer, and the timer is cleared or `unref()`’d. A turn honors `ctx.signal`, which Stop aborts. `AbortSignal.timeout(ms)` gives a fetch both at once ([MDN][mdn-abort-timeout]).

**Stop reaches the whole process group, and it’s been measured.** A CLI turn starts in its own process group (`detached: true`). Stop sends SIGINT to the group, then SIGKILL after `GRACE_MS`. Claude Code runs each Bash call in a session of its own, so its tool shells aren’t in that group, and `server/adapters/process-group.mjs` records with `ps` what each signal does to them (#126, #164). A change to Stop starts from that recording, not from what signals are supposed to do.

**A child process has three ways to end, and code handles all of them:** `error` (it never started), `exit` (it ended; its output may still be arriving) and `close` (its output is done). A turn ends on `close`, and a stopped turn on `exit` too, since a background job can hold the output open after its CLI is gone (`server/adapters/claude-code.mjs`, #126).

**In the browser, batch to the frame.** A streaming reply re-renders its Markdown once per animation frame, not once per text event, and only what follows the blocks it has closed (#850). A live update resumes from the last sequence number it saw, so a reconnect loses and repeats nothing (architecture/store.md, “The store”).

## Agent backends

engineering-practices.md, “Building on Claude Code”, holds the rules for credentials, explicit settings, recorded streams, surfacing what the harness decides, and the agent guide. These add what a review checks across every backend.

**Everything that shapes a turn is passed in one place.** `server/adapters/setup.mjs` builds the setting sources, output style, denied tools, MCP config, model and effort. An adapter that adds a flag of its own beside it is a second place to keep in step, and the two will drift.

**Read what an adapter can do, not its name.** An adapter declares `capabilities` (`fork`, `permissions`, `models`, `tools`, `isolation`; see `server/adapters/adapter.mjs`, #117), and the runtime and the UI read those. An `if (adapter.name === 'kiro-cli')` is a capability nobody declared.

**A fixture is a real turn, with local paths removed, and it’s never edited to make a test pass.** `POSTBOX_CLAUDE_RECORD=<folder>` saves each turn’s raw stream; `POSTBOX_CODEX_RECORD` does the same for Codex. When the CLI changes shape, record a new fixture and say which version it came from, as `process-group.mjs` names claude 2.1.296. A hand-written line in a fixture is a guess wearing a recording’s name.

**Branch on structured fields.** A stream gives `type`, `subtype`, `permission_denials`, `tool_use_result`, `task_notification` and exit codes. Where it gives only text (a failed command’s result starts “Exit code N”), the parse is pinned by a recorded fixture, so a change in the text fails a test instead of a turn.

**Wait for the terminal event, and name it.** A turn isn’t over at the first `result`: a background command’s `task_notification` can arrive after it (architecture/work-ledger.md, “The work ledger”). Code that decides a turn is done names the events that end it and treats an unexpected one as a stop, not a retry.

**A real turn confirms what the docs promise.** The output-style override, the denied publishing tools and a turned-off MCP server were each confirmed by reading a real `init` event (architecture/adapters.md, “Real agents”). A change to what reaches a turn is confirmed the same way, and the pull request says what the `init` showed.

## Security

Postbox runs on your computer, as you, for one person, and function comes first (intent.md, “Function first”). Its safety rests on a few boundaries that cost agents and their apps no function, and a change that touches one of them is reviewed as a security change. A new boundary, or a tighter one, that costs function needs a real risk, seen or measured: refusing an app what its agent’s own tools allow only makes the agent relay the data. An app isn’t its agent, though: it runs with no turn and no harness judging it, so it is to get only what its agent grants it, within that agent’s tools (planned, #1610: today every agent’s apps hold `net.fetch`), and never what a dashboard doesn’t need (credential locations, cloud metadata, another Postbox). Before any change to what Postbox listens on, who it answers, or what a page may load, read architecture/security-boundaries.md, “Writes need the page’s token”, and architecture/sandbox.md, “Sandboxed pages that load nothing”, and their “Revisit when” lines.

**It answers this computer alone.** The server listens on 127.0.0.1, refuses a `Host` other than `127.0.0.1:<port>` or `localhost:<port>` (DNS rebinding) and a cross-site `Origin`, and every write needs the page’s token, compared in constant time (#74). `!` commands also refuse unless Postbox listens on loopback and the request came from this computer (#67). A change to the listen address is a change to all of these.

**Agent content is data.** It reaches the DOM as text through `h()`, and as HTML only from `renderMarkdown()` wrapped in `trusted()` (engineering-practices.md, “The DOM”). Agent apps run only in a page sandboxed by its `Content-Security-Policy` header ([CSP `sandbox`][mdn-csp-sandbox]), loading nothing from a URL itself, and the bridge answers only frames whose origin is `'null'`. What an app needs from the network, and planned (#1610) from the disk, Postbox’s server gets for it (architecture/security-boundaries.md, “What leaves through net.fetch” and “What an app reads from disk”). Never `eval` or `new Function` agent text anywhere else.

**Every input is untrusted, including one from an agent’s own tool call.** Validate at the boundary and refuse rather than normalize, because normalizing approves one string and acts on another. `shared/urls.mjs` rejects a URL with control characters instead of stripping them. A file path is resolved with the native realpath (`fs.promises.realpath` or `realpathSync.native`) and refused if it lands outside the folder it belongs to. JavaScript’s own `realpathSync` and callback `fs.realpath` read a link target’s `..` lexically, so a link through another link can lead outside while they say inside, or never return (#1215).

**Spawn with an argument array, never a shell string** ([child_process][node-child-process]). Git runs with `GIT_OPTIONAL_LOCKS=0` and is only ever read. The one place a shell is the point is a `!` command, which runs your own text, as you, behind the checks above.

**No secret in code, in a log, in a fixture or in a commit.** Postbox never handles an API key. A fixture has its local paths removed, and `data/`, `uat-runs/`, `.env` and `screenshots/` (but for the README’s picture) stay out of git (`.gitignore`).

**Use `node:crypto` and nothing hand-rolled:** `randomBytes` for a token, `timingSafeEqual` to compare one, `createHash('sha256')` for a cache key.

**Count in integers.** Line counts, byte counts and sequence numbers are integers. Cost is the one float that’s summed. `total_cost_usd` is a running total for the process, so a turn’s spend is its last result’s, summed over the processes the turn ran, and it’s rounded only for display.

**Temporary files go where they’re cleaned up.** A test makes its folder with `mkdtemp(join(tmpdir(), 'pb-…'))` and removes it. A tool writes to an ignored folder (`screenshots/latest/`, `uat-runs/`, `check-logs/`), never into the tree.

## Tests

engineering-practices.md, “Tests”, covers speed, recorded fixtures, a failing test for each bug, UAT docs and new UAT checks. These are what a review checks inside a test.

**One behavior per test, named as a sentence.** `'a torn last line from a crash is dropped, and earlier events survive'` says what broke when it fails; `'load'` doesn’t.

**`assert.throws` and `assert.rejects` name what they expect** ([node:assert][node-assert]). Pass a regular expression for the message, or an object with `code` or `message`. A bare `assert.throws(fn)` passes on a typo in the code under test.

**Assert the side effect that must not happen, not only the error.** A test that a `!` command is refused off loopback can pass because the request failed earlier, on a missing token. The fake spawn records its calls, and asserting it was never called is what tells “refused” from “never got there”.

**Inject; don’t reach for process state.** Adapters take fake `spawn` and `fork`, the runtime takes a `now`, and the server takes its home and data folders. `tests/guard.mjs` fails any test that touches the network or starts a process, so a test that needs one is a test that should have taken a fake. The exception is `tests/integration/`, the host programs’ own process groups, signals and sockets, which only real processes test; it runs without the guard, and never touches the network.

**A fake is driven by a recording, and stays small.** Postbox fakes the process and the HTTP layer (`tests/fake-http.mjs`) rather than mocking its own modules. A hand-written fake keeps passing after the real interface changes, so the bytes it plays back come from a recorded fixture, which is what ties it to the real thing.

**Share setup; keep each action and its assertions inline.** A failing test should be readable without chasing three helpers, and logic moved into a shared helper is itself untested.

**A test’s temp folder is removed when its file’s process exits.** `tempDir` in `tests/temp-dirs.mjs` (#797) removed its folders in node:test’s top-level `after`, which a top-level throw or a `process.exit()` skips, and which ran before a file’s own `after` could stop what still wrote there; a `process.on('exit')` handler runs after both, so it removes them there instead (#921). A signal’s default action skips `exit` too, so the gate’s sweep of its run folders still backs it up.

**Use `node:test` and `node:assert/strict`, and nothing else.** No test framework is a dependency, and `--experimental-test-coverage` is Node’s own ([node:test][node-test]).

**Add a test when the task covers it.** A new behavior, check or test matrix the issue didn’t ask for is added scope, and needs evidence and intent first (“Rules for every session”, its “Scope”).

## What ships is what to optimize for

Postbox ships as the npm package that `files` in package.json lists: the `postbox` command runs `bin/postbox.mjs` (`npm start` in a clone), and whatever that loads is the product. **A convenience that exists for a test or for the demo must not change what a real run does.**

Ask two questions of any test-only affordance:
1. **Does it ship?** A command-line flag, an environment variable and a default all ship. A fake under `tests/`, a dev dependency and a fixture don’t. `--demo`, `POSTBOX_BACKENDS=mock` and `POSTBOX_CLAUDE_RECORD` all ship.
2. **If it ships, what does a mistake do?** The answer that matters isn’t “the test passes” but “Postbox comes up wrong and says nothing”. The demo’s routes answer only when `demo` is set, and the server prints its backends at startup, so a run that came up on the mock says so. `POSTBOX_CLAUDE_RECORD` left set writes every turn’s stream, with your prompts, into a folder; that’s why it’s an opt-in that names its folder.

**The same rule holds for the gate.** CI runs the same `npm run check` you do. A rule worth failing locally fails in CI, and one that isn’t worth that is removed, not made local-only.

## Design habits

Each habit comes from a defect that cost a fix in Postbox or in an earlier service. They’re platform habits, not language rules.

1. **No speculative surface.** Don’t add a block field, an event field, an MCP tool parameter or a persona option that nothing reads yet. Whatever an agent can send gets validated and limited, and a field “for later” is something to validate now and migrate later. Add it when the feature lands.
2. **Fail loud over silent defaults.** A fallback that hides missing wiring turns a configuration bug into wrong behavior nobody sees. Postbox once let your own `effortLevel` and output style decide every agent turn (#57, #60); now both are always passed. Personas from before the `agents.outside` option existed are denied it, not granted it.
3. **Know whose settings you’re reading.** Anything that depends on the person’s setup (their Claude Code settings, MCP servers, global CLAUDE.md, home folder) is read on purpose, in one place, and a persona can opt out of it (Isolated). Tests never read the real one.
4. **Walk the whole chain in a new environment, and claim only the level of evidence you tested.** Receiver evidence has three levels: the protocol accepted the field, the model-facing artifact recorded it (for a fork, count the parent history the backend references), and the model behaved as told. A fake server accepting a payload shows the first only; #584 shows the second, and Markdown obedience stays unverified. For a new backend, a new browser or a new listen address, trace the turn, the permissions, the stream and the rendering end to end before saying it works. Headless Chrome passed every sandboxed app while the desktop app’s pane refused them all (architecture/sandbox.md, “Sandboxed pages that load nothing”).
5. **A test asserts what its name claims.** A test named for order asserts order. Every contract that lands (a limit, an MCP tool, a setting passed to a turn, a catalog block) lands with the test that pins it, as the test that fails when a limit is missing from the guide does.
6. **Check a dependency’s behavior before relying on it.** Read the documentation, the harness’s published type definitions (Claude Code’s are `sdk.d.ts` in Anthropic’s Agent SDK package on npm, which Postbox doesn’t install), or a real turn, and use the mechanism it gives. `noImplicitAny` is off, so `tsc` won’t tell you a call matches.
7. **Publish whole or not at all, and refuse on ambiguity.** Never expose a partial file, record or message: write a draft, sync it, then publish it with an atomic step (a rename, a hard link; [`fs.rename`][node-fs-rename], [`fs.link`][node-fs-link], [`filehandle.sync`][node-fs-sync]). Never reclaim, delete or overwrite on a guess, an age or an empty file; refuse and say why. The data-folder lock failed review three times in 1a for creating a file and filling it afterwards, and for reclaiming a mutex by age; text sliced by code units splits a surrogate pair ([MDN][mdn-string-utf16]) (`designs/508/storage-design.md`, “The data-folder lock”).
8. **One failure policy.** Every failure that applies enters the same policy, and the test covers every entry point and the shared outcome. The policy need not restore state: 1a deliberately leaves optimistic memory in place and closes the store to commits, and a snapshot failure has its own policy. Fixing the commit failure left the flush failure open in the same file, because there were two ways to fail and no test that both reached the policy. One funnel alone does not prove every entry reaches it.
9. **A check that can fail, for the stated reason.** A validator or conformance check (a no-output detector, a lint rule) is shown rejecting the input it should reject. A regression spec is shown failing on the baseline code with the test harness in place, on the assertion it names; an import error, a missing helper or an arbitrary red file does not count. A characterization test that records today’s behavior may pass on both versions, is named so, and does not assert a model’s wording. Stateful code gets the failure cases and interleavings its invariants imply, forced by a latch at the operation boundary rather than a sleep that assumes the writer got there. An ordinary assertion does not need a second test.
10. **Fix a defect you find, within the scope rule.** A bug in your own change is always yours. A defect you find in files you own, with evidence, is cheapest to fix in the session that found it. One outside them, or one that adds scope, is filed as an issue that carries its evidence, never left unsaid (“Rules for every session”, its “Scope”). “That was already broken” identifies a defect and leaves it there.
11. **Nothing waits on the person unless only they can decide it.** A new card, confirm, warning, notice or limit that stops an agent or asks for the person’s attention needs evidence of a decision only they can make, and a reason the harness’s own check isn’t enough (intent.md, principle 8). A card that repeats what they already allowed, or a check against a risk no one has seen, is tedium: show what the agent did instead, where the person can see it. Postbox’s own write cards in auto were removed for this on 7 November 2026, after about 258 cards and confirms in one day ([#852](https://github.com/HJeon139/postbox/issues/852)).
12. **No unactionable alarms.** “Needs you”, a blocking notification, a focus move and a button that only acknowledges are each a claim that the person must act. Make none for something they can’t act on: a tool call the agent can retry or work around (a refusal, a failure), a change an agent already made, or a step Postbox already took. Show it where it happened, as a step, a card or a note that asks nothing. A notice about something that changed appears when it changes, never on the click that was meant for something else, and never where it moves a button under the pointer or takes focus. Two cases taught this on 10 November 2026: a refused call pulsed “needs you” until the person pressed Leave it, and a block an agent updated cost a click that only revealed a notice saying it had changed.
13. **Function first.** A measure that takes function from agents or their apps, a refusal, a limit or a consent step, needs a real risk the agent’s harness doesn’t already carry, and says what it protects against. New app access follows the grant its agent sets, within that agent’s own tools, with no click from you (planned, #1610: today every agent’s apps hold `net.fetch`); an approval whose only effect is a click is left out, and a confirm before something destructive or costly stays (intent.md, “Function first”). Designs for agent integrations keep reaching for an approval step; review declines one that buys little security.
14. **Nothing moves unless the person asked.** The scroll position, the focus, the thread or page on screen, and what’s open (a panel, a menu, a view, a comment box) change only for a click or key press of the person’s, and only as far as showing what they asked for needs. Clicking a message scrolls to it and focuses it; clicking a thread switches to it; neither closes something else they had open where both fit. What arrives by itself (a message, a revision, a comment, an agent joining, a reconnect) is drawn without moving what they read, type in, have selected or point at. This matters most in a review, while they read or comment. Following the end of a conversation is something they chose by being there, and it stops when they scroll away. The view leaves a place by itself only when that place is gone, such as a deleted conversation. One case doesn’t meet this yet: the page loading itself after an upgrade, over a review someone is reading ([#2872](https://github.com/HJeon139/postbox/issues/2872)). The owner set this on 28 December 2026, after going to what needs you closed the thread and the left panel they had open ([#2871](https://github.com/HJeon139/postbox/issues/2871)).

## Progress in living documents

Several of Postbox’s documents answer “where are we?”: architecture/code-quality.md’s “Where it stands”, intent.md’s “Quality bar”, and each UAT report’s coverage table. They answer it in prose, in tables and in diagrams, and a mark on one surface but not the others makes the document disagree with itself.

1. **Never mark done what doesn’t exist.** Check first: the pull request is merged, the command exits 0, the screenshot is committed. A reader trusts a mark over a sentence.
2. **Update the diagram in the same edit as the prose.** A Mermaid diagram is part of the document.
3. **Mark a diagram without redrawing it.** Use `classDef` and `class`, and leave every node, label and edge as the design drew them.
4. **One way of marking per document, with the meaning in words.** A colored node still says “merged” without its color (intent.md, principle 5).
5. **A progress mark isn’t a result.** “Built” and “measured” are different claims. Where a document records outcomes (a UAT report, a decision), that stays the only place they’re recorded.

State partial progress as partial: one of three pull requests merged isn’t a wave merged.

## Draw the relationship; don’t describe it

**A finding that reports a relationship draws it.** A relationship is what a single number isn’t:

| Shape | The figure that carries it |
|---|---|
| A flow between parts: a request, a turn, a stream | A Mermaid `sequenceDiagram` or `flowchart`, as architecture/security-boundaries.md and architecture/work-ledger.md do for the page token and the ledger |
| A quantity against a scale: render time against thread length, defects found against run length | The measure against the scale, with log axes where the claim is separation |
| A threshold: diagram text under 10 px, contrast under 4.5:1 | The measured values with the threshold as a line |
| A comparison across more than about three cells: backends, scenarios, runs | Grouped bars or small multiples |

A single number, a pass or a fail, and a two-row comparison don’t get a figure. Neither does an invariant: a figure of a flat line invites a reader to look for a slope.

**Draw diagrams in Mermaid, and hold them to the bar agents are held to.** About five boxes side by side, top-to-bottom chains, short labels, and lists as text, not inside boxes (`shared/diagram-lint.mjs`, architecture/diagram-legibility.md, “Diagram legibility”). Avoid `<br/>` and numbered lists inside nodes.

**A chart or screenshot is generated, never edited.** It comes from a committed script that reads the artifact (`tools/uat-stats.mjs` for UAT runs, `tools/shoot-app.mjs` and `tools/shoot-uat.mjs` for screenshots), and it’s regenerated when the artifact changes. Screenshots are generated into `screenshots/latest/` and aren’t committed, except the images a doc embeds (“Screenshots”, above).

**Then look at it.** A tool can prove a screenshot was taken and axe found nothing; it can’t tell you the scene is legible. Open it at both widths and in both themes.

## Code comments

**A JSDoc comment and a `//` comment answer different questions.** JSDoc states the interface: what the function does, its parameters and what it returns. A `//` comment states a *why* the code can’t state itself, and nothing else. Design rationale belongs in neither: it goes in a child of architecture.md, as a decision, what it rests on, and when to revisit it.

**Start each module with what it is and the rule it keeps.** Postbox’s modules open that way: `server/store.mjs` says it’s an append-only log read from memory, names its design section, and states the rule tests rely on: every access to the data folder goes through `this.io`. A header that restates the file name tells the reader nothing.

**Don’t keep living documentation in a comment.** Nobody runs a comment, so it rots, and a reader trusts it without checking. What’s meant to outlive the change goes in a design doc, and the comment names the constraint in one line and links it. Link the design (architecture.md, intent.md), not a pull request or a UAT report: those record what one session found, and a comment that points at one asks every future reader to reconstruct the decision.

**Compressing a long comment isn’t a fix.** There are three fixes and no others: delete it, move it to the design doc and link it, or extract a function whose name says what the comment explained. A comment with no design to point at means the design was never written, and the answer is to write it.

**Don’t narrate what the code does.** This is the banned shape:

```js
// First we check whether the job is one the person kept. If it is, we don’t want to kill it,
// so we skip it. Otherwise we send SIGKILL to its group, because SIGINT may not have worked,
// and then we move on to the next one in the list.
```

One line carries the only fact a reader can’t get from the code:

```js
// Claude Code applies a leading `cd <dir> &&` itself, so match what the shell runs, not what it was given (#164).
```

**A `//` comment earns its place by being one of these:**

| Kind | What it records |
|---|---|
| A gotcha | A dependency behaving against expectation, with the version it was measured on, as `process-group.mjs` records claude 2.1.296 |
| A decision | The constraint, and the issue or design section behind it |
| A measured tradeoff | The number, and where the measurement lives |
| Work not done | `TODO(#NN):`, with the issue that tracks it. There are none in the repo today; a bare `// TODO` names no owner and outlives whoever wrote it |

**The claim and the link add up; neither replaces the other.** `// Stop sends SIGINT to the group first, so Claude Code stops its tool shells itself (#126)` stands on its own and carries a link. `// see #126` doesn’t.

**Prefer deleting a comment to shortening it, and a named function to either.** Read every comment you pass: one that no longer fits the code is fixed or removed, which is habit 7 applied to prose.

**Part of this is checked.** `tools/lint-comments.mjs`, in `npm run lint:project`, fails:
- a design section whose words aren’t in the doc it names, in a comment or a doc anywhere in the tree, so renaming a heading means fixing what points at it. The words may be anywhere in the doc, not only in a heading. It reads the form these docs use, a doc’s path and then its titles (AGENTS.md, “Scope”), so write it that way;
- a script, stylesheet, page or doc named in a comment in `server/`, `shared/` or `app/` that isn’t in the repo;
- a comment of over 100 words, or words that say which file code came from (“moved out of”, “split from”, “extracted”, “lifted” or “ported from” and a file’s name, anywhere in a sentence), that a change adds. A blank line ends a `//` comment. Those already on `main` stay until someone cuts them: a change may move a long one, or edit it so it’s no longer than it was and half of it is still its old text, and cutting one makes no room for another. JSDoc’s tag names and types aren’t counted.

A real exception carries `lint-allow comment-ref:`, `comment-length:` or `comment-history:` with its reason, anywhere in the comment. In a doc, it’s an HTML comment, `<!-- lint-allow comment-ref: why -->`, on the reference’s line or the line above. No check can tell whether a comment is true, so that stays with the author and the review (review-guide.md, “Is the text true, and in the right place?”).

**Write comments in the same English as the UI.** American spelling (`lint-copy` checks comments too), curly quotes and apostrophes, and no lint level restated: the config is the authority.

## Commits and pull requests

engineering-practices.md, “Commits and versions”, holds the Conventional Commits rules and the release flow. “Rules for every session”, above, holds the branch, gate and hand-off steps. In short, and what a review checks:

**One commit per issue, with a body that says why.** `fix(stop): never kill a background job you chose to keep running` names the type, the scope and the change for the person. The body says why, ends with `Fixes #NN` (one per line, so each closes) and, when an agent wrote the change, `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

**A commit that is itself a record carries its record.** A fix found in review, or a change forced by a measurement, says what changed, what forced it and where that’s written down, as cdc3d4c does. Shortening it to one line deletes the record.

**Branch from `main`, stay based on it, and never push to it.** Every merge to `main` releases once `main`’s checks pass on it (`.github/workflows/release.yml`), so what reaches `main` is what people get.

**Answer review on the same branch, with new commits.** A force-push over commits a reviewer has commented on leaves their comments on code that’s no longer there. Fold fixup commits into the commit they fix before review, not after.

### Before you ask for review

Only 37% of pull requests passed their first review in late November 2026, and most first reviews that led to a second asked for an item on this list (review-guide.md, “Review rounds”). Check each before you add `ready for integrator`:
- Each guard, clear or branch you add has a mutant: delete it, and a test fails.
- Each new test or spec fails on main first, for the reason the PR names, and the body shows the command.
- The class is swept: where else the same defect could be, with the grep you ran in the body.
- A change on a hot path is measured against main.
- The body is written from the head, not from an earlier push.
- The PR has an issue you’ve claimed, and `Fixes #n` in its body.
- Each fix is its own commit, and a move of code is alone in its commit.
- No lines joined or names dropped to fit a limit.
- Every comment and doc section about what you changed is reread against the head: what’s no longer true is fixed or deleted, and reasoning in a comment has moved to its design doc.

**Fix commits meet the same bar.** 57% of the findings in later reviews were defects in the fixes. When you ask for re-review, map each finding to its fix commit and its evidence:
- its test fails on the previous head;
- each guard the fix adds, with its mutant;
- its new tests pass with `--repeat-each` or under load, since a fix’s own test is where flakes came from (#1592);
- the review’s probe rows (the widths, paths or inputs it tried) are now tests.

### The pull request’s body

Reviewers put off a change that looks large, so the body’s job is context, not an inventory. Decide what this reviewer has to judge, write that, and link the rest. Keep it under about 60 lines, reached by cutting content rather than rewording.
1. **Background:** why the change is happening. Link the issue and the design section, name the requirement ids, and say if a decision moved while you worked. For anything concurrent, durable or security-relevant, give its invariants and its failure table (what is on disk, what a concurrent reader sees and what the person sees after a kill at each step), or say it does not apply and why.
2. **Details:** what changed, top-down: where in the architecture, then the specific parts. A small Mermaid `flowchart` or `sequenceDiagram` when the change crosses modules. Add the security (the trust boundary, the files and permissions it touches, secrets, or “none”), the operations (upgrade and downgrade, logs, release note, rollback), and the class swept: where else the same defect could be, and what was found.
3. **Testing:** how it was verified. Name each command and its result (`npm run check`, `npx playwright test` with and without `POSTBOX_STREAM_LAG=300`, the specs you added), and describe manual steps so a reviewer can replay them, down to the port and the message typed.
4. **Declined:** what the review raised that you didn’t take on, with the reason, or the issue you filed; and what is not done here and what is unverified, named as such.

End it with “🤖 Generated with [Claude Code](https://claude.com/claude-code)” when an agent wrote it.

## Sources

Every external claim above links to one of these. Where one disagrees with `biome.json` or `jsconfig.json`, the config wins, and the disagreement is worth a line in the commit that set it.

[Conventional Commits][conventional-commits] is the commit format, and [WCAG 2.1][wcag21] is the accessibility target.

[conventional-commits]: https://www.conventionalcommits.org/en/v1.0.0/
[mdn-abort-timeout]: https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/timeout_static
[mdn-csp-sandbox]: https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Content-Security-Policy/sandbox
[mdn-string-utf16]: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/String#utf-16_characters_unicode_code_points_and_grapheme_clusters
[mdn-error-cause]: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Error/cause
[node-assert]: https://nodejs.org/api/assert.html
[node-child-process]: https://nodejs.org/api/child_process.html
[node-errors]: https://nodejs.org/api/errors.html
[node-fs-link]: https://nodejs.org/api/fs.html#fspromiseslinkexistingpath-newpath
[node-fs-rename]: https://nodejs.org/api/fs.html#fspromisesrenameoldpath-newpath
[node-fs-sync]: https://nodejs.org/api/fs.html#filehandlesync
[node-event-loop]: https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop
[node-test]: https://nodejs.org/api/test.html
[node-unhandled]: https://nodejs.org/api/cli.html#--unhandled-rejectionsmode
[wcag21]: https://www.w3.org/TR/WCAG21/
