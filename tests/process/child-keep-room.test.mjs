// What a temporary agent leaves that git ignores, through the runtime (#2594, server/child-close.mjs): it was told at start,
// and its parent’s result says where Postbox kept those files.

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { childSession, setup, start, until } from './child-room.mjs';

test('a child is told its ignored files aren’t committed, and its parent’s result names where they were kept', async () => {
  const r = setup();
  writeFileSync(join(r.folder, '.gitignore'), 'scratch/\n');
  /** @type {any} */
  let brief;
  r.play.child.push(async (c) => {
    brief = childSession(r).brief;
    mkdirSync(join(c.persona.folder, 'scratch'));
    writeFileSync(join(c.persona.folder, 'scratch', 'report.md'), 'the cause\n');
    c.text('Wrote the report.');
  });
  start(r, 'Find the cause and write a report');
  await r.gone();
  await until(() => r.results().length === 1, 'the result');
  assert.match(brief, /What git ignores isn’t committed/);
  assert.match(brief, /write_asset/);
  const name = r.line().handle;
  const kept = JSON.parse(r.results()[0]).text.match(/Postbox kept them in (\S+): scratch\/\./)?.[1];
  assert.ok(kept?.endsWith(`-${name}`) && kept.includes(join('children', 'kept')), r.results()[0]);
  assert.equal(readFileSync(join(kept, 'scratch', 'report.md'), 'utf8'), 'the cause\n');
});
