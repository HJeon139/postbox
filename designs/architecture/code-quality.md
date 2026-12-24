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
| Copy | `tools/lint-copy.mjs` | American spelling and curly quotes in user-facing strings |
| Length ceilings | `tools/lint-caps.mjs` | No change loosens a length limit: `biome.json` is compared with the base and fails closed, a new override stays at or under the default, and a nested Biome config or a suppression that covers a length rule fails ([code-size.md](code-size.md)) |
| Ternaries | `tools/lint-ternary.mjs` | No change adds a nested ternary (#685): Biome’s rule for it is off while `main` still has some, so this counts them against the merge base |
| Comments | `tools/lint-comments.mjs` | The design sections that comments and docs name, and the files that shipped comments name, are there; the files a change touches hold no more comment words past 100 than before, and no new note of the file code moved from. What it can’t see is in developing.md, “Code comments” |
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
