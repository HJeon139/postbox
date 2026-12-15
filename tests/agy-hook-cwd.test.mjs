// Where Antigravity’s hook reads a call’s relative paths from: the call’s own `cwd`, where the agent’s commands run
// (tests/fixtures/antigravity-cli/hook-event.json), or for a command the folder its `Cwd` names. Its folder’s files are its
// own, and everything else asks.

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
 * The hook’s word on a call in Auto, and `asked` with the card when it went on to the person, who gives `answer`.
 * @param {ReturnType<typeof place>} at @param {string} name @param {object} args
 * @param {{ tools?: string[], cwd?: unknown, hookFolder?: string, answer?: object }} [o]
 */
async function decide(at, name, args, { tools = [], cwd = at.ws, hookFolder = at.plugin, answer } = {}) {
  let asked = false;
  const out = await runAgyHook(JSON.stringify({ conversationId: 'c1234567', stepIdx: 1, cwd, toolCall: { name, args } }), {
    cwd: hookFolder,
    env: {
      POSTBOX_AGY_MODE: 'auto',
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

/** A routine command, a read and a write of one path. */
const each = (/** @type {ReturnType<typeof place>} */ at, /** @type {string} */ path) =>
  Promise.all([command(at, `cat ${path}`), decide(at, 'read_file', { Path: path }), decide(at, 'write_to_file', { TargetFile: path })]);

test('a relative path in the agent’s folder needs no card', async () => {
  const at = place();
  for (const path of ['notes.txt', 'src/notes.txt']) assert.deepEqual(await each(at, path), ['allow', 'allow', 'allow'], path);
});

test('a relative path outside the agent’s folder asks', async () => {
  const at = place();
  for (let up = 1; up <= 5; up++) {
    const path = `${'../'.repeat(up)}notes.txt`;
    assert.deepEqual(await each(at, path), ['asked', 'asked', 'asked'], path);
  }
});

const LOOKS = ['ls', 'pwd', 'cat notes.txt', 'grep -r x .', 'find -name notes.txt', 'find -print'];
const CHANGES = ['touch notes.txt', 'cp notes.txt b.txt', 'mkdir new'];

test('a command in a folder of the agent’s needs no card, named whole or from its own folder', async () => {
  const at = place();
  for (const Cwd of [undefined, '', at.ws, join(at.ws, 'src'), 'src', './src/..'])
    for (const c of [...LOOKS, ...CHANGES]) assert.equal(await command(at, c, { Cwd }), 'allow', `${c} in ${Cwd}`);
});

test('a command in any other folder asks, even one that names no path', async () => {
  const at = place();
  for (const Cwd of [at.beside, '/etc', '../beside', 'src/../../beside', 'link', join(at.ws, 'link'), '~', '~root', 'missing', ' /etc', 'file:///etc'])
    for (const c of [...LOOKS, ...CHANGES, 'git status', 'gh pr list']) assert.equal(await command(at, c, { Cwd }), 'asked', `${c} in ${Cwd}`);
  // Its own file by a whole path, from a folder that isn’t its own: the folder is asked about all the same.
  for (const c of [`cat ${at.ws}/notes.txt`, `touch ${at.ws}/notes.txt`]) assert.equal(await command(at, c, { Cwd: at.beside }), 'asked', c);
  // Where agy says the agent’s commands run is held to the same.
  for (const c of [...LOOKS, ...CHANGES]) assert.equal(await command(at, c, {}, { cwd: at.beside }), 'asked', c);
});

test('in a folder it may only read, a command that looks runs and one that changes asks', async () => {
  const at = place();
  for (const c of LOOKS) assert.equal(await command(at, c, { Cwd: at.reads }), 'allow', c);
  for (const c of CHANGES) assert.equal(await command(at, c, { Cwd: at.reads }), 'asked', c);
});

test('a command whose folder can’t be told asks', async () => {
  const at = place();
  for (const more of [{ Cwd: ['/etc'] }, { Cwd: 3 }, { Cwd: null }, { RequestedTerminalID: 't1' }])
    assert.equal(await command(at, 'cat notes.txt', more), 'asked', JSON.stringify(more));
});

test('a change in .git asks from inside it too', async () => {
  const at = place();
  assert.equal(await command(at, 'touch config', { Cwd: '.git' }), 'asked');
});

test('with Shell, a command asks in Antigravity’s own folders as it does when it names them, and runs anywhere else', async () => {
  const at = place();
  const shell = { tools: ['shell'] };
  assert.equal(await command(at, 'rm .agents/plugins/postbox/hooks.json', {}, shell), 'asked');
  for (const Cwd of [at.plugin, '.agents', '.agents/plugins', 'src/../.agents']) assert.equal(await command(at, 'rm hooks.json', { Cwd }, shell), 'asked', Cwd);
  // By a link that leads there too.
  symlinkSync(at.plugin, join(at.beside, 'in'));
  assert.equal(await command(at, 'rm hooks.json', { Cwd: join(at.beside, 'in') }, shell), 'asked');
  for (const Cwd of [undefined, 'src', at.beside, '/etc']) assert.equal(await command(at, 'make', { Cwd }, shell), 'allow', Cwd);
});

test('a call whose `cwd` isn’t a whole path is read from the hook’s own folder', async () => {
  const at = place();
  for (const cwd of [undefined, 'src', '../beside', 3]) assert.equal(await command(at, 'cat notes.txt', {}, { cwd, hookFolder: at.ws }), 'allow', String(cwd));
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
