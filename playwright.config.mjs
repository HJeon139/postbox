// The headless browser checks, on Playwright Test (#303, designs/architecture/browser-checks.md, “Browser checks on Playwright
// Test”). Each spec file starts its own Postbox (tests/browser/postbox.mjs); its tests run in order, each in a fresh
// browser context. Files run in parallel, one per worker.
//
//   npx playwright test                             every spec, on Chromium
//   POSTBOX_ENGINES=1 npx playwright test           and ENGINE_SPECS on Firefox and WebKit, which need installing
//   npx playwright test --project=chromium          every spec on Chromium alone, as a pull request’s CI
//   POSTBOX_STREAM_LAG=300 npx playwright test       every server holds its events back 300 ms, as a busy runner can

import { defineConfig, devices } from '@playwright/test';

const CI = !!process.env.CI;

// What Firefox and WebKit run too, nightly and on demand (#670): the shell, the composer, blocks, the app sandbox, and
// moves far through a long room, where the transcript window remounts, and jumps there, where a scroll aimed at a fraction
// of a pixel lands differently.
const ENGINE_SPECS = /[\\/](shell(-focus)?|blocks|window-far|agent-latest|view-jump(-diagram)?|(block|composer|sandbox)-[^\\/]+)\.spec\.mjs$/;
// And the performance budget, whose reference step measures in both browsers (#1166), on Firefox alone.
const BUDGET_SPEC = /[\\/]perf-budget\.spec\.mjs$/;

export default defineConfig({
  testDir: 'tests/browser',
  testMatch: '**/*.spec.mjs',
  // Waits for one of this machine’s heavy-suite slots, so agents’ worktrees don’t all run a suite at once.
  globalSetup: './tests/browser/heavy-slot.mjs',
  outputDir: 'test-results',
  // A test.only left in fails CI instead of skipping the rest; a test that passed only on a rerun fails it too.
  forbidOnly: CI,
  failOnFlakyTests: CI,
  retries: 0,
  // 4 at a time on CI’s 4-core runner, as the old headless runner measured there (#174). On a person’s computer, 2
  // unless POSTBOX_WORKERS says otherwise: each worker’s browser draws through the window server even when headless,
  // and the Mac’s screen was lost twice with test browsers running (designs/developing.md, “Running the gate”).
  workers: CI ? 4 : Number(process.env.POSTBOX_WORKERS) || 2,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  // In check-logs/, one file per pass.
  reporter: CI ? [['list'], ['json', { outputFile: `check-logs/${process.env.POSTBOX_STREAM_LAG ? 'lag/' : ''}playwright.json` }]] : 'list',
  use: { trace: 'retain-on-failure' },
  // Chromium alone unless the run asks for the other two, which most machines don’t have installed.
  projects: [
    // Chromium’s own headless mode, the one Chrome ships, not the separate headless shell.
    { name: 'chromium', use: { ...devices['Desktop Chrome'], channel: 'chromium', viewport: { width: 1280, height: 900 }, colorScheme: 'dark' } },
    {
      name: 'firefox',
      testMatch: [ENGINE_SPECS, BUDGET_SPEC],
      use: { ...devices['Desktop Firefox'], viewport: { width: 1280, height: 900 }, colorScheme: 'dark' },
    },
    { name: 'webkit', testMatch: ENGINE_SPECS, use: { ...devices['Desktop Safari'], viewport: { width: 1280, height: 900 }, colorScheme: 'dark' } },
  ].filter((p) => p.name === 'chromium' || !!process.env.POSTBOX_ENGINES),
});
