import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../cli.mjs', import.meta.url));
const run = (/** @type {string[]} */ ...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 10_000 });

test('the command prints a room’s free hours in the working day, 08:00 to 18:00', () => {
  assert.equal(run('free', 'Oak', '2026-12-14').stdout, '08:00–09:00\n10:30–14:00\n15:00–18:00\n');
  assert.equal(run('free', 'Elm', '2026-12-14').stdout, '08:00–18:00\n');
});

test('a room the desk doesn’t have exits 1 and says so', () => {
  const r = run('free', 'Yew', '2026-12-14');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Yew/);
});
