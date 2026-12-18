// What a temporary copy of a room agent may do (server/child-grants.mjs, narrowed; designs/architecture/child-sessions.md,
// “Temporary copies of room agents”): never more than both the agent it copies and the agent that started it, grant by grant.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { narrowed } from '../server/child-grants.mjs';

const WIDE = {
  permissionMode: 'bypass',
  tools: ['shell', 'web.fetch'],
  canPublish: true,
  usesHostSetup: true,
  allowRequested: true,
  mcpOff: [],
  skillsOff: [],
};
const TIGHT = {
  permissionMode: 'auto',
  tools: ['shell'],
  canPublish: false,
  usesHostSetup: false,
  allowRequested: false,
  mcpOff: ['jira'],
  skillsOff: ['deploy'],
};

test('each grant is the narrower of the two, whichever side is narrow', () => {
  for (const [parent, copy] of [
    [WIDE, TIGHT],
    [TIGHT, WIDE],
  ])
    assert.deepEqual(narrowed(parent, copy), {
      permissionMode: 'auto',
      tools: ['shell'],
      canPublish: false,
      usesHostSetup: false,
      allowRequested: false,
      mcpOff: ['jira'],
      skillsOff: ['deploy'],
    });
});

test('two wide agents give a wide copy, and what either turns off stays off', () => {
  const got = narrowed({ ...WIDE, mcpOff: ['a'] }, { ...WIDE, skillsOff: ['b'] });
  assert.equal(got.permissionMode, 'bypass');
  assert.equal(got.canPublish, true);
  assert.equal(got.allowRequested, true);
  assert.deepEqual(got.mcpOff, ['a']);
  assert.deepEqual(got.skillsOff, ['b']);
});

test('a side with no tool list of its own leaves the other’s', () => {
  assert.deepEqual(narrowed({ permissionMode: 'auto' }, { permissionMode: 'auto', tools: ['shell'] }).tools, ['shell']);
  assert.equal(narrowed({ permissionMode: 'auto' }, { permissionMode: 'auto' }).tools, undefined);
});
