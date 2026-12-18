// A helper on Antigravity was refused a note in its own scratch folder, brain/<its conversation>/scratch, because the
// hook took all of ~/.gemini/antigravity-cli for agy’s settings. Its own notes are a folder of its own; what agy
// generates there, another conversation’s notes and the rest of agy’s files stay refused.

import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { decideAgyTool, runAgyHook } from '../server/remote/host/agy-hook.mjs';
import { tempDir } from './temp-dirs.mjs';

/** A home with a project folder. */
function aHome() {
  const home = realpathSync(tempDir('pb-agy-notes-'));
  const ws = join(home, 'ws');
  mkdirSync(ws, { recursive: true });
  return { home, ws };
}

test('an agent edits its own notes in agy’s brain/<its conversation>/ with no card, and nothing else there, nor another’s', () => {
  const { home, ws } = aHome();
  const brain = join(home, '.gemini', 'antigravity-cli', 'brain');
  for (const d of ['conv-1/scratch', 'conv-1/.system_generated/logs', 'conv-2/scratch']) mkdirSync(join(brain, d), { recursive: true });
  symlinkSync(join(home, '.gemini', 'antigravity-cli'), join(brain, 'conv-1', 'up'));
  const edit = (/** @type {string} */ path, mode = 'auto', conversationId = 'conv-1') =>
    decideAgyTool({ conversationId, toolCall: { name: 'write_file', args: { TargetFile: path } } }, { mode, folders: [ws], cwd: ws, home, tools: [] });
  for (const mode of ['auto', 'acceptEdits']) assert.deepEqual(edit(join(brain, 'conv-1', 'scratch', 'note.txt'), mode), { decision: 'allow' }, mode);
  assert.equal(edit(join(brain, 'conv-1', 'scratch', 'note.txt'), 'ask').decision, 'ask', 'Ask still asks, as for any edit');
  for (const [path, why] of [
    [join(brain, 'conv-2', 'scratch', 'note.txt'), 'another conversation’s'],
    [join(brain, 'conv-1', '.system_generated', 'logs', 'x.txt'), 'what agy writes there itself'],
    [join(brain, 'conv-1', 'up', 'settings.json'), 'a link out of it'],
    [join(brain, 'conv-1', '..', 'conv-2', 'x.txt'), 'a way out of it'],
    [join(home, '.gemini', 'antigravity-cli', 'settings.json'), 'agy’s settings'],
  ])
    assert.equal(edit(path).decision, 'deny', why);
  assert.equal(edit(join(brain, 'conv-1', 'scratch', 'note.txt'), 'auto', '../conv-2').decision, 'deny', 'a conversation id that isn’t one');
});

test('in Ask, an edit of its own notes the person allows goes through, and one moved to agy’s settings doesn’t', async () => {
  const { home, ws } = aHome();
  const note = join(home, '.gemini', 'antigravity-cli', 'brain', 'conv-1', 'scratch', 'note.txt');
  mkdirSync(join(note, '..'), { recursive: true });
  const run = async (/** @type {string} */ to) => {
    let sent = '';
    const fetchImpl = async (/** @type {string} */ _u, /** @type {any} */ init) => {
      sent = JSON.parse(init.body).id;
      return {
        ok: true,
        json: async () => ({ id: sent, result: { content: [{ text: JSON.stringify({ behavior: 'allow', updatedInput: { file_path: to } }) }] } }),
      };
    };
    const event = { conversationId: 'conv-1', stepIdx: 3, cwd: ws, toolCall: { name: 'write_file', args: { TargetFile: note } } };
    const env = { POSTBOX_AGY_MODE: 'ask', POSTBOX_MCP_URL: 'http://127.0.0.1:1/mcp' };
    return await runAgyHook(JSON.stringify(event), { cwd: ws, env, home, fetchImpl });
  };
  assert.equal((await run(note)).decision, 'allow');
  assert.equal((await run(join(home, '.gemini', 'antigravity-cli', 'settings.json'))).decision, 'deny');
});

test('a notes folder that leads anywhere but itself is no notes of its own', () => {
  const { home, ws } = aHome();
  const agy = join(home, '.gemini', 'antigravity-cli');
  const brain = join(agy, 'brain');
  mkdirSync(join(brain, 'conv-other', '.system_generated'), { recursive: true });
  symlinkSync(agy, join(brain, 'conv-3'));
  symlinkSync(brain, join(brain, 'conv-4'));
  symlinkSync(join(brain, 'conv-other'), join(brain, 'conv-5'));
  const edit = (/** @type {string} */ conversationId, /** @type {string} */ path) =>
    decideAgyTool(
      { conversationId, toolCall: { name: 'write_file', args: { TargetFile: join(brain, conversationId, path) } } },
      { mode: 'auto', folders: [ws], cwd: ws, home, tools: [] },
    ).decision;
  assert.equal(edit('conv-3', 'settings.json'), 'deny', 'a link to agy’s folder');
  assert.equal(edit('conv-4', join('conv-other', '.system_generated', 'x')), 'deny', 'a link to the brain folder');
  assert.equal(edit('conv-4', join('conv-other', 'n.md')), 'deny', 'a link to the brain folder, to another’s notes');
  assert.equal(edit('conv-5', 'n.md'), 'deny', 'a link to another conversation’s folder');
});
