// What a Codex turn starts with when the person attached pictures (#2305): each picture itself, beside the text that names
// its path, so the model sees it whether or not it opens the file.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CodexAdapter } from '../server/adapters/codex.mjs';
import { codexInput } from '../server/adapters/codex-input.mjs';
import { CODEX_ROOT, fakeAppServer } from './codex-fixture.mjs';

const file = (/** @type {string} */ name) => ({ kind: 'file', fileId: name, name });
const pathOf = (/** @type {any} */ a) => (a.name === 'lost.png' ? null : `/blobs/${a.name}`);

test('a turn’s input has each attached picture once, from every message it delivers, and no other file', () => {
  const message = {
    attachments: [file('one.png'), file('notes.pdf'), file('lost.png'), { kind: 'project-file', name: 'in-project.png' }],
    messages: [{ attachments: [file('two.JPG'), file('one.png')] }],
  };
  assert.deepEqual(codexInput('Look.', message, pathOf), [
    { type: 'text', text: 'Look.' },
    { type: 'localImage', path: '/blobs/one.png' },
    { type: 'localImage', path: '/blobs/two.JPG' },
  ]);
  assert.deepEqual(codexInput('Hi.', {}, pathOf), [{ type: 'text', text: 'Hi.' }]);
});

test('turn/start carries the picture the person attached, and its path in the text', async () => {
  /** @type {any[]} */
  const seen = [];
  const ctx = {
    persona: { handle: 'critic', model: 'gpt-6-luna' },
    project: { folder: `${CODEX_ROOT}/project` },
    handles: ['critic'],
    state: {},
    signal: new AbortController().signal,
    mcpUrl: 'http://127.0.0.1:1/mcp?session=s1&turn=t1',
    text() {},
    activity() {},
    status() {},
    saveState() {},
    checkpoint() {},
    pathOf,
  };
  const adapter = new CodexAdapter({ workRoot: CODEX_ROOT, spawnImpl: () => fakeAppServer(seen) });
  await adapter.deliver({}, { kind: 'user', text: 'What is this?', attachments: [file('one.png')] }, ctx);
  const { input } = seen.find((r) => r.method === 'turn/start').params;
  assert.deepEqual(input.slice(1), [{ type: 'localImage', path: '/blobs/one.png' }]);
  assert.match(input[0].text, /one\.png.*\/blobs\/one\.png/);
});
