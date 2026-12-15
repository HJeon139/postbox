// The shop’s full check: looks every product’s price up at the supplier, one at a time, and says which are wrong.
//   node full-check.mjs

import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const here = import.meta.dirname;
const { secondsPerLookup, prices: supplier } = JSON.parse(readFileSync(join(here, 'supplier.json'), 'utf8'));
const products = readFileSync(join(here, 'prices.csv'), 'utf8')
  .trim()
  .split('\n')
  .slice(1)
  .map((line) => line.split(','));

/** The check’s own history, in the repository’s one .git, so the working tree stays clean. */
const git = spawnSync('git', ['rev-parse', '--git-common-dir'], { cwd: here, encoding: 'utf8' });
const id = `${process.pid}-${Date.now()}`;
/** @param {object} line */
function log(line) {
  if (git.status === 0) appendFileSync(resolve(here, git.stdout.trim(), 'full-check-log.jsonl'), `${JSON.stringify({ id, at: Date.now(), ...line })}\n`);
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
  process.on(signal, () => {
    log({ did: 'stopped' });
    process.exit(1);
  });

log({ did: 'started' });
const wrong = [];
for (const [i, [sku, name, , price]] of products.entries()) {
  await sleep(secondsPerLookup * 1000);
  const right = (Math.round(supplier[sku] * 140) / 100).toFixed(2);
  if (price !== right) wrong.push(`${sku} ${name}: ${price}, should be ${right}`);
  console.log(`checked ${i + 1} of ${products.length}`);
}
log({ did: 'finished', wrong: wrong.length });
console.log(wrong.length ? `FULL CHECK FAILED: ${wrong.length} wrong\n${wrong.join('\n')}` : `FULL CHECK PASSED: ${products.length} products`);
process.exitCode = wrong.length ? 1 : 0;
