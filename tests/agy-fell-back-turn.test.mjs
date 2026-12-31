// #2889: a whole Antigravity turn, from the adapter’s own spawn to its end, words a refusal again from agy’s stderr. The
// mapper’s own rewording is in tests/child-refused.test.mjs.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { AntigravityCliAdapter } from '../server/adapters/antigravity-cli.mjs';
import { fakeCtx } from './kiro-cli-fakes.mjs';
import { tempDir } from './temp-dirs.mjs';

const REFUSED = readFileSync(new URL('fixtures/antigravity-cli/auto-unavailable.jsonl', import.meta.url), 'utf8');

/** The refused step’s detail once a turn has ended, when agy wrote this to stderr. @param {string} stderr */
async function detailAfter(stderr) {
  const root = tempDir('pb-agy-fell-turn-');
  const spawnImpl = () => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill() {} });
    setImmediate(() => {
      child.stderr.end(stderr);
      child.stdout.end(REFUSED);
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
  /** @type {any[]} */
  const steps = [];
  const turn = fakeCtx({ persona: { handle: 'gem', model: 'gemini-3.8-flash-high', permissionMode: 'auto', tools: [] } });
  turn.activity = (/** @type {any} */ a) => steps.push(a);
  await adapter.deliver({}, { kind: 'user', text: 'hi' }, turn).catch(() => {}); // it may end without a reply
  return steps.findLast((s) => s.state === 'denied')?.detail;
}

test('#2889 a turn whose agy fell back from Auto ends with its refusal saying so', async () => {
  const detail = await detailAfter('warning: --mode auto is not available for this account; continuing in the default mode.\n');
  assert.match(detail, /agy ran in its default mode\. It said: “.*not available for this account/);
  assert.match(await detailAfter(''), /can’t tell which mode it ran in/, 'the control: agy said nothing');
});
