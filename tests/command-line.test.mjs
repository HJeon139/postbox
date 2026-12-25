// A command line that goes into another agent’s prompt (#2648, server/command-line.mjs): common shapes of a secret are
// masked, and only a command that does nothing but wait is left out.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shortCommand, waits } from '../server/command-line.mjs';

// Written in two parts, so the privacy scan doesn’t take a URL’s user for an address.
const at = '@';

test('#2648 the common shapes of a secret are masked wherever they sit in the line', () => {
  const cases = [
    ['cd "/my dir" && FOO=s1 npm run check', 'npm run check'],
    ['A=1 && FOO=s1b npm test', 'npm test'],
    ['TOKEN=a\\ s2 cmd', 'cmd'],
    ['TOKEN="a\\"b s3" cmd', 'cmd'],
    ['ARR=(s4 b) cmd', 'cmd'],
    ['TOKEN=$(cat ~/.tok) cmd', 'cmd'],
    ['env TOKEN=s5 cmd', 'env TOKEN=… cmd'],
    ['export TOKEN=s6; cmd', 'export TOKEN=…; cmd'],
    ['cmd1 && FOO=s7 cmd2', 'cmd1 && FOO=… cmd2'],
    ['(TOKEN=s8 cmd)', '(TOKEN=… cmd)'],
    ['sudo TOKEN=s9 cmd', 'sudo TOKEN=… cmd'],
    ['docker run -e TOKEN=s10 img', 'docker run -e TOKEN=… img'],
    ['cmd --token=s11', 'cmd --token=…'],
    ['cmd --token s12 --x', 'cmd --token … --x'],
    ["cmd --password 's13'", 'cmd --password …'],
    ['curl -H "Authorization: Bearer s14" https://api.example.com', 'curl -H "Authorization: Bearer …" https://api.example.com'],
    ['curl "https://api.example.com/x?a=1&access_token=s15#f"', 'curl "https://api.example.com/x?a=1&access_token=…#f"'],
    ['npm config set //registry.npmjs.org/:_authToken=s16', 'npm config set //registry.npmjs.org/:_authToken=…'],
    ['curl -u user:s17 https://example.com', 'curl -u … https://example.com'],
    ['mysql -ps18 db', 'mysql -p… db'],
    ['echo s19 | gh auth login --with-token', 'echo … | gh auth login --with-token'],
    [`git clone https://s20${at}github.com/o/r`, `git clone https://…${at}github.com/o/r`],
    [`curl https://u:s/21${at}h/x`, `curl https://…${at}h/x`],
    [`curl https://u:p${at}s22${at}h`, `curl https://…${at}h`],
  ];
  for (const [command, shown] of cases) assert.equal(shortCommand(command), shown, command);
  // What isn’t a secret stays: a URL given to -u, a flag’s own value, a path, an SSH address.
  assert.equal(shortCommand('redis-cli -u redis://cache:6379 ping'), 'redis-cli -u redis://cache:6379 ping');
  assert.equal(shortCommand('mkdir -p out && npm test -- --x=1'), 'mkdir -p out && npm test -- --x=1');
  assert.equal(shortCommand(`ssh user${at}host make`), `ssh user${at}host make`);
});

