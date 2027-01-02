// The model an Antigravity CLI turn names when its persona is still on the one Postbox filled in for Claude Code, which agy
// doesn’t run: the newest of the medium tier, as a new Antigravity agent’s (agyModel), read from what the backend offers
// now, which server/model-lists.mjs updates when the model field asks agy.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { AntigravityCliAdapter, agyModel } from '../server/adapters/antigravity-cli.mjs';
import { fakeCtx } from './kiro-cli-fakes.mjs';
import { tempDir } from './temp-dirs.mjs';

// A turn recorded from agy 1.4.5 (tests/fixtures/antigravity-cli/first.jsonl).
const FIRST = readFileSync(new URL('./fixtures/antigravity-cli/first.jsonl', import.meta.url), 'utf8');

/** The --model a turn passed, or null for none, on an adapter that offers models. */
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
  const ctx = fakeCtx({ persona: { handle: 'gem', model: 'claude-opus-5-5', permissionMode: 'ask', tools: [], description: '', instructions: '' } });
  await adapter.deliver({}, { kind: 'user', text: 'hi' }, ctx);
  const at = seen[0].indexOf('--model');
  return at < 0 ? null : seen[0][at + 1];
}

test('an agent still on the model Postbox filled in for Claude Code runs the newest of the medium tier, which agy takes', async () => {
  assert.equal(await modelPassed(['gemini-7-neon-medium', 'gemini-9-neon-high', 'gemini-9-neon-medium']), 'gemini-9-neon-medium');
  assert.equal(await modelPassed(['gemini-9-hydrogen-medium']), 'gemini-9-hydrogen-medium', 'the next tier down');
});

test('agy is given no model where its tier has none listed, so it picks its own', async () => {
  for (const listed of [[], ['gemini-9-argon-medium']]) assert.equal(await modelPassed(listed), null);
});

test('a model the person named is passed as it is, listed or not, one Postbox once filled in for Antigravity included', () => {
  const listed = ['gemini-9-neon-high'];
  for (const model of ['gemini-9-typed', 'gemini-3.8-flash-high']) assert.equal(agyModel({ model }, listed), model);
  assert.equal(agyModel({ model: 'claude-opus-5-5' }, [...listed, 'claude-opus-5-5']), 'claude-opus-5-5', 'while agy lists it');
});
