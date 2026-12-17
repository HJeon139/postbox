// A temporary agent for a long command (#1614): it waits in its parent’s folder itself, where what git ignores is, and its
// parent stays free. And the low-cost model an agent asks for as `small` (the owner, 16 December 2026).

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { AGY_CAPABILITIES } from '../../server/adapters/agy-capabilities.mjs';
import { CLAUDE_CODE_CAPABILITIES } from '../../server/adapters/claude-code-remote.mjs';
import { CODEX_CAPABILITIES } from '../../server/adapters/codex-remote.mjs';
import { turnFacts } from '../../server/adapters/guide.mjs';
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

test('small is each harness’s low-cost model, at low effort; another name is passed on, and none is as before', async () => {
  for (const [harness, small] of /** @type {const} */ ([
    ['claude-code', 'claude-haiku-5-5'],
    ['codex', 'gpt-6-luna'],
    ['kiro-cli', 'claude-haiku-4.5'],
    ['antigravity-cli', 'gemini-4-hydrogen-low'],
  ]))
    for (const [model, want] of /** @type {const} */ ([
      ['small', [small, 'low']],
      ['one-of-its-own', ['one-of-its-own', 'high']],
      [undefined, [undefined, 'high']],
    ])) {
      const r = roomOn(harness);
      r.rt.updatePersona(r.planner.id, { effort: 'high' });
      start(r, 'Go', model ? { model } : {});
      const { persona } = (await until(() => turnsOf(r, 'child')[0], 'its turn')).c;
      assert.deepEqual([persona.model, persona.effort], [want[0] ?? r.store.state.personas[r.planner.id].model, want[1]], `${harness} ${model}`);
      await r.gone();
    }
});

test('an agent nothing wakes when a command ends is told to give a long one to a temporary agent, on a small model', () => {
  const facts = (/** @type {any} */ persona, /** @type {any} */ more = {}) =>
    turnFacts({ persona: { handle: 'dev', tools: ['shell', 'web.fetch'], ...persona }, handles: ['dev'], ...more });
  for (const backend of ['codex', 'kiro-cli', 'antigravity-cli']) {
    assert.match(facts({ backend }), /call start_agent with here: true, model: "small"/, backend);
    assert.doesNotMatch(facts({ backend, child: {} }), /start_agent/, 'not the one that waits');
    assert.match(facts({ backend, remote: { hostId: 'h' } }), /start_agent/, 'one on a host is, as its temporary one runs there');
    assert.doesNotMatch(facts({ backend, tools: [] }, { toolRules: { shell: [] } }), /start_agent/, 'nor one that runs no commands');
  }
  assert.doesNotMatch(facts({ backend: 'claude-code' }, { jobsWake: true }), /start_agent/, 'its own background work wakes it');
});
