// #2096: a partial stored step must be visible to the same check that covers the client.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { tempDir } from '../temp-dirs.mjs';

test('the project type check includes the client activity reader', () => {
  const config = JSON.parse(readFileSync('jsconfig.json', 'utf8'));
  assert.ok(config.include.includes('app/js/**/*.mjs'));
});

test('a stored step without a label makes an unchecked read a type error', () => {
  const dir = tempDir('stored-types-');
  const probe = join(dir, 'probe.mjs');
  const source = `/** @param {import(${JSON.stringify(resolve('shared/stored-types.mjs'))}).Step} step */\nfunction bad(step) { return step.label.startsWith('grep'); }\n`;
  writeFileSync(probe, source);
  let output = '';
  try {
    execFileSync(
      resolve('node_modules/.bin/tsc'),
      ['--allowJs', '--checkJs', '--noEmit', '--strictNullChecks', '--skipLibCheck', '--module', 'nodenext', '--moduleResolution', 'nodenext', probe],
      { encoding: 'utf8', timeout: 30000 },
    );
  } catch (error) {
    output = String(error.stdout ?? '');
  }
  assert.match(output, /error TS18048: 'step\.label' is possibly 'undefined'/);
});
