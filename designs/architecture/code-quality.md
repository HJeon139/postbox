# Code quality: linters and checks

Part of [the architecture](../architecture.md). What `npm run check` and CI enforce, and how an exception is written.

**Decision.** These run locally (`npm run check`) and in continuous integration on every pull request, except the two marked CI only, which are GitHub services. Every other tool is a development dependency, pinned in a lockfile and never shipped.

| Check | Tool | What it enforces |
|---|---|---|
| Lint and format | **Biome** (one dependency, no plugins) | Recommended correctness and suspicious-code rules, consistent formatting, no unused code, and a length limit on every file and function ([code-size.md](code-size.md)) |
| Types | **TypeScript in `checkJs` mode** with JSDoc types, `noEmit` | Shapes of events, blocks and store state checked without a build, over `shared/`, `server/`, `bin/` and a few UAT modules (`jsconfig.json`); the client isn’t checked yet. |
| Tests | `node:test` with `--experimental-test-coverage` | Pure modules (catalog, Markdown, events, BM25, store) stay above 90% line coverage |
| End to end | **Playwright Test** (`tests/browser/`), with **axe-core** in `tests/browser/demo-a11y.spec.mjs` | Every demo scene renders with no exceptions and no accessibility violations against WCAG 2.1 A and AA, at 1280 and 375 px in both themes |
| Contrast | `tools/contrast.mjs` | Every token pair meets WCAG 2.1 AA in both modes, on the app stage too |
| Design tokens | `tools/lint-tokens.mjs` | No raw colors outside the token blocks, in CSS or in JavaScript |
| Safe DOM | `tools/lint-dom.mjs` | `innerHTML` only where a `lint-allow dom:` comment names the source (the Markdown renderer or Postbox’s own templates); no attribute or style names chosen at run time; `target="_blank"` always with `noopener` |
| Security rules | `tools/lint-security.mjs` | Flags a regular expression built from anything but constants or `escapeRegExp()`; a one-pass tag strip outside `stripTags()`; a `JSON.stringify` splice in a browser check's page code, where `js()` belongs; a `===` or `!==` comparison of a name ending in “token”, where `sameToken()` belongs; git run outside `runGit()`; and a process-group signal outside `signalGroupId()` (SECURITY.md) |
| Model IDs | `tools/lint-models.mjs` | No string in `server/`, `shared/` or `app/` names a model’s version, since each harness lists its own ([model-tiers.md](model-tiers.md), “What holds it”); the table of saved agents’ models is allowed by name |
| Copy | `tools/lint-copy.mjs` | American spelling and curly quotes in user-facing strings |
| Length ceilings | `tools/lint-caps.mjs` | No change loosens a length limit: `biome.json` is compared with the base and fails closed, a new override stays at or under the default, and a nested Biome config or a suppression that covers a length rule fails ([code-size.md](code-size.md)) |
| Ternaries | `tools/lint-ternary.mjs` | No change adds a nested ternary (#685): Biome’s rule for it is off while `main` still has some, so this counts them against the merge base |
| Comments | `tools/lint-comments.mjs` | The design sections that comments and docs name, and the files that shipped comments name, are there; a change adds no comment over 100 words, and no note of the file code moved from. What it can’t see is in developing.md, “Code comments” |
| Page errors in specs | `tools/lint-specs.mjs` | Every browser spec calls `failOnPageErrors(test)`, or a fixture in `tests/browser/` that does, so a page exception or a console error fails its test (#2097). A spec that can’t says why with `lint-allow-file page-errors: <reason>` |
| Code scanning | **CodeQL**, GitHub’s default setup (CI only) | No pull request adds a high or critical security alert, or a CodeQL error: the `protect-main` ruleset requires its results |
| Dependencies | `actions/dependency-review-action` (CI only, `.github/workflows/dependency-review.yml`) | No pull request adds or changes a dependency, shipped or development, with a known vulnerability of moderate severity or worse |
| Prompt scan | `tools/prompt-surface.mjs` and **SkillSpector**, static rules (CI only, `prompt-surface-scan.yml`) | The rendered prompt diff is in the job summary for the reviewer, and a pull request that adds a high or critical SkillSpector finding fails it ([prompt-review.md](prompt-review.md)) |

**Conventions**
- An `.editorconfig` sets 2-space indentation, LF line endings and UTF-8.
- Commits are small, with Conventional Commits headers (`tools/lint-commits.mjs`; engineering-practices.md, “Commits and versions”).
- Every user-facing string follows the writing rules in [intent.md](../intent.md).
- No runtime dependencies without a decision recorded here.

**Exceptions.** A deliberate exception to a project rule carries `lint-allow <rule>: <reason>` on its line or the line above, and a whole file can opt out of one rule with `lint-allow-file <rule>: <reason>` near its top. A reason is required, so every exception says why. `lint-ternary` takes only the line-level form: `lint-allow ternary: <reason>` on the line it names or the line above. It refuses `lint-allow-file ternary`, so a file past its ceiling can’t opt out of the rule as a whole, and its failure says so (#753). `lint-comments` reads its form anywhere in the comment it excuses, and takes no `lint-allow-file` either.

## How lint-ternary counts

Biome’s `style/noNestedTernary` isn’t on in `biome.json` while `main` still has hits, so `tools/lint-ternary.mjs` runs it on its own and compares with the merge base (developing.md, “What the gate enforces, and what it can’t”, has the rule and its accepted gap).
- **A hit is keyed by the trimmed text of its lines.** A key with more hits now, over every file the change touches, than at the base fails. So moving, reindenting or splitting code with an old hit passes, even into a new file or out of a deleted one (#752), while a copy, an edited line, or a new hit that replaces a removed one with other text fails.
- **The excess goes on added lines first,** reported as “on a changed line”. One left on an unchanged line is reported as its file’s count, since Biome reports the inner ternary’s span: an outer `a ? 1 :` added above an unchanged `b ? 2 : 3` puts no hit on an added line.
- **The change is the merge base to the working tree,** so edits not yet committed count too. Files git doesn’t track yet don’t, and CI sees only committed files. Only added, modified and renamed `.mjs`, `.js` and `.cjs` files that Biome lints are read.
- **Biome runs at most twice:** once on those files, if there are any, and once on their blobs at the base and those of the deleted ones (a renamed one’s under its old path, a new one counting 0), copied into a temp folder, since `biome lint --stdin-file-path` prints no diagnostics. Its cost grows with the changed files and their size, one `git show` each, never with the whole tree.
- **With no base,** it fails in CI and skips elsewhere.

## The privacy checks

Three tools keep private data (tokens, home paths, emails and account data) out of what Postbox publishes. `tools/privacy-check.mjs` checks committed text; `tools/scan-commits-privacy.mjs` runs it on each commit a push or a pull request adds, in `.githooks/pre-push` and in CI; and `tools/page-privacy.mjs` runs it on the page a tool takes pictures of (developing.md, “Running the gate”, #2569).

**What the checker finds:** home paths with a real user name, temp folders, Claude Code uids and uid fields, a real Codex installation id, account metadata, a claude.ai connector a person named or its tool ids, API keys and tokens, a utilization other than 0, a remaining fraction other than 1, and real email addresses.

**A finding never prints what it found.** CI’s log is public and kept for 90 days, so a masked address or a token’s first characters there would outlast the commit that held them (#784, #905). A finding names its kind, its commit, its file and its line; a file whose name is private is named by its place in the commit’s list of files; and an error names what failed and how git ended, never what git printed. The checker’s own file and its test are checked like any other, so its comments name each kind generically and the test builds its examples at run time.

**Each commit, not only the tree** (#508). The tree check sees only the last commit’s files, so a home path added in one commit and removed in a later one passes it, yet stays in the history a merge keeps.
- The scan reads each commit’s diff without context (`git show -U0`), so its cost grows with the lines the range adds and removes, never with the tree.
- A merge commit, CI’s own included (a pull request’s head is one), is read with `git show --remerge-diff`, which shows only what the merge adds beyond the one git would have made, such as a conflict’s resolution. The lines it brings in are checked in the commits that added them.
- The diff reader fails closed (`tools/diff-added-lines.mjs`). It counts each hunk’s lines off its header, so an added line that reads “++ b/…” or a removed one that reads “-- a/…” stays in its hunk and is never taken for the next file’s header. Outside a hunk, a line git’s diff format doesn’t have is an error, and so is a diff that ends inside a hunk: a diff it can’t read must not pass as one that adds nothing.
- A file whose added lines hold a zero byte is binary, as git decides, and isn’t checked. `.gitattributes` can’t hide a text file, since the diff is asked for as text.
- Each path a commit adds, copies or renames is checked by its name too, since a name is published as surely as what the file holds (#785). The names come from `git show --name-status` as well as the diff, since a file added empty and one renamed with no line changed add no line, and the diff names neither on a “+++ ” line.
- Each commit’s message is checked. Its author’s and committer’s names and emails aren’t: each is a real person’s GitHub identity, by design.
- It exits 0 when nothing private was added, 3 when something was, and 2 when the range or a diff can’t be read or git is older than 2.36. Never 1, which Node exits with when the scan itself breaks, so the pre-push hook tells a finding from a broken check.

**What the checker lets through:**
- a token with a “_” and more name characters run on before or after it, where a word boundary never comes;
- a token or an address split across two lines, except a stream’s deltas, which are joined and checked again;
- macOS’s temp folder with JSON-escaped slashes (a backslash before each “/”), and any path URL-encoded (“%2F”); a JSON-escaped home path is caught, and so is Claude Code’s temp folder, by its uid when that has three digits or more;
- a home written as “~” and a user name, and root’s home under “/root”;
- a leak after a zero byte early in a file, which is then counted as binary and not read;
- a real account named “me” or “you” in a slug, which reads as the placeholder;
- UTF-16 text, read as UTF-8 with a zero byte after each ASCII character;
- a Bearer token shorter than 20 characters, and a token under another scheme, such as Basic;
- a uid under another key, such as “user_id”, and account data under keys other than the eight account fields;
- a uid with no quotes on its key, as YAML (“uid: 501”) and TOML (“uid = 501”) write it, since code and tests name uids so (a “uid: 1000” option to a function);
- an account key before an “=” anywhere but at a line’s start or after a “{” or “,”, spaces and tabs aside, such as after “;” or another word;
- a connector a person named after one of claude.ai’s directory connectors, by its name or its tool ids.

**What the page check can’t see.** It reads the page’s text in every frame, an app’s sandboxed one included, every quarter second while a page is filmed and once more as the watch stops, so something shown for less than that can be missed. It doesn’t read what a picture, a canvas or a shadow root shows, nor know a token that a style writes, shows in capitals or breaks over two lines. A frame that can’t be read, or doesn’t answer in time, fails the check; the watch’s fails as it stops, since a frame may be loading before that. A tool whose page shows real agents must also pass the names no pattern knows, `{ names: ownNames() }`, read at run time: the login of whoever runs it, their name in git and their computer’s name, which an agent can read from git, a shell or its own memory. `tools/readme-film.mjs` and `tools/readme-gif.mjs` pass them.

## Why the comment lint is ours

**Decided:** `tools/lint-comments.mjs`, on the tokenizer the other lints share, with no new dependency. What was looked at on 24 December 2026, with GitHub’s and npm’s figures from that day:

| Tool | What it checks | Why not |
|---|---|---|
| Biome 2.6, here already | Comments in JSX text only. The two GritQL patterns tried matched no comment | It has no rule for this |
| TypeScript, here already | `@param` names and types against the code | It already runs, and doesn’t read prose |
| [eslint-plugin-jsdoc](https://github.com/gajus/eslint-plugin-jsdoc) (1,234 stars, released that day, 16 dependencies) | JSDoc’s shape, and descriptions that only repeat a name (`informative-docs`) | Well kept, but it needs ESLint beside Biome, and it doesn’t check length, history notes or links to designs |
| [Oxlint](https://oxc.rs/docs/guide/usage/linter/rules/jsdoc/require-param) (24,015 stars, released that week) | Some of the same JSDoc rules | A second linter for what `tsc` mostly covers |
| [TypeDoc](https://github.com/TypeStrong/typedoc) (8,471 stars) | Builds pages from JSDoc | Postbox has no public API to publish, and it doesn’t judge prose |
| [agent-slop](https://github.com/Arkptz/agent-slop) (0 stars, created 26 October 2026) | Notes of a change’s history or an agent’s session in comments | The closest fit, but new, with no sign of use yet. The history check here is its idea |
| [AI-SLOP-Detector](https://github.com/flamehaven01/ai-slop-detector) (138 stars, Python) | Empty functions and inflated comments | It needs Python in the gate |
| [stale-cli](https://www.npmjs.com/package/stale-cli) (3 releases, all on 15 April 2026) | Comments that name code that’s gone | No release since, and 16 dependencies, a model’s SDK among them |

**Revisit when** one of the comment linters has a year of releases and real use, or ESLint or Oxlint comes in for another reason.

## Where it stands

Everything in the table runs, locally and in CI. TypeScript runs with `strictNullChecks` over the server side; the client comes next. `npm run test:coverage` reports line coverage of the pure modules against the 90% target, and fails on no threshold (developing.md).

**Revisit when** a tool becomes a bottleneck. Biome and TypeScript are the only tools here that a contributor has to install.
