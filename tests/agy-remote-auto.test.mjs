// #2502: Auto on a host runs agy’s own --mode auto, whose hook lets Postbox’s own tools through with auto_approve, since
// Postbox never writes a host’s agy settings. So Auto there needs an agy that knows auto_approve: 1.5.7, whose changelog
// names it. Run everything doesn’t use it, and keeps 1.4.7’s floor (server/adapters/agy-remote.mjs).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { AntigravityCliAdapter } from '../server/adapters/antigravity-cli.mjs';
import { setup as kiroSetup, startOf } from './kiro-cli-remote-fixture.mjs';

const FIRST = readFileSync(new URL('fixtures/antigravity-cli/first.jsonl', import.meta.url), 'utf8')
  .trim()
  .split('\n');

/** A turn’s context on the fake host, whose agy is `version`. */
async function setup(version, persona = {}) {
  const s = await kiroSetup({ persona: { id: 'pe_gem', handle: 'gem', model: 'gemini-3.8-flash-high', permissionMode: 'auto', ...persona } });
  s.ctx.remote.welcome = { ...s.ctx.remote.welcome, harnesses: [{ name: 'antigravity-cli', path: '/x/agy', version, looked: [] }] };
  const no = () => assert.fail('A remote turn never spawns here.');
  const adapter = new AntigravityCliAdapter({
    workRoot: join(s.root, 'work'),
    spawnImpl: /** @type {any} */ (no),
    settingsFile: join(s.root, 'settings.json'),
  });
  return { ...s, adapter };
}

/** Delivers a message and plays a recorded turn, giving the start it sent. */
async function deliver(/** @type {any} */ s) {
  const turn = s.adapter.deliver({ id: 'se_1' }, { kind: 'user', text: 'hi' }, s.ctx);
  const start = await startOf(s.d);
  for (const l of FIRST) s.d.append(start.turn, l);
  s.d.end(start.turn, { code: 0, signal: null });
  await turn;
  return start;
}

// A short timeout, so a version check that lets the turn start fails here rather than waiting on a host that never answers.
test('Auto on a host with an agy too old for auto_approve starts nothing, and says what to do', { timeout: 5000 }, async () => {
  const s = await setup('1.5.6');
  await assert.rejects(
    s.adapter.deliver({ id: 'se_1' }, { kind: 'user', text: 'hi' }, s.ctx),
    /on this host is 1\.5\.6, and Auto there needs 1\.5\.7 or newer to let Postbox’s own tools through\. Run agy update there, or pick Run everything\./,
  );
  assert.equal(s.d.received.filter((/** @type {any} */ m) => m.type === 'start').length, 0);
});

test('Run everything on that host still runs, and Auto runs on 1.5.7 with agy’s own --mode auto', { timeout: 5000 }, async () => {
  assert.equal((await deliver(await setup('1.5.6', { permissionMode: 'bypass', tools: ['shell'] }))).agentPlugin.hook, true);
  const argv = (await deliver(await setup('1.5.7'))).argv;
  assert.deepEqual(argv.slice(argv.indexOf('--mode'), argv.indexOf('--mode') + 2), ['--mode', 'auto']);
});
