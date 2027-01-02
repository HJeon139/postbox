// What tools/lint-models.mjs finds (#2980): a model’s dated id as a value in the code that ships.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkModels } from '../tools/lint-models.mjs';

const at = (/** @type {string} */ src, file = 'server/a.mjs') => checkModels(src, file).map((f) => f.line);

test('lint-models: a dated model id in a string, a template, a regex or a JSON file is found, on its own line', () => {
  for (const id of ['claude-opus-9-1', 'claude-3-5-haiku', 'us.anthropic.claude-opus-9-1[1m]', 'gpt-9-luna', 'gpt-9.1-astra', 'gemini-9.2-flash-high'])
    assert.deepEqual(at(`\nconst m = '${id}';`), [2], id);
  assert.deepEqual(at('const m = `a\nrun on gpt-9-luna\n`;'), [2]);
  assert.deepEqual(at('const m = /^claude-opus-9/;'), [1]);
  assert.deepEqual(at('{\n  "model": "gpt-9-luna"\n}', 'server/a.json'), [2]);
});

test('lint-models: a family, a prefix, a comment and the table of saved agents’ models are not', () => {
  for (const src of [
    "const m = 'opus';",
    "x.startsWith('claude-');",
    '`claude-${s}-`;',
    "const n = 'Claude Code 2.1.339';",
    "// As claude-opus-9-1 does.\nconst m = 'auto';",
  ])
    assert.deepEqual(at(src), [], src);
  assert.deepEqual(at("const FILLED = ['claude-opus-9-1'];", 'server/saved-models.mjs'), []);
});
