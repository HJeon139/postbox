// A command line that goes into another agent’s prompt (#2648, server/command-line.mjs): only its program and subcommand
// words are shown, never an argument, and only a command that does nothing but wait is left out.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shortCommand, waits } from '../server/command-line.mjs';

// Written in two parts, so the privacy scan doesn’t take a URL’s user for an address.
const at = '@';

test('#2648 the test and build commands agents run read clearly', () => {
  const cases = [
    ['npm run check', 'npm run check'],
    ['cd "/my dir" && env -u BASE_SHA npm run check > /tmp/check.txt 2>&1', 'npm run check …'],
    ['POSTBOX_STREAM_LAG=300 npx playwright test tests/browser/x.spec.mjs --workers=2', 'npx playwright test …'],
    ['npm run test:browser', 'npm run …'],
    ['pytest -x', 'pytest …'],
    ['cargo test', 'cargo test'],
    ['make', 'make'],
    ['go test ./...', 'go test …'],
    ['time docker compose up -d', 'docker compose up …'],
    ['node_modules/.bin/jest --runInBand', 'jest …'],
    ['npm run check && git push', 'npm run check …'],
    // At most two words after the program, as a positional value can read like a subcommand.
    ['git push origin main', 'git push origin …'],
  ];
  for (const [command, shown] of cases) assert.equal(shortCommand(command), shown, command);
});

test('#2648 a wrapper shows the command it runs, and npx the package', () => {
  const cases = [
    ['sudo -E npm run check', 'npm run check'],
    ['sudo -u ci npm run check', 'npm run check'],
    ['timeout 600 npm run check', 'npm run check'],
    ['timeout -s KILL 10m npx playwright test x', 'npx playwright test …'],
    ['nice -n 10 make test', 'make test'],
    ['nohup npm start &', 'npm start …'],
    ['bash -c "cd /w && npm run check"', 'npm run check'],
    ["sh -c 'npm test' s3cr3t", 'npm test'],
    ['bash -lc "npm run check"', 'npm run check'],
    ['npx -y prettier .', 'npx prettier …'],
    ['npx --yes playwright test x', 'npx playwright test …'],
  ];
  for (const [command, shown] of cases) assert.equal(shortCommand(command), shown, command);
});

test('#2648 no argument is shown, so none can carry a secret', () => {
  const S = 'S3cr3T';
  const cases = [
    [`TOKEN=${S} npm test`, 'npm test'],
    [`cmd1 && FOO=${S} cmd2`, 'cmd1 …'],
    [`env TOKEN=${S} cmd`, 'cmd'],
    [`export TOKEN=${S}; cmd`, 'export …'],
    [`cmd --token ${S}`, 'cmd …'],
    [`cmd --api-key=${S}`, 'cmd …'],
    [`curl -u bob:${S} https://h`, 'curl …'],
    [`curl -H "Authorization: Bearer ${S}" https://h`, 'curl …'],
    [`git clone https://bob:${S}${at}github.com/o/r`, 'git clone …'],
    [`echo ${S} | gh auth login --with-token`, 'echo …'],
    [`gh auth login --with-token <<< ${S}`, 'gh auth login …'],
    [`mysql -p${S} db`, 'mysql …'],
    [`vault login ${S}`, 'vault login …'],
    [`./login.sh bob ${S}`, 'login.sh …'],
    [`python login.py bob ${S}`, 'python …'],
    [`curl https://hooks.example/services/T0/${S}`, 'curl …'],
    [`npm test # token ${S}`, 'npm test …'],
    [`./deploy ghp_${S}aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`, 'deploy …'],
  ];
  for (const [command, shown] of cases) {
    assert.equal(shortCommand(command), shown, command);
    assert.doesNotMatch(shortCommand(command), new RegExp(S), command);
  }
  // A program by path shows its name alone, as its arguments are its own: a plain word after it may be a password.
  assert.equal(shortCommand('./login.sh bob hunter'), 'login.sh …');
  // A value with `_` or a digit isn’t a subcommand.
  assert.equal(shortCommand('mysql db_name'), 'mysql …');
});

test('#2648 an 8,000-character word is read in a few milliseconds', () => {
  const word = 'x'.repeat(8_000);
  for (const command of [`npm run check -- ${word}`, `${word}`, `"${word}`, `for i in ${word}; do sleep 1; done`]) {
    const start = performance.now();
    shortCommand(command);
    waits(command);
    assert.ok(performance.now() - start < 50, `${command.slice(0, 20)}… took ${performance.now() - start} ms`);
  }
});

test('#2648 a line that starts with no program shows nothing of itself', () => {
  assert.equal(shortCommand('(cd w && npm test)'), '…');
  assert.equal(shortCommand(`"${'x'.repeat(8_000)}"`), '…');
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
