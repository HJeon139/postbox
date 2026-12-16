// An Antigravity agent’s own files in agy’s folder, brain/<its conversation>/, as a long text it wrote for a command to read.
// With Shell, a command that names them and nothing else of agy’s needs no card (server/remote/host/agy-hook.mjs).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideAgyTool } from '../server/remote/host/agy-hook.mjs';

const ID = 'f0e5a670-1111-4222-8333-444455556666';
const AGY = '~/.gemini/antigravity-cli';
const NOTES = `${AGY}/brain/${ID}/scratch`;
/** @param {string} CommandLine @param {{ tools?: string[], Cwd?: string, conversationId?: unknown }} [o] */
function decide(CommandLine, { tools = ['shell'], Cwd, ...event } = {}) {
  const call = { conversationId: ID, ...event, toolCall: { name: 'run_command', args: { CommandLine, Cwd } } };
  return decideAgyTool(call, { mode: 'auto', folders: ['/'], cwd: '/', tools }).decision;
}

test('with Shell, a command that reads or writes the agent’s own notes runs with no card', () => {
  for (const c of [`gh pr create --title T --body-file ${NOTES}/body.md`, `cat ${NOTES}/a ${NOTES}/b`, `echo x > "$HOME/${NOTES.slice(2)}/a"`])
    assert.equal(decide(c), 'allow', c);
});

test('a command that names anything else of agy’s still asks', () => {
  for (const c of [
    `cat ${AGY}/brain/a1b2c3d4-1111-4222-8333-444455556666/scratch/a`,
    `cat ${NOTES}/a ${AGY}/settings.json`,
    `cat ${AGY}/settings.json ${NOTES}/a`,
    `cat ${NOTES}/../../../settings.json`,
    `cat ${NOTES}/a && cat ../x`,
    `cp ${NOTES}/a .agents/plugins/postbox/hooks.json`,
    `cat ${NOTES}/a server/remote/host/agy-hook.mjs`,
    `ls ${AGY}/brain`,
    `cat ${AGY}/brain/${ID}x/a`,
  ])
    assert.equal(decide(c), 'ask', c);
});

test('the id is agy’s own, as a plain name: without one there’s nothing to leave out', () => {
  for (const conversationId of [undefined, null, '', 7, '.*', '..', `${ID}/scratch`, '[a-z0-9-]+'])
    assert.equal(decide(`cat ${NOTES}/a`, { conversationId }), 'ask', String(conversationId));
  assert.equal(decide(`cat ${AGY}/brain/.*/a`, { conversationId: '.*' }), 'ask');
});

test('with Shell off the same commands ask, and a command that runs among agy’s files asks with it on', () => {
  for (const c of [`cat ${NOTES}/a`, `gh pr create --body-file ${NOTES}/body.md`]) assert.equal(decide(c, { tools: [] }), 'ask', c);
  assert.equal(decide('ls', { Cwd: `${process.env.HOME}/.gemini/antigravity-cli/brain/${ID}` }), 'ask');
});
