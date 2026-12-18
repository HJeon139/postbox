// An Antigravity agent’s own files in agy’s folder, brain/<its conversation>/, as a long text it wrote for a command to read.
// With Shell, a command in Auto that names them and nothing else of agy’s goes on to agy’s own Auto; one that names more of
// agy’s files, or runs among them, is refused (server/remote/host/agy-hook.mjs, agy-auto.mjs, #2502).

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

test('with Shell, a command that reads or writes the agent’s own notes goes on to agy’s Auto', () => {
  for (const c of [`gh pr create --title T --body-file ${NOTES}/body.md`, `cat ${NOTES}/a ${NOTES}/b`, `echo x > "$HOME/${NOTES.slice(2)}/a"`])
    assert.equal(decide(c), 'allow', c);
});

test('a command that names anything else of agy’s is refused', () => {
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
    assert.equal(decide(c), 'deny', c);
});

test('the id is agy’s own, as a plain name: without one there’s nothing to leave out', () => {
  for (const conversationId of [undefined, null, '', 7, '.*', '..', `${ID}/scratch`, '[a-z0-9-]+'])
    assert.equal(decide(`cat ${NOTES}/a`, { conversationId }), 'deny', String(conversationId));
  assert.equal(decide(`cat ${AGY}/brain/.*/a`, { conversationId: '.*' }), 'deny');
});

test('with Shell off the same commands are refused, and so is a command that runs among agy’s files with it on', () => {
  for (const c of [`cat ${NOTES}/a`, `gh pr create --body-file ${NOTES}/body.md`]) assert.equal(decide(c, { tools: [] }), 'deny', c);
  assert.equal(decide('ls', { Cwd: `${process.env.HOME}/.gemini/antigravity-cli/brain/${ID}` }), 'deny');
});
