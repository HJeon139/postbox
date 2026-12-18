// Where Antigravity’s hook reads a call’s relative paths from: the call’s own `cwd`, where the agent’s commands run
// (tests/fixtures/antigravity-cli/hook-event.json), or for a command the folder its `Cwd` names. In Accept edits its folder’s
// files are its own, and everything else asks. In Auto agy’s own auto mode judges where a command runs, and the hook refuses
// only one among Antigravity’s files, or whose folder can’t be told (agy-auto.mjs, #2502).

import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runAgyHook } from '../server/remote/host/agy-hook.mjs';
import { tempDir } from './temp-dirs.mjs';

/** An agent’s folder, `ws`, with a folder in it, a folder beside it, one it may only read, and a link that leads out. */
function place() {
  const top = join(tempDir('pb-agy-cwd-'), 'a', 'b', 'c');
  const at = { ws: join(top, 'ws'), beside: join(top, 'beside'), reads: join(top, 'reads') };
  const plugin = join(at.ws, '.agents', 'plugins', 'postbox');
  for (const d of [plugin, join(at.ws, 'src'), join(at.ws, '.git'), at.beside, at.reads]) mkdirSync(d, { recursive: true });
  symlinkSync(at.beside, join(at.ws, 'link'));
  return { ...at, plugin };
}

/**
 * The hook’s word on a call, Accept edits unless `mode` says, and `asked` with the card when it went on to the person, who
 * gives `answer`.
 * @param {ReturnType<typeof place>} at @param {string} name @param {object} args
 * @param {{ mode?: string, tools?: string[], cwd?: unknown, hookFolder?: string, answer?: object }} [o]
 */
async function decide(at, name, args, { mode = 'acceptEdits', tools = [], cwd = at.ws, hookFolder = at.plugin, answer } = {}) {
  let asked = false;
  const out = await runAgyHook(JSON.stringify({ conversationId: 'c1234567', stepIdx: 1, cwd, toolCall: { name, args } }), {
    cwd: hookFolder,
    env: {
      POSTBOX_AGY_MODE: mode,
      POSTBOX_AGY_FOLDERS: JSON.stringify([at.ws]),
      POSTBOX_AGY_READS: JSON.stringify([at.reads]),
      POSTBOX_AGY_TOOLS: JSON.stringify(tools),
      POSTBOX_MCP_URL: 'http://127.0.0.1:1/mcp',
    },
    fetchImpl: /** @type {any} */ (
      async (/** @type {string} */ _url, /** @type {{ body: string }} */ { body }) => {
        asked = true;
        if (!answer) throw new Error('asked');
        return { ok: true, json: async () => ({ id: JSON.parse(body).id, result: { content: [{ text: JSON.stringify(answer) }] } }) };
      }
    ),
  });
  if (answer) return out;
  return asked ? 'asked' : out.decision;
}
/** A command’s word, with what it names besides the command. */
const command = (/** @type {ReturnType<typeof place>} */ at, /** @type {string} */ CommandLine, /** @type {object} */ more = {}, o = {}) =>
  decide(at, 'run_command', { CommandLine, ...more }, o);
const AUTO = { mode: 'auto', tools: ['shell'] };

/** A read and a write of one path. */
const each = (/** @type {ReturnType<typeof place>} */ at, /** @type {string} */ path) =>
  Promise.all([decide(at, 'read_file', { Path: path }), decide(at, 'write_to_file', { TargetFile: path })]);

test('a relative path in the agent’s folder needs no card', async () => {
  const at = place();
  for (const path of ['notes.txt', 'src/notes.txt']) assert.deepEqual(await each(at, path), ['allow', 'allow'], path);
});

test('a relative path outside the agent’s folder asks', async () => {
  const at = place();
  for (let up = 1; up <= 5; up++) {
    const path = `${'../'.repeat(up)}notes.txt`;
    assert.deepEqual(await each(at, path), ['asked', 'asked'], path);
  }
});

test('in Auto with Shell, a command goes on to agy’s own Auto wherever it runs, and never asks', async () => {
  const at = place();
  for (const Cwd of [undefined, '', at.ws, 'src', at.beside, '/etc', '../beside', 'link'])
    for (const c of ['ls', 'cat notes.txt', 'touch notes.txt', 'git status', 'gh pr list', 'make'])
      assert.equal(await command(at, c, { Cwd }, AUTO), 'allow', `${c} in ${Cwd}`);
  assert.equal(await command(at, 'ls', {}, { mode: 'auto' }), 'deny', 'Shell off');
});

test('a command whose folder can’t be told asks, and in Auto is refused', async () => {
  const at = place();
  for (const more of [{ Cwd: ['/etc'] }, { Cwd: 3 }, { Cwd: null }, { RequestedTerminalID: 't1' }]) {
    assert.equal(await command(at, 'cat notes.txt', more), 'asked', JSON.stringify(more));
    assert.equal(await command(at, 'cat notes.txt', more, AUTO), 'deny', JSON.stringify(more));
  }
});

test('in Auto without Shell an edit in .git is refused, and with it agy decides', async () => {
  const at = place();
  for (const path of ['.git/config', '.git/hooks/pre-commit', 'src/../.GIT/config']) {
    assert.equal(await decide(at, 'write_to_file', { TargetFile: path }, { mode: 'auto' }), 'deny', path);
    assert.equal(await decide(at, 'write_to_file', { TargetFile: path }, AUTO), 'allow', path);
  }
});

test('in Auto, a command among Antigravity’s own folders is refused as one naming them is, and runs anywhere else', async () => {
  const at = place();
  assert.equal(await command(at, 'rm .agents/plugins/postbox/hooks.json', {}, AUTO), 'deny');
  for (const Cwd of [at.plugin, '.agents', '.agents/plugins', 'src/../.agents']) assert.equal(await command(at, 'rm hooks.json', { Cwd }, AUTO), 'deny', Cwd);
  // By a link that leads there too.
  symlinkSync(at.plugin, join(at.beside, 'in'));
  assert.equal(await command(at, 'rm hooks.json', { Cwd: join(at.beside, 'in') }, AUTO), 'deny');
  for (const Cwd of [undefined, 'src', at.beside, '/etc']) assert.equal(await command(at, 'make', { Cwd }, AUTO), 'allow', Cwd);
});

test('a call whose `cwd` isn’t a whole path is read from the hook’s own folder', async () => {
  const at = place();
  for (const cwd of [undefined, 'src', '../beside', 3])
    assert.equal(await decide(at, 'read_file', { Path: 'notes.txt' }, { cwd, hookFolder: at.ws }), 'allow', String(cwd));
});

test('a path the person edits on the card is read from the agent’s folder too', async () => {
  const at = place();
  const answer = { behavior: 'allow', updatedInput: { file_path: 'hooks.json' } };
  assert.deepEqual(await decide(at, 'write_to_file', { TargetFile: '../beside/a.txt' }, { answer }), {
    decision: 'allow',
    overwrite: { TargetFile: 'hooks.json' },
  });
  const protectedFile = { behavior: 'allow', updatedInput: { file_path: '.agents/plugins/postbox/hooks.json' } };
  assert.equal((await decide(at, 'write_to_file', { TargetFile: '../beside/a.txt' }, { answer: protectedFile })).decision, 'deny');
});
