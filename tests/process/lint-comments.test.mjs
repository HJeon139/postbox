// tools/lint-comments.mjs against real git: what it reads from the checkout and from the merge base. Each case builds a
// throwaway repository. The pure parts are in tests/lint-comments.test.mjs.

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const lint = fileURLToPath(new URL('../../tools/lint-comments.mjs', import.meta.url));
const home = mkdtempSync(join(tmpdir(), 'pb-test-lint-comments-'));
after(() => rmSync(home, { recursive: true, force: true }));
// Git as a fresh install would be, whoever runs this.
writeFileSync(join(home, 'gitconfig'), '[user]\n\tname = Agent\n\temail = agent@example.com\n[init]\n\tdefaultBranch = main\n');
const env = { ...process.env, GIT_CONFIG_GLOBAL: join(home, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' };
delete env.CI;
delete env.BASE_REF;
delete env.BASE_SHA;

const essay = (/** @type {number} */ n) => `// ${Array.from({ length: n }, (_, i) => `w${i}`).join(' ')}\nexport const a = 1;\n`;

let count = 0;
/** A repository whose origin/main holds an old long comment and a doc with one section. */
function repo({ withOrigin = true } = {}) {
  const dir = join(home, `repo-${++count}`);
  mkdirSync(join(dir, 'server'), { recursive: true });
  const git = (/** @type {string[]} */ ...args) => execFileSync('git', args, { cwd: dir, env, stdio: 'pipe' }).toString();
  const write = (/** @type {string} */ path, /** @type {string} */ text) => writeFileSync(join(dir, path), text);
  const run = (extra = {}) => {
    const r = spawnSync(process.execPath, [lint], { cwd: dir, env: { ...env, ...extra }, encoding: 'utf8', timeout: 30_000 });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  };
  git('init', '-q');
  write('server/old.mjs', `${essay(150)}// Moved out of server/ref.mjs.\n`);
  write('server/ref.mjs', '// Why: doc.md, “The rule”.\n');
  write('doc.md', '# The rule\n');
  git('add', '.');
  git('commit', '-q', '-m', 'base');
  if (withOrigin) git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  return { dir, git, write, run };
}

test('lint-comments: an old long comment passes where it is, renamed, or moved out of a deleted file', () => {
  const { git, run, write } = repo();
  assert.deepEqual([run().status, /^lint-comments: no problems\.$/m.test(run().out)], [0, true]);
  git('mv', 'server/old.mjs', 'server/renamed.mjs');
  assert.equal(run().status, 0, run().out);
  git('rm', '-q', '-f', 'server/renamed.mjs');
  // Enough code of its own that git doesn’t take it for a rename.
  const code = Array.from({ length: 300 }, (_, i) => `export const other${i} = ${i};\n`).join('');
  write('server/new.mjs', `${code}${essay(150)}// Moved out of server/ref.mjs.\n`);
  git('add', '.');
  assert.match(git('diff', '-M', '--name-status', 'origin/main'), /^D\tserver\/old\.mjs$/m);
  assert.equal(run().status, 0, run().out);
});

test('lint-comments: a new long comment fails, and the count line is the one the pre-commit hook reads', () => {
  const { git, run, write } = repo();
  write('server/new.mjs', essay(130));
  git('add', '.');
  const r = run();
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /^server\/new\.mjs:1: a comment of 130 words, over the limit of 100, new or edited here$/m);
  assert.match(r.out, /may move or get shorter, not grow or be added/);
  assert.match(r.out, /^lint-comments: 1 problem\.$/m);
});

test('lint-comments: a new long comment fails in a change that cuts an old one by more', () => {
  const { git, run, write } = repo();
  write('server/old.mjs', 'export const a = 1;\n');
  write('server/new.mjs', essay(130).replaceAll(' w', ' n'));
  git('add', '.');
  const r = run();
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /^server\/new\.mjs:1: a comment of 130 words/m);
});

test('lint-comments: a new note of where code came from fails, beside an old one that passes', () => {
  const { git, run, write } = repo();
  write('server/new.mjs', '// What it does. Moved out of server/old.mjs.\nexport const b = 1;\n');
  git('add', '.');
  const r = run();
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /^server\/new\.mjs:1: “Moved out of server\/old\.mjs” is in git’s history$/m);
  assert.match(r.out, /^lint-comments: 1 problem\.$/m);
});

test('lint-comments: a renamed heading fails the comment that names it, in a file the change doesn’t touch', () => {
  const { run, write } = repo();
  write('doc.md', '# Another rule entirely\n');
  const r = run();
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /^server\/ref\.mjs:1: doc\.md doesn’t say “The rule”$/m);
});

test('lint-comments: a vendored file isn’t read, and neither is one deleted but not yet committed', () => {
  const { dir, git, run, write } = repo();
  mkdirSync(join(dir, 'app/kit/vendor'), { recursive: true });
  write('app/kit/vendor/lib.mjs', `// See gone.md, “Gone”. Moved from gone.mjs.\nexport const v = 1;\n${essay(200)}`);
  git('add', '.');
  assert.equal(run().status, 0, run().out);
  git('commit', '-q', '-m', 'vendored');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  rmSync(join(dir, 'server/old.mjs'));
  assert.equal(run().status, 0, run().out);
});

test('lint-comments: a link to a folder is skipped, even with a source file’s name', () => {
  const { dir, git, run } = repo();
  symlinkSync('server', join(dir, 'link.md'));
  symlinkSync('server', join(dir, 'link.mjs'));
  git('add', '.');
  assert.equal(run().status, 0, run().out);
});

test('lint-comments: a merge of main with a conflict isn’t blamed for main’s comments, only for what it adds', () => {
  const { git, run, write } = repo();
  git('switch', '-q', '-c', 'work');
  write('server/ref.mjs', '// Ours.\n');
  git('commit', '-q', '-am', 'ours');
  git('switch', '-q', 'main');
  write('server/ref.mjs', '// Theirs.\n');
  write('server/theirs.mjs', essay(160));
  git('add', '.');
  git('commit', '-q', '-m', 'theirs');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  git('switch', '-q', 'work');
  assert.throws(() => git('merge', '-q', 'main'), 'the merge conflicts');
  write('server/ref.mjs', '// See gone.md, “Gone”.\n');
  assert.equal(run().out.match(/server\/ref\.mjs:1:/g)?.length, 1, 'git lists a file in conflict once for each side');
  write('server/ref.mjs', '// Both.\n');
  git('add', '.');
  assert.equal(run().status, 0, run().out);
  write('server/new.mjs', essay(130));
  git('add', '.');
  assert.match(run().out, /^server\/new\.mjs:1: a comment of 130 words/m);
  assert.doesNotMatch(run().out, /theirs/);
});

test('lint-comments: with no base, references are still checked, and lengths fail in CI and are skipped elsewhere', () => {
  const { run, write } = repo({ withOrigin: false });
  assert.equal(run().status, 0, run().out);
  assert.match(run().out, /skipped, there is no origin\/main/);
  assert.equal(run({ CI: 'true' }).status, 1);
  assert.doesNotMatch(run({ CI: 'true' }).out, /no problems/);
  write('doc.md', '# Another\n');
  assert.equal(run().status, 1);
});
