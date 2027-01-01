// #670: which browser specs run on which engine, and where. Chromium runs every spec on every pull request; Firefox and
// WebKit can run the shell, composer, block and app sandbox specs.

import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';

/** The config as a run with this environment reads it. @param {Record<string, string>} env */
async function load(env) {
  const before = { CI: process.env.CI, POSTBOX_ENGINES: process.env.POSTBOX_ENGINES };
  delete process.env.CI;
  delete process.env.POSTBOX_ENGINES;
  Object.assign(process.env, env);
  const { default: loaded } = await import(`../playwright.config.mjs?${new URLSearchParams(env)}`);
  for (const [k, v] of Object.entries(before)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return loaded;
}
const config = await load({ POSTBOX_ENGINES: '1' });

const projects = Object.fromEntries((config.projects ?? []).map((p) => [p.name, p]));
const specs = readdirSync(new URL('browser/', import.meta.url)).filter((f) => f.endsWith('.spec.mjs'));
const runs = (/** @type {string} */ name, /** @type {string} */ file) => {
  const match = projects[name]?.testMatch;
  return match === undefined || [match].flat().some((m) => /** @type {RegExp} */ (m).test(`/repo/tests/browser/${file}`));
};

test('#670 there is a project for each of the three engines', () => {
  assert.deepEqual(Object.keys(projects).sort(), ['chromium', 'firefox', 'webkit']);
  assert.equal(projects.firefox.use?.defaultBrowserType, 'firefox');
  assert.equal(projects.webkit.use?.defaultBrowserType, 'webkit');
});

test('#670 Chromium runs every spec, in its own headless mode, which the other two don’t have', () => {
  assert.ok(specs.length > 100, `found ${specs.length} specs`);
  for (const f of specs) assert.ok(runs('chromium', f), f);
  assert.equal(projects.chromium.use?.channel, 'chromium');
  for (const name of ['firefox', 'webkit']) assert.equal(projects[name].use?.channel ?? config.use?.channel, undefined, name);
});

for (const name of ['firefox', 'webkit'])
  test(`#670 ${name} runs the shell, composer, block and app sandbox specs, and no others`, () => {
    for (const f of [
      'shell.spec.mjs',
      'shell-focus.spec.mjs',
      'composer-typing.spec.mjs',
      'blocks.spec.mjs',
      'block-dismiss.spec.mjs',
      'sandbox-requests.spec.mjs',
    ])
      assert.ok(runs(name, f), f);
    for (const f of ['demo-a11y.spec.mjs', 'header.spec.mjs', 'reactions.spec.mjs', 'mock-refused-blocks.spec.mjs']) assert.ok(!runs(name, f), f);
  });

test('#1166 Firefox runs the performance budget too, whose reference step measures in both browsers, and WebKit doesn’t', () => {
  assert.ok(runs('firefox', 'perf-budget.spec.mjs'));
  assert.ok(!runs('webkit', 'perf-budget.spec.mjs'));
});

test('#670 a run is Chromium alone, locally and on CI, unless it asks for the other engines', async () => {
  const names = async (/** @type {Record<string, string>} */ env) => (await load(env)).projects.map((/** @type {any} */ p) => p.name);
  assert.deepEqual(await names({}), ['chromium']);
  assert.deepEqual(await names({ CI: '1' }), ['chromium']);
  assert.deepEqual(await names({ POSTBOX_ENGINES: '1' }), ['chromium', 'firefox', 'webkit']);
  assert.deepEqual(await names({ CI: '1', POSTBOX_ENGINES: '1' }), ['chromium', 'firefox', 'webkit']);
});
