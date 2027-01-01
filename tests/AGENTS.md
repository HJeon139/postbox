# Unit tests, browser specs and UAT docs: tests/

The root `AGENTS.md` applies here too.

## Unit tests

Browser specs run on Chromium on every pull request (`npx playwright test`), and the shell, composer, block and app sandbox specs, and those that move or jump far through a long room, can run on Firefox and WebKit too with `POSTBOX_ENGINES=1`, and the performance budget on Firefox (designs/engineering-practices.md, “The gate”).

`npm test` runs `tests/*.test.mjs` with `node:test`, loading `tests/guard.mjs` first. These come from designs/developing.md, “Tests”, and designs/engineering-practices.md, “Tests”:
- A file is named for the module it tests (`tests/store.test.mjs` for `server/store.mjs`). When that file is at its ceiling, add `tests/<module>-<concern>.test.mjs`. Every file ends in `.test.mjs`, or it runs nowhere and passes.
- One behavior per test, named as a sentence that says what broke when it fails.
- Deterministic and fast: no network, no processes, no real time. `tests/guard.mjs` fails any test that touches the network or spawns. Inject `now`, a fake `spawn`, and the home and data folders.
- Make a temp folder with `tempDir(prefix)` from `tests/temp-dirs.mjs`: it’s removed when the test file’s process exits, after every `after`, so a file’s own `after` can still stop an app or a process that writes there, and a top-level throw or a `process.exit()` leaves nothing (#921). A folder made another way is removed in a `t.after` (or `after`) registered right after it’s made, a helper’s by the helper. `exit` doesn’t run when a signal kills the file (SIGTERM, SIGKILL, node:test’s kill of a file that timed out), so a run’s temp folder lives under the system temp folder: `npm run check` gives each run its own in `TMPDIR` and removes it, and fails on anything `test` or `test:integration` leaves there (#922); the next run removes a killed one’s (`tools/gate-tmp.mjs`, #797). The scripts run each test file in a process of its own, node --test’s default; under `--test-isolation=none` the folders live until the whole suite ends. In that run, `tests/guard.mjs` also fails a test that writes anywhere else under the system temp folder, such as a fixed `/tmp/pb-test-…` path (#823): name a folder with `tempDir()` or under `os.tmpdir()`.
- `assert.throws` and `assert.rejects` name what they expect. Assert the side effect that must not happen, not only the error.
- Use `node:test` and `node:assert/strict` only. Fakes are small and driven by recorded fixtures, never hand-written stream lines.
- Share setup, but keep each action and its assertions inline in the test.
- A `Store` opened on a folder holds its lock until `close()`: close it before another store, or a Postbox, opens that folder.
- Check that the suite’s test count went up by the tests you added.

A test that must run a real process (npm, git, an installed postbox) goes in `tests/process/*.test.mjs` instead, which `npm run test:process` runs without the guard, and `npm run check` runs too. It writes only to temp folders it makes and removes, and to nothing else it doesn’t put back (`npm pack` writes and removes `server/build-commit.txt` in the clone). It reads none of your own config: the install test gives npm an empty config file of its own. It runs on a port of its own, with a timeout on every process it starts, and stays a few seconds long.

## Browser specs

Browser checks are Playwright Test specs in `tests/browser/*.spec.mjs` (designs/architecture/browser-checks.md, “Browser checks on Playwright Test”, #303):
- Each spec file starts its own Postbox in `beforeAll` with `startPostbox()` from `tests/browser/postbox.mjs`, stops it in `afterAll`, and calls `failOnPageErrors(test)`, itself or through a fixture that does, so a page exception or a console error fails the test. `tools/lint-specs.mjs` fails a spec that doesn’t; one that can’t, because its pages throw on purpose or it opens no page, says why with `lint-allow-file page-errors: <reason>` in its first 20 lines (#2097). Wait for the page to hear the server with `synced(page, app)`.
- Act through the runtime’s facade (the routes’ methods, `store`, `thread`, `session`, `persona` and `toolsFor`). Arrange a room, read a live turn or fake a backend past it only through a helper of `tests/arrange.mjs`, adding one there when none fits, so the step that redoes a concern changes the fixture and no spec. Unit tests that arrange a room do the same, with one exception: a unit test may call the function under test with `rt`, until the step that redoes its concern rewrites it against the service (designs/architecture/services.md, “The fixture: arranging without the facade”).
- Wait with web-first assertions (`expect(locator)…`), `expect.poll` or `expect(…).toPass`, never for a fixed time. The `no-fixed-waits` Biome rule fails `page.waitForTimeout` and `setTimeout` in a spec.
- After a late change, wait for what only the new state shows, or it checks the old page (#2638).
- Find elements by role or name where the page gives one, else by the attribute the code sets (`data-key`, `data-session`). A locator that matches two elements is a question to answer, not to work around with `.first()`.
- Click and type as a person does, through Playwright. Never `element.click()` in the page: it skips the mouse, and a real bug hid behind one (#307).
- Read a position or a size only once it has stopped changing: `settled(page)` waits for the layout to hold still for two frames, then measure once (#298).
- Measure what fits a narrow window against `windowWidth(page)`, never `innerWidth`. On a phone (`isMobile`), a page that overflows widens `innerWidth` to fit, so a check against it can’t fail. Settings’ tabs ran past a 375 px window behind one.
- A spec that shows one of Postbox’s screens can call `expectTidyText(page)` from `tests/browser/text-layout.mjs`, at each width it opens: it fails on text drawn over text or run into a control, text cut off by its box, and a word broken mid-word with under 4 characters on a line (#681). It runs the pre-display check’s own text checks (`app/kit/check-layout.js`, `check-text.js`) with `app/kit/check-breaks.js`, through `tools/text-layout.mjs`, so agents’ apps and Postbox’s screens are held to one rule. `tests/browser/text-layout.spec.mjs` holds it on Postbox’s own screens at 375 and 1280 px, and `tests/browser/demo-a11y.spec.mjs` on every demo scene at each width.
- A test that holds what were separate checks makes its expects soft (`expect.soft`), so each reports whichever fails first.
- Tests that don’t depend on each other stay independent; a story whose steps build on each other is one test with `test.step`s and `expect.soft`.
- Show a new spec failing on the code without its fix. CI runs every spec with the events late on a pull request, and plain on `main`, with no retries.
- On a person’s computer, run only the specs a change touches, at the config’s two workers. A spec that loads the CPU or the screen on purpose runs on CI or a host (designs/developing.md, “Running the gate”).

## UAT docs

- Each UI change gets a doc under `tests/uat/`: why the component exists, what it should do, steps to reproduce, and what passes. Update the docs your change affects. Don’t refresh their screenshots (`tests/uat/screenshots/`, the one set that’s committed); the reviewing session does that (designs/developing.md, “Rules for every session”). The demo’s screenshots aren’t committed: see designs/developing.md, “Screenshots”.
- A scenario’s `- persona:` line describes the person the tester plays, and its `- agents:` are the agents under test, from `tests/uat/e2e/personas.json`. No agent plays the person (`tests/uat/e2e/README.md`, “The person is whoever drives the page”).
- The end-to-end scenarios live in `tests/uat/e2e/scenarios/`. A targeted scenario names the triggers each phase must cause (`tests/uat/e2e/README.md`).
