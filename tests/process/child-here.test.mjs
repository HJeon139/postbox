// A temporary agent for a long command (#1614): it waits in its parent’s folder itself, where what git ignores is, and its
// parent stays free. And the low-cost model an agent asks for as `small` (the owner, 16 December 2026).

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { AGY_CAPABILITIES } from '../../server/adapters/agy-capabilities.mjs';
import { CLAUDE_CODE_CAPABILITIES } from '../../server/adapters/claude-code-remote.mjs';
import { CODEX_CAPABILITIES } from '../../server/adapters/codex-remote.mjs';
import { KIRO_CAPABILITIES } from '../../server/adapters/kiro-cli-remote.mjs';
import { childSession, setup, start, turnsOf, until } from './child-room.mjs';

const REAL = {
  'claude-code': CLAUDE_CODE_CAPABILITIES,
  codex: { ...CODEX_CAPABILITIES, models: ['auto'] },
  'kiro-cli': KIRO_CAPABILITIES,
  'antigravity-cli': AGY_CAPABILITIES,
};
const roomOn = (/** @type {string} */ own) => setup({ harnesses: { [own]: /** @type {any} */ (REAL)[own], ...REAL } });

for (const own of Object.keys(REAL))
  test(`a child told to work here, on ${own}, has its parent’s folder, with what git ignores, and leaves no branch`, async () => {
    const r = roomOn(own);
    writeFileSync(join(r.folder, '.gitignore'), 'installed/\n');
    let finish = () => {};
    r.play.child.push(
      () =>
        new Promise((done) => {
          finish = () => done(undefined);
        }),
    );
    const said = start(r, 'Run the checks, and report what failed', { here: true });
    const { c } = await until(() => said.message && turnsOf(r, 'child')[0], 'its turn');
    assert.match(said.message, /It works in your folder, beside you/);
    const { persona } = c;
    const { brief } = childSession(r);
    if (own === 'antigravity-cli') {
      // Where its CLI starts is its own, as Antigravity runs one turn at a time in a folder; its parent’s is one it works in.
      assert.notEqual(persona.folder, r.folder);
      assert.deepEqual(c.addDirs, [r.folder]);
      assert.match(brief, /Your commands start in another folder/);
      mkdirSync(join(persona.folder, '.agents', 'plugins'), { recursive: true }); // as its adapter makes it
    } else assert.equal(persona.folder, r.folder);
    assert.ok(brief.includes(`You work in planner’s own folder, ${r.folder}, beside it`), brief);
    finish();
    await r.gone();
    await until(() => r.results().length === 1, 'the result');
    assert.doesNotMatch(r.results()[0], /branch/);
    assert.doesNotMatch(r.results()[0], /left files/);
    if (own === 'antigravity-cli') assert.equal(existsSync(persona.folder), false, 'the folder Postbox made for it goes');
    assert.ok(existsSync(join(r.folder, 'a.txt')), 'and its parent’s stays');
  });

test('a file an Antigravity child leaves where it started is kept, and its parent is told where, also when it’s stopped', async () => {
  for (const stop of [false, true]) {
    const r = roomOn('antigravity-cli');
    let finish = () => {};
    r.play.child.push(() => new Promise((done) => void (finish = () => done(undefined))));
    start(r, 'Write the report in report.md', { here: true });
    const { persona } = (await until(() => turnsOf(r, 'child')[0], 'its turn')).c;
    mkdirSync(join(persona.folder, 'out', 'empty'), { recursive: true });
    writeFileSync(join(persona.folder, 'out', 'report.md'), 'the report\n');
    if (stop) r.rt.stop(childSession(r).id, { by: 'you' });
    finish();
    await r.gone();
    await until(() => r.results().length === 1, 'the result');
    assert.ok(r.results()[0].includes(`which Postbox keeps: ${persona.folder}.`), r.results()[0]);
    assert.equal(readFileSync(join(persona.folder, 'out', 'report.md'), 'utf8'), 'the report\n');
  }
});

// Made-up ids from after today, so a test passes only when `small` is read from what the harness lists, not a fixed id
// (the owner, 17 December 2026: “you must not hard code these model ids”).
const LISTS = /** @type {const} */ ({
  'claude-code': [['claude-opus-9-1', 'claude-haiku-7-9', 'claude-haiku-8-2'], 'haiku'], // its own short name, which it keeps on the newest
  codex: [['gpt-9-sol', 'gpt-8-luna', 'gpt-9-luna'], 'gpt-9-luna'],
  'kiro-cli': [['auto', 'claude-haiku-6.1', 'claude-sonnet-6.1'], 'claude-haiku-6.1'],
  'antigravity-cli': [['gemini-7-pro', 'gemini-7-hydrogen-high', 'gemini-7-hydrogen-low'], 'gemini-7-hydrogen-low'],
});

/** A room on a harness whose model list is `models`. @param {string} own @param {readonly string[]} models */
function listing(own, models) {
  const r = roomOn(own);
  /** @type {any} */ (r.rt).adapters.models = { list: async () => ({ models }), last: () => models };
  r.rt.updatePersona(r.planner.id, { effort: 'high' });
  return r;
}

/** The child’s model and effort. @param {any} r @param {any} more */
async function startedWith(r, more) {
  start(r, 'Go', more);
  const { persona } = (await until(() => turnsOf(r, 'child')[0], 'its turn')).c;
  await r.gone();
  return [persona.model, persona.effort];
}

test('small is the newest low-cost model its harness lists now, at low effort; another name is passed on, and none is as before', async () => {
  for (const [harness, [models, small]] of Object.entries(LISTS)) {
    assert.deepEqual(await startedWith(listing(harness, models), { model: 'small' }), [small, 'low'], `${harness} small`);
    assert.deepEqual(await startedWith(listing(harness, models), { model: models[0] }), [models[0], 'high'], `${harness} another it lists`);
    const r = listing(harness, models);
    const started = await startedWith(r, {});
    assert.deepEqual(started, [turnsOf(r, 'planner')[0].c.persona.model, 'high'], `${harness} none: what its parent runs`);
  }
});

test('a harness that lists no low-cost model, or can’t list, runs small on its own model, at low effort', async () => {
  for (const r of [listing('codex', ['gpt-9-sol']), listing('codex', [])]) {
    const [model, effort] = await startedWith(r, { model: 'small' });
    assert.deepEqual([model, effort], ['auto', 'low'], 'Codex’s own, not one picked from the list');
  }
});
