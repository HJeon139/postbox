// #2320: check what the Kiro and Antigravity adapters write on a resumed turn, without a signed-in model.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { AntigravityCliAdapter, PLUGIN_DIR } from '../server/adapters/antigravity-cli.mjs';
import { KiroCliAdapter } from '../server/adapters/kiro-cli.mjs';
import { fakeCtx, fixture as kiroFixture, fakeSpawn as kiroSpawn } from './kiro-cli-fakes.mjs';
import { tempDir } from './temp-dirs.mjs';

function agySpawn(seen) {
  const lines = readFileSync(new URL('fixtures/antigravity-cli/block.jsonl', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  return (_bin, args, opts) => {
    seen.push({ args, rules: readFileSync(join(opts.cwd, PLUGIN_DIR, 'rules', 'AGENTS.md'), 'utf8') });
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => {} });
    setImmediate(() => {
      for (const line of lines) child.stdout.write(`${JSON.stringify(line)}\n`);
      child.stdout.end();
      child.stderr.end();
      setImmediate(() => child.emit('close', 0));
    });
    return child;
  };
}

for (const backend of ['kiro-cli', 'antigravity-cli']) {
  test(`${backend} writes the current instructions and role for a resumed turn`, async () => {
    const root = tempDir('sibling-guide-');
    const seen = [];
    const ctx = fakeCtx();
    ctx.persona = { ...ctx.persona, backend, description: 'Old role', instructions: 'Old instruction' };
    ctx.saveState = (patch) => Object.assign(ctx.state, patch);
    const adapter =
      backend === 'kiro-cli'
        ? new KiroCliAdapter({
            workRoot: join(root, 'work'),
            isolatedHome: join(root, 'home'),
            env: {},
            spawnImpl: kiroSpawn(
              [
                { lines: kiroFixture('first'), code: 0 },
                { lines: kiroFixture('first'), code: 0 },
              ],
              seen,
            ),
          })
        : new AntigravityCliAdapter({ workRoot: join(root, 'work'), settingsFile: join(root, 'settings.json'), env: {}, spawnImpl: agySpawn(seen) });
    await adapter.deliver({}, { kind: 'user', text: 'First.' }, ctx);
    ctx.persona = { ...ctx.persona, description: 'New role', instructions: 'New instruction' };
    await adapter.deliver({}, { kind: 'user', text: 'Next.' }, ctx);
    assert.equal(seen.length, 2);
    const contents = backend === 'kiro-cli' ? seen.map((run) => run.agentFile.prompt) : seen.map((run) => run.rules);
    assert.match(contents[0], /Old instruction/);
    assert.match(contents[1], /New instruction/);
    assert.match(contents[1], /New role/);
    assert.doesNotMatch(contents[1], /Old instruction/);
    assert.ok(seen[1].args.includes(backend === 'kiro-cli' ? '--resume-id' : '--conversation'));
  });
}