test('#2648 everyday variants of those shapes are masked too', () => {
  const cases = [
    ['cmd --token="s30" --x', 'cmd --token=… --x'],
    ["cmd --password='s31'", 'cmd --password=…'],
    ['cmd --api-key=s32', 'cmd --api-key=…'],
    ['cmd --token "a\\"s33" --x', 'cmd --token … --x'],
    ['cmd --token -s34', 'cmd --token …'],
    ['cmd --pass s35', 'cmd --pass …'],
    ['echo -n s36 | docker login -u bob --password-stdin', 'echo -n … | docker login -u bob --password-stdin'],
    ["printf '%s' s37 | gh auth login --with-token", "printf '%s' … | gh auth login --with-token"],
    ['gh auth login --with-token <<< s38', 'gh auth login --with-token <<< …'],
    ['docker run -e "DBPASS=s39" img', 'docker run -e "DBPASS=…" img'],
    ['cmd ARR[0]=s40', 'cmd ARR[0]=…'],
    ['curl --user u:s41 https://h', 'curl --user … https://h'],
    ['curl --user=u:s42 https://h', 'curl --user=… https://h'],
    ['curl -su u:s43 https://h', 'curl -su … https://h'],
    ['curl -u s44: https://h', 'curl -u … https://h'],
    ['curl -u "u:a s45" https://h', 'curl -u … https://h'],
    ['curl -H "Authorization: Digest s46" https://h', 'curl -H "Authorization: Digest …" https://h'],
    ['http GET h Authorization:"Bearer s47"', 'http GET h Authorization:"Bearer …"'],
    ['curl -H "X-API-Key: s48" https://h', 'curl -H "X-API-Key: …" https://h'],
    ['cmd && X="a"\'s49\' y', 'cmd && X=… y'],
    // The shell’s own `${…}`, not a template.
    [`cmd && X=\${Y:-a s50} y`, 'cmd && X=… y'],
    ['cmd && X=$(cat $(ls s51)) y', 'cmd && X=… y'],
    ['docker login -p s52 registry', 'docker login -p … registry'],
    ['aws configure set aws_secret_access_key s53', 'aws configure set aws_secret_access_key …'],
    ['curl -d \'{"password": "s54"}\' https://h', 'curl -d \'{"password": …}\' https://h'],
    ['curl "https://h/x?key=s55&sig=s56"', 'curl "https://h/x?key=…&sig=…"'],
    [`./deploy AKIA${'S57'.padEnd(16, 'X')}`, './deploy …'],
    [`./deploy ghp_${'s58'.padEnd(36, 'a')}`, './deploy …'],
  ];
  for (const [command, shown] of cases) assert.equal(shortCommand(command), shown, command);
});

test('#2648 a program’s own way of taking a password is masked, for the programs agents commonly run', () => {
  const cases = [
    ['echo "machine h login bob password s70" >> ~/.netrc', 'echo … >> ~/.netrc'],
    ['grep -r "password s70b" logs', 'grep -r "password …" logs'],
    ['echo "token: s71" > c.yml', 'echo "token: …" > c.yml'],
    ['curl -d "{\\"api_key\\":\\"s72\\"}" https://h', 'curl -d "{\\"api_key\\":\\"…\\"}" https://h'],
    ['zip -P s73 a.zip f', 'zip -P … a.zip f'],
    ['7z x -ps74 a.7z', '7z x -p… a.7z'],
    ['openssl enc -aes-256-cbc -k s75 -in a', 'openssl enc -aes-256-cbc -k … -in a'],
    ['htpasswd -b f bob s76', 'htpasswd -b f bob …'],
    ['smbclient //h/s -U bob%s77', 'smbclient //h/s -U bob%…'],
    ['vault login s78', 'vault login …'],
    ['gh secret set DEPLOY --body s79', 'gh secret set DEPLOY --body …'],
    ['kubectl create secret generic s --from-literal=db=s80', 'kubectl create secret generic s --from-literal=db=…'],
    ['npm config set //registry.example/:_authToken s81', 'npm config set //registry.example/:_authToken …'],
    ['openssl rsa -in k -passin pass:s82', 'openssl rsa -in k -passin pass:…'],
    ['./deploy aB3dE5gH7jK9mN1pQ3rS5tU7vW9xY1zA3', './deploy …'],
  ];
  for (const [command, shown] of cases) assert.equal(shortCommand(command), shown, command);
});

test('#2648 a long word or line is cut before it’s read, so no shape reads past it', () => {
  const long = `npm run check -- ${'x'.repeat(7_900)} --token s60`;
  assert.equal(shortCommand(long), `npm run check -- ${'x'.repeat(82)}…`);
  // A value that crosses the 100 characters shown is masked whole.
  assert.equal(shortCommand(`${'a'.repeat(90)} --token ${'s'.repeat(300)}`), `${'a'.repeat(90)} --token …`);
});

test('#2648 only a command that is one sleeping loop, or a watch on its own, waits', () => {
  const left = [
    'for i in $(seq 1 40); do gh pr checks 5 && break; sleep 30; done',
    'cd /w && until gh pr checks 5\ndo\n  sleep 30\ndone',
    'for i in 1 2;do sleep 1;done',
    'for i in 1 2; do sleep 3; done;',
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
    'npx vitest run --watch false',
    'npx playwright test -g "the watch list"',
    'npm test -- -t "file watch works"',
    'for f in a b; do npm test -- "$f" || echo "will sleep now"; done',
    'npm run watch',
  ];
  for (const command of left) assert.equal(waits(command), true, command);
  for (const command of listed) assert.equal(waits(command), false, command);
});
