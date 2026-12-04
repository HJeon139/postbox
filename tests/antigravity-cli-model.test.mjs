// The model an Antigravity CLI turn names when its persona names Postbox’s default, Claude’s, which agy doesn’t run:
// Gemini’s default while agy lists it, else the first model agy listed (agyModel), read from what the backend offers
// now, which server/model-lists.mjs updates when the model field asks agy.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { AntigravityCliAdapter, agyModel } from '../server/adapters/antigravity-cli.mjs';
import { DEFAULT_MODEL } from '../server/adapters/setup.mjs';
import { AGY_DEFAULT_MODEL, AGY_RETIRED_DEFAULTS } from '../shared/agent-facts.mjs';
import { fakeCtx } from './kiro-cli-fakes.mjs';
import { tempDir } from './temp-dirs.mjs';

// A turn recorded from agy 1.4.5 (tests/fixtures/antigravity-cli/first.jsonl).
const FIRST = readFileSync(new URL('./fixtures/antigravity-cli/first.jsonl', import.meta.url), 'utf8');

/** The --model a turn passed, on an adapter that offers models. */
async function modelPassed(models) {
  const root = tempDir('pb-agy-model-');
  const seen = [];
  const spawnImpl = (_bin, args) => {
    seen.push(args);
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true });
    setImmediate(() => {
      child.stdout.end(FIRST);
      child.stderr.end();
      setImmediate(() => child.emit('close', 0));
    });
    return child;
  };
  const adapter = new AntigravityCliAdapter({
    workRoot: join(root, 'work'),
    settingsFile: join(root, 'settings.json'),
    spawnImpl: /** @type {any} */ (spawnImpl),
    env: {},
  });
  // As server/model-lists.mjs offers a list agy gave.
  adapter.capabilities = { ...adapter.capabilities, models };
  const ctx = fakeCtx({ persona: { handle: 'gem', model: DEFAULT_MODEL, permissionMode: 'ask', tools: [], description: '', instructions: '' } });
  await adapter.deliver({}, { kind: 'user', text: 'hi' }, ctx);
  return seen[0][seen[0].indexOf('--model') + 1];
}

test('a persona on Claude’s default runs the first model agy listed when agy no longer lists Gemini’s default', async () => {
  assert.equal(await modelPassed(['gemini-4-argon-medium', 'gemini-4-argon-high']), 'gemini-4-argon-medium');
});

test('a persona on Claude’s default runs Gemini’s default while agy lists it', async () => {
  assert.equal(await modelPassed(['gemini-4-argon-medium', AGY_DEFAULT_MODEL]), AGY_DEFAULT_MODEL);
});

test('#1977 an agent still on a default Postbox filled in before runs one agy lists, once agy no longer lists it', () => {
  const listed = ['gemini-4-neon-high', 'gemini-4-hydrogen-high', 'claude-opus-5-5-low'];
  // The pick and the list, by name: a change to either is a decision, so it shows here (#1977).
  assert.equal(AGY_DEFAULT_MODEL, 'gemini-4-hydrogen-high');
  assert.deepEqual(AGY_RETIRED_DEFAULTS, ['gemini-3.8-flash-high']);
  for (const old of AGY_RETIRED_DEFAULTS) {
    assert.ok(!listed.includes(old));
    assert.equal(agyModel({ model: old }, listed), AGY_DEFAULT_MODEL, `${old} isn’t passed to agy, which would refuse it`);
    // While agy still lists it, or hasn’t listed anything, it’s passed as it is: nothing says it’s gone.
    assert.equal(agyModel({ model: old }, [...listed, old]), old);
    assert.equal(agyModel({ model: old }, []), old);
  }
  // Today’s default isn’t a retired one, and agy lists it.
  assert.ok(!AGY_RETIRED_DEFAULTS.includes(AGY_DEFAULT_MODEL));
  // A model the person typed, which agy doesn’t list, is still passed as it is.
  assert.equal(agyModel({ model: 'gemini-9-typed' }, listed), 'gemini-9-typed');
});
