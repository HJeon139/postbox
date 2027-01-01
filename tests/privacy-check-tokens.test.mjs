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
  'a GitHub app’s token': ['ghs', '123456', `eyJ${of(20)}.eyJ${of(40)}.${of(40)}`].join('_'),
  'an npm token': ['npm', of(36)].join('_'),
  'a token in .npmrc': ['//registry.npmjs.org/:_auth', 'Token=', of(36)].join(''),
  'an AWS secret after its name': ['aws_secret_access', '_key = ', of(40)].join(''),
  'an AWS secret in JSON': ['"SecretAccess', 'Key": "', of(40), '"'].join(''),
  'a Google access token': ['ya29', of(60)].join('.'),
  'a Google client secret': ['GOCSPX', of(28)].join('-'),
  'a Slack app token': ['xapp', '1', of(11), of(13, '1234567890'), of(40)].join('-'),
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
  for (const text of [
    'github_pat_xxxx',
    'sk-proj-...',
    'AKIA…',
    'xoxb-…',
    'npm_config_registry',
    '_authToken=$' + '{NPM_TOKEN}',
    'aws_secret_access_key = <your key>',
    'ya29.…',
    'a BEGIN PRIVATE KEY header',
    'the task-list-of-many-long-words-in-a-row',
  ])
    assert.deepEqual(checkContentPrivacy(text), [], text);
});
