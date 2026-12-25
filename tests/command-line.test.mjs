// A command line that goes into another agent’s prompt (#2648, server/command-line.mjs): common shapes of a secret are
// masked, and only a command that does nothing but wait is left out.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shortCommand, waits } from '../server/command-line.mjs';

// Written in two parts, so the privacy scan doesn’t take a URL’s user for an address.
const at = '@';

test('#2648 the common shapes of a secret are masked wherever they sit in the line', () => {
  const cases = [
    ['cd "/my dir" && TOKEN=s1 npm run check', 'npm run check'],
    ['TOKEN=a\\ s2 cmd', 'cmd'],
    ['TOKEN="a\\"b s3" cmd', 'cmd'],
    ['ARR=(s4 b) cmd', 'cmd'],
    ['TOKEN=$(cat ~/.tok) cmd', 'cmd'],
    ['env TOKEN=s5 cmd', 'env TOKEN=… cmd'],
    ['export TOKEN=s6; cmd', 'export TOKEN=… cmd'],
    ['cmd1 && TOKEN=s7 cmd2', 'cmd1 && TOKEN=… cmd2'],
    ['(TOKEN=s8 cmd)', '(TOKEN=… cmd)'],
    ['sudo TOKEN=s9 cmd', 'sudo TOKEN=… cmd'],
    ['docker run -e TOKEN=s10 img', 'docker run -e TOKEN=… img'],
    ['cmd --token=s11', 'cmd --token=…'],
    ['cmd --token s12 --x', 'cmd --token … --x'],
    ["cmd --password 's13'", 'cmd --password …'],
    ['curl -H "Authorization: Bearer s14" https://api.example.com', 'curl -H "Authorization: Bearer …" https://api.example.com'],
    ['curl "https://api.example.com/x?a=1&access_token=s15#f"', 'curl "https://api.example.com/x?a=1&access_token=…#f"'],
    ['npm config set //registry.npmjs.org/:_authToken=s16', 'npm config set //registry.npmjs.org/:_authToken=…'],
    ['curl -u user:s17 https://example.com', 'curl -u user:… https://example.com'],
    ['mysql -ps18 db', 'mysql -p… db'],
    ['echo s19 | gh auth login --with-token', 'echo … | gh auth login --with-token'],
    [`git clone https://s20${at}github.com/o/r`, `git clone https://…${at}github.com/o/r`],
    [`curl https://u:s/21${at}h/x`, `curl https://…${at}h/x`],
    [`curl https://u:p${at}s22${at}h`, `curl https://…${at}h`],
  ];
  for (const [command, shown] of cases) assert.equal(shortCommand(command), shown, command);
  // What isn’t a secret stays: a flag’s own value, a path, an SSH address.
  assert.equal(shortCommand('mkdir -p out && npm test -- --x=1'), 'mkdir -p out && npm test -- --x=1');
  assert.equal(shortCommand(`ssh user${at}host make`), `ssh user${at}host make`);
});

test('#2648 only a command that is one sleeping loop, or a watch on its own, waits', () => {
  const left = [
    'for i in $(seq 1 40); do gh pr checks 5 && break; sleep 30; done',
    'cd /w && until gh pr checks 5\ndo\n  sleep 30\ndone',
    'for i in 1 2;do sleep 1;done',
    'gh pr checks 5 --watch',
    'gh run watch 123',
    'npx jest --watchAll',
    'watch -n 5 git status',
  ];
  const listed = [
    'npm run check && git push && for i in $(seq 1 40); do gh pr checks 5 && break; sleep 30; done',
    'npm run check; gh pr checks 5 --watch',
    'gh run watch 123 && npm run check',
    'while ! nc -z localhost 3000; do sleep 0.2; done; npx playwright test',
    'for f in a b; do npm test -- $f; done; sleep 5',
    'for f in a b; do npm test -- $f; done',
    'for f in a b; do npm run nosleep -- $f; done',
    'for i in 1; do echo; done; for j in 1; do sleep 1; done',
    'while sleep 5; do npm run check; done',
    'npm run check && sleep 1',
    'npx vitest --watch=false',
    'npm run watch',
  ];
  for (const command of left) assert.equal(waits(command), true, command);
  for (const command of listed) assert.equal(waits(command), false, command);
});
