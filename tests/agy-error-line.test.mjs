// What of an Antigravity turn’s err.log a host sends with its end (server/remote/host/agy-error-line.mjs, #2367).

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { agyErrorLine } from '../server/remote/host/agy-error-line.mjs';
import { hostPaths, TURN_FILES } from '../shared/remote-protocol.mjs';
import { tempDir } from './temp-dirs.mjs';

const LINE = 'AGY_ERROR: {"status":"RESOURCE_EXHAUSTED"}';
/** @param {string | null} log @param {string} [harness] */
async function lineOf(log, harness = 'antigravity-cli') {
  const p = hostPaths(tempDir('pb-agy-err-'), '0.10.0');
  mkdirSync(p.turn('t1'), { recursive: true });
  writeFileSync(p.turn('t1', TURN_FILES.start), JSON.stringify({ harness }));
  if (log !== null) writeFileSync(p.turn('t1', TURN_FILES.err), log);
  return agyErrorLine(/** @type {any} */ ({ p }), 't1');
}

test('#2367 the last line agy wrote for programs is sent, and nothing around it', async () => {
  assert.equal(await lineOf(`private words\n${LINE.replace('RESOURCE_EXHAUSTED', 'OLDER')}\n${LINE}\nerror: more words\n`), LINE);
  assert.equal(await lineOf(`${'x'.repeat(200_000)}\n${LINE}`), LINE, 'at the end of a long log');
});

test('#2367 nothing is sent without one, for another backend, or when it’s too long', async () => {
  for (const log of ['error: words\n', `said ${LINE}\n`, 'AGY_ERROR: words\n', '', null, `AGY_ERROR: {"a":"${'x'.repeat(10_000)}"}\n`])
    assert.equal(await lineOf(log), null);
  assert.equal(await lineOf(`${LINE}\n`, 'codex'), null);
});
