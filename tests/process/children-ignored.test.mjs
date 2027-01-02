// A temporary agent started on a task that names a draft its starter’s folder holds and git ignores (#2594,
// server/children.mjs; designs/architecture/child-sessions.md, “An ignored input”), through the runtime with a scripted
// backend and real git: the draft keeps its starter’s path, which the child reads, and a tracked file is its copy’s.

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { childSession, setup, start, until } from './child-room.mjs';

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

test('a child whose task keeps a path its starter’s is told those are for reading, and to write at the same path in its own folder', async () => {
  const r = setup();
  writeFileSync(join(r.folder, '.gitignore'), 'scratch/\n');
  mkdirSync(join(r.folder, 'scratch'));
  writeFileSync(join(r.folder, 'scratch', 'draft.md'), 'the draft\n');
  /** @type {any} */
  let seen;
  r.play.child.push(async (c, m) => {
    seen = { task: JSON.stringify(m), brief: childSession(r).brief, folder: c.persona.folder };
    c.text('Read it.');
  });
  start(r, `Read ${r.folder}/scratch/draft.md, and write your report to ${r.folder}/scratch/ as report.md.`);
  await until(() => seen, 'the child’s turn');
  assert.ok(seen.task.includes(`to ${r.folder}/scratch/ as`), 'the folder it has is kept its starter’s');
  assert.ok(seen.brief.includes(`Of the paths in your task, ${r.folder}/scratch/draft.md and ${r.folder}/scratch are for reading`), seen.brief);
  assert.ok(seen.brief.includes(`same path under ${seen.folder}`), seen.brief);
  await r.gone();
});

test('a child whose task keeps no path its starter’s isn’t told of kept paths', async () => {
  const r = setup();
  /** @type {any} */
  let brief;
  r.play.child.push(async (c) => {
    brief = childSession(r).brief;
    c.text('Done.');
  });
  start(r, `Fix ${r.folder}/a.txt.`);
  await until(() => brief, 'the child’s turn');
  assert.ok(!brief.includes('for reading'), brief);
  await r.gone();
});
