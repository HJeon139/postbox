// A temporary agent started on a task that names a draft its starter’s folder holds and git ignores (#2594,
// server/children.mjs; designs/architecture/child-sessions.md, “An ignored input”), through the runtime with a scripted
// backend and real git: the draft keeps its starter’s path, which the child reads, and a tracked file is its copy’s.

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setup, start, until } from './child-room.mjs';

test('a child’s task keeps its starter’s path to an ignored draft, which it reads there, and its copy’s to a tracked file and a report to write', async () => {
  const r = setup();
  writeFileSync(join(r.folder, '.gitignore'), 'scratch/\n');
  mkdirSync(join(r.folder, 'scratch'));
  writeFileSync(join(r.folder, 'scratch', 'draft.md'), 'the draft\n');
  /** @type {any} */
  let seen;
  r.play.child.push(async (c, m) => {
    const task = JSON.stringify(m);
    seen = { task, folder: c.persona.folder, draft: readFileSync(join(r.folder, 'scratch', 'draft.md'), 'utf8') };
    c.text('Read it.');
  });
  start(r, `Read ${r.folder}/scratch/draft.md and fix ${r.folder}/a.txt. Write ${r.folder}/scratch/report.md.`);
  await until(() => seen, 'the child’s turn');
  assert.ok(seen.task.includes(`Read ${r.folder}/scratch/draft.md and`), 'the draft is its starter’s');
  assert.ok(seen.task.includes(`fix ${seen.folder}/a.txt.`), 'the tracked file is its copy’s');
  assert.ok(seen.task.includes(`Write ${seen.folder}/scratch/report.md.`), 'the report not there yet is its copy’s');
  assert.equal(seen.draft, 'the draft\n');
  await r.gone();
});
