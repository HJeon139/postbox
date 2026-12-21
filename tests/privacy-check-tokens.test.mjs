// The token shapes the privacy check knows (#2569, tools/private-tokens.mjs). Each fake key is put together at run
// time, so this file holds none, and neither the tree’s own check nor GitHub’s push protection takes one for real.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkContentPrivacy } from '../tools/privacy-check.mjs';

const of = (n, set = 'aB3dE5fG7h') => set.repeat(Math.ceil(n / set.length)).slice(0, n);

/** One fake of each kind of key Postbox knows (server/key-shapes.mjs). */
const KEYS = {
  'an AWS access key': ['AKIA', of(16, 'A2B3C4D5')].join(''),
  'a Google API key': ['AIza', of(35)].join(''),
  'a Slack token': ['xoxb', of(12, '1234567890'), of(24)].join('-'),
  'an OpenAI project key': ['sk', 'proj', of(40)].join('-'),
  'a JWT on its own': [`eyJ${of(20)}`, `eyJ${of(20)}`, of(24)].join('.'),
  'a private key': [`-----BEGIN ${'PRIVATE'} KEY-----`, of(64), `-----END ${'PRIVATE'} KEY-----`].join('\n'),
  'a whole GitHub token': ['github', 'pat', of(22), of(59)].join('_'),
};

for (const [name, key] of Object.entries(KEYS)) {
  test(`#2569: the privacy check finds ${name}, once, and never repeats it`, () => {
    const found = checkContentPrivacy(`first line\nthe key is ${key} here`);
    assert.deepEqual(found, ['token at line 2']);
  });
}

test('#2569: the part of a GitHub token that `gh auth status` shows is found, though the rest is masked', () => {
  const shown = `  - Token: ${['github', 'pat', of(22)].join('_')}_${'*'.repeat(59)}`;
  assert.deepEqual(checkContentPrivacy(shown), ['token at line 1']);
});

test('#2569: words and placeholders that only look like keys are left alone', () => {
  for (const text of ['github_pat_xxxx', 'sk-proj-...', 'AKIA…', 'xoxb-…', 'a BEGIN PRIVATE KEY header', 'the task-list-of-many-long-words-in-a-row'])
    assert.deepEqual(checkContentPrivacy(text), [], text);
});
