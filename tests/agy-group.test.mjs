// The line that writes down an Antigravity command’s process group (server/remote/host/agy-group.mjs, #1606).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { recordGroup } from '../server/remote/host/agy-group.mjs';

const event = {
  conversationId: 'de2f024b-0bc0-4269-b369-57ac1cfe2e06',
  stepIdx: 7,
  toolCall: { name: 'run_command', args: { CommandLine: 'npm test', Cwd: '/app' } },
};
const env = { POSTBOX_AGY_GROUPS: '/tmp/it’s here', SHELL: '/bin/zsh' };
const allow = { decision: 'allow' };

test('an allowed command’s shell writes its group down first, under its step, and the command follows as written', () => {
  const { decision, overwrite } = recordGroup(allow, event, env);
  assert.equal(decision, 'allow');
  assert.deepEqual(overwrite, { Cwd: '/app', CommandLine: "{ echo $$ > '/tmp/it’s here/agy-de2f024b-7'; } 2>/dev/null\nnpm test" });
});

test('the command the person changed on its card is the one that runs', () => {
  const { overwrite } = recordGroup({ ...allow, overwrite: { CommandLine: 'npm run lint', Cwd: '/app' } }, event, env);
  assert.match(overwrite?.CommandLine, /\nnpm run lint$/);
});

test('nothing else changes: a refusal, another tool, a turn Postbox doesn’t follow, or a shell with other words', () => {
  const deny = { decision: 'deny', reason: 'No.' };
  assert.equal(recordGroup(deny, event, env), deny);
  for (const [e, v] of /** @type {[any, any][]} */ ([
    [{ ...event, toolCall: { name: 'read_file', args: { Path: 'a' } } }, env],
    [{ ...event, toolCall: { name: 'run_command', args: {} } }, env],
    [{ ...event, stepIdx: '7; x' }, env],
    [{ ...event, conversationId: '../../x' }, env],
    [event, { SHELL: '/bin/zsh' }],
    [event, { ...env, POSTBOX_AGY_GROUPS: 'here' }],
    [event, { ...env, SHELL: '/opt/homebrew/bin/fish' }],
  ]))
    assert.equal(recordGroup(allow, e, v), allow);
});
