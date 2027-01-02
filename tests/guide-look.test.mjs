// Claude Code is told once for its session of a browser to look with, and that the pictures it opens are shown
// (server/adapters/guide-look.mjs, server/pictures-told.mjs).

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ClaudeCodeAdapter } from '../server/adapters/claude-code.mjs';
import { toldBefore } from '../server/pictures-told.mjs';
import { tempDir } from './temp-dirs.mjs';

const LINE = /Postbox puts the pictures you make and open under your reply, where the person and the agents you @mention see them/;

/** The prompt an agent in this project gets, and whether Postbox counts it as told. @param {{ git?: boolean, browser?: string, message?: any }} [o] */
async function promptOf({ git = true, browser = '/usr/bin/chromium', message = {} } = {}) {
  const folder = tempDir('pb-look-');
  if (git) {
    for (const name of ['objects', 'refs']) mkdirSync(join(folder, '.git', name), { recursive: true });
    writeFileSync(join(folder, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  }
  const adapter = new ClaudeCodeAdapter({ workRoot: folder });
  let [prompt, told] = ['', false];
  adapter.folderFor = async () => folder;
  adapter.run = async (/** @type {any} */ turn) => {
    prompt = turn.prompt;
    return {};
  };
  const ctx = {
    persona: { handle: 'dev', model: 'claude-sonnet-4-5', tools: ['shell'] },
    state: {},
    saveState() {},
    handles: ['dev'],
    project: { name: 'P', folder },
    browser,
    picturesTold: () => {
      told = true;
    },
  };
  await adapter.deliver({}, { kind: 'user', text: 'Make the dot red.', ...message }, ctx);
  return { prompt, told };
}

test('an agent in a git project with a browser is told, and counted as told', async () => {
  const { prompt, told } = await promptOf();
  assert.match(prompt, LINE);
  assert.equal(told, true);
});

test('one outside git, with no browser, or given only a command isn’t told, and isn’t counted', async () => {
  for (const o of [{ git: false }, { browser: '' }, { message: { text: '/compact', slash: true } }]) {
    const { prompt, told } = await promptOf(o);
    assert.doesNotMatch(prompt, LINE);
    assert.equal(told, false, JSON.stringify(o));
  }
});

test('what was told holds for that session alone', () => {
  assert.equal(toldBefore({ claudeSessionId: 'one', picturesTold: 'one' }), true);
  assert.equal(toldBefore({ claudeSessionId: 'two', picturesTold: 'one' }), false);
  assert.equal(toldBefore({ claudeSessionId: null, picturesTold: null }), false);
});
