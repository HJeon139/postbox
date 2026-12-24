// A temporary agent that leaves takes its harness’s record of its session with it (#2426), and leaves its parent’s.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setup, start, until } from './child-room.mjs';

const CHILD = '11111111-1111-4111-8111-111111111111';
const PARENT = '22222222-2222-4222-8222-222222222222';

test('its transcript goes once its parent has its result; its parent’s stays, also as the parent is deleted', async () => {
  const r = setup();
  const at = (/** @type {string} */ id) => join(r.rt.home, '.claude', 'projects', '-work', `${id}.jsonl`);
  mkdirSync(join(at(CHILD), '..'), { recursive: true });
  for (const id of [CHILD, PARENT]) writeFileSync(at(id), '{}\n');
  r.play.child.push(async (c) => {
    c.saveState({ claudeSessionId: CHILD });
    c.text('Read it.');
  });
  r.play.planner.push(async (c) => c.saveState({ claudeSessionId: PARENT }));
  start(r);
  await r.gone();
  await until(() => r.results().length === 1, 'its result');
  assert.match(r.results()[0], /Read it\./);
  await until(() => !existsSync(at(CHILD)), 'its transcript to go');
  await until(() => Object.values(r.store.state.sessions).some((/** @type {any} */ s) => s.backendState?.claudeSessionId === PARENT), 'its parent’s session');
  await r.rt.deletePersona(r.planner.id).forgotten;
  assert.ok(existsSync(at(PARENT)), 'an agent you keep is yours to clear');
});

test('a file it wrote in Antigravity’s folder for its session stays, and its result says where', async () => {
  const r = setup();
  const brain = join(r.rt.home, '.gemini', 'antigravity-cli', 'brain', CHILD);
  r.play.child.push(async (c) => {
    for (const f of ['scratch/report.md', '.system_generated/log.txt']) {
      mkdirSync(join(brain, f, '..'), { recursive: true });
      writeFileSync(join(brain, f), 'x');
    }
    c.saveState({ agySessionId: CHILD });
    c.text('The report is in scratch/report.md.');
  });
  start(r);
  await r.gone();
  await until(() => r.results().length === 1, 'its result');
  assert.ok(r.results()[0].includes(`which Postbox keeps: ${brain}.`), r.results()[0]);
  assert.ok(existsSync(join(brain, 'scratch', 'report.md')));
  assert.ok(!existsSync(join(brain, '.system_generated')));
});

test('a transcript that can’t be deleted keeps no one in the room', async (t) => {
  const said = t.mock.method(console, 'error', () => {});
  const r = setup();
  r.play.child.push(async (c) => {
    c.saveState({ claudeSessionId: 'not-an-id' });
    c.text('Done.');
  });
  start(r);
  await r.gone();
  await until(() => r.results().length === 1, 'its result');
  await until(() => said.mock.calls.some((c) => /@.*can’t tell what claude-code keeps of that session/.test(String(c.arguments[0]))), 'a line in the log');
});
