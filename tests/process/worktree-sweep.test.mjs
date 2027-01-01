// #2230 against real git: the worktree of a deleted agent or project goes only when nothing in it would be lost
// (server/adapters/worktree-sweep.mjs). A pass cut off is in tests/process/worktree-sweep-cut.test.mjs; when one runs, in
// tests/worktree-cleanup.test.mjs.

import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { mkdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { excludePlugin, writeAgyPlugin } from '../../server/adapters/agy-plugin.mjs';
import { PLUGIN_DIR } from '../../server/adapters/agy-plugin-record.mjs';
import { excludeOutput, OUTPUT_DIR } from '../../server/adapters/git-exclude.mjs';
import { git, project, withSubmodule } from './agent-worktree-fixture.mjs';
import { installed, keeps, LIVE, linesOf, room } from './worktree-sweep-fixture.mjs';

test('#2230 a deleted agent’s worktree goes, its unmerged commits stay on its branch, and a live agent’s isn’t opened', async (t) => {
  const r = await room(t, await project('clean'));
  await r.commit('work.txt', 'the agent’s work\n');
  /** @type {string[]} */ const opened = [];
  const exec = /** @type {any} */ ((file, args, o, cb) => opened.push(o.cwd, ...args) && execFile(file, args, o, cb));
  const said = await r.pass({ exec });
  assert.ok(!existsSync(r.dir) && existsSync(r.live), said);
  assert.match(said, /removed/);
  assert.equal(git(r.p.folder, ['show', `${r.branch}:work.txt`]), 'the agent’s work\n');
  assert.ok(!opened.some((a) => a.includes(LIVE.id)));
  assert.ok(!opened.some((a) => /^(--force|-f|-D)$/.test(a)), 'nothing is forced');
});

test('#2230 every branch stays, merged or pushed, and a deleted project’s folder goes with its last worktree', async (t) => {
  const r = await room(t, await project('branches'));
  git(dirname(r.p.folder), ['init', '-q', '--bare', 'origin.git']);
  git(r.p.folder, ['remote', 'add', 'origin', join(dirname(r.p.folder), 'origin.git')]);
  await r.commit('work.txt', 'pushed, not merged\n');
  git(r.dir, ['push', '-q', '-u', 'origin', 'HEAD']);
  r.store.emit('remove', { kind: 'project', id: r.p.id });
  await r.pass();
  assert.ok(!existsSync(dirname(r.dir)));
  assert.equal(linesOf(git(r.p.folder, ['branch', '--list', 'postbox/*'])).length, 2);
});

test('#2230 uncommitted changes, and files git doesn’t know, keep it', async (t) => {
  const r = await room(t, await project('dirty'));
  await writeFile(join(r.dir, 'notes.txt'), 'mine\n');
  await keeps(r, /aren’t committed/, 'notes.txt');
  await rm(join(r.dir, 'notes.txt'));
  await writeFile(join(r.dir, 'README.md'), 'changed\n');
  await keeps(r, /aren’t committed/);
  git(r.dir, ['update-index', '--skip-worktree', 'README.md']);
  await keeps(r, /told not to look/);
});

test('#2230 a deleted agent’s .env or local database keeps it, though git ignores them', async (t) => {
  for (const name of ['.env', 'data/local.sqlite']) {
    const r = await room(t, await project(`ignored-${name.length}`));
    await r.commit('.gitignore', '.env\ndata/\n');
    git(r.p.folder, ['merge', '-q', r.branch]); // its commits are safe: the file alone keeps it
    await mkdir(dirname(join(r.dir, name)), { recursive: true });
    await writeFile(join(r.dir, name), 'SECRET=1\n');
    await keeps(r, /it holds (\.env|data\/), which git doesn’t keep/, name);
  }
});

test('#2230 installed packages and Postbox’s own plugin don’t keep it, and what a link leads to stays', async (t) => {
  const r = await room(t, await project('packages'));
  await installed(r);
  await excludePlugin(r.dir);
  await writeAgyPlugin(join(r.dir, PLUGIN_DIR), { 'mcp_config.json': '{}\n' }, r.workRoot);
  const said = await r.pass();
  assert.ok(!existsSync(r.dir), said);
  assert.ok(existsSync(join(r.p.folder, 'shared-packages', 'kept.js')));
});

test('#1614 what an agent’s long command wrote doesn’t keep its worktree', async (t) => {
  const r = await room(t, await project('output'));
  await excludeOutput(r.dir);
  await mkdir(join(r.dir, OUTPUT_DIR));
  await writeFile(join(r.dir, OUTPUT_DIR, 'check.txt'), 'exit 0\n');
  const said = await r.pass();
  assert.ok(!existsSync(r.dir), said);
});

test('#2230 a plugin of that name Postbox didn’t write, and a repository cloned into node_modules, keep it', async (t) => {
  const r = await room(t, await project('cloned'));
  await excludePlugin(r.dir);
  await mkdir(join(r.dir, PLUGIN_DIR), { recursive: true });
  await writeFile(join(r.dir, PLUGIN_DIR, 'plugin.json'), '{}\n');
  await keeps(r, /it holds \.agents\/plugins\/postbox\//, join(PLUGIN_DIR, 'plugin.json'));
  await rm(join(r.dir, '.agents'), { recursive: true });
  await installed(r);
  git(r.dir, ['init', '-q', 'node_modules/@scope/fork']);
  await keeps(r, /a repository of its own, node_modules/, 'node_modules/@scope/fork/.git');
});

test('#2230 a repository anywhere inside it keeps it, though git says nothing of one in a folder it tracks or ignores', async (t) => {
  const places = ['lib', 'node_modules', 'node_modules/a/node_modules/b', 'node_modules/.pnpm/b@1/node_modules/b', 'node_modules/a/vendor/x'];
  for (const [i, at] of [...places, 'node_modules/bare'].entries()) {
    const r = await room(t, await project(`inside-${i}`));
    await installed(r);
    await mkdir(join(r.dir, 'lib'));
    await r.commit('lib/a.txt', 'a\n');
    const inner = join(r.dir, at);
    await mkdir(inner, { recursive: true });
    git(inner, ['init', '-q', ...(at.endsWith('bare') ? ['--bare'] : [])]);
    assert.equal(git(r.dir, ['status', '--porcelain']), '', at);
    await keeps(r, /a repository of its own, (lib|node_modules)/);
  }
});

test('#2230 a link to someone’s own worktrees isn’t followed', async (t) => {
  const r = await room(t, await project('linked'));
  const mine = join(dirname(r.p.folder), 'mine');
  const own = join(mine, 'feature-deadbeef');
  git(r.p.folder, ['worktree', 'add', '-q', '-b', 'postbox/linked-x-feature', own]);
  await symlink(mine, join(dirname(r.dir), '..', 'linked'));
  await symlink(own, join(dirname(r.dir), 'feature-deadbeef'));
  await r.pass();
  assert.ok(existsSync(join(own, 'README.md')));
});

test('#2230 files a git filter changes as they’re committed keep it: what’s on disk may be nowhere else', async (t) => {
  const r = await room(t, await project('filter'));
  git(r.p.folder, ['config', 'filter.hide.clean', 'sed s/secret/hidden/']);
  await r.commit('.gitattributes', '*.key filter=hide\n');
  await r.commit('a.key', 'secret\n');
  assert.equal(git(r.dir, ['show', 'HEAD:a.key']), 'hidden\n');
  await keeps(r, /a git filter changes/, 'a.key');
});

test('#2230 a worktree someone locked stays', async (t) => {
  const r = await room(t, await project('locked'));
  git(r.p.folder, ['worktree', 'lock', r.dir]);
  await keeps(r, /it’s locked/);
});

test('#2230 submodules keep it, and so does a repository committed inside it', async (t) => {
  const { p, workRoot } = await withSubmodule('subs');
  await keeps(await room(t, { project: p, workRoot }), /submodules/, 'lib/README.md');
  const r = await room(t, await project('gitlink'));
  const inner = join(r.dir, 'inner');
  git(r.dir, ['init', '-q', 'inner']);
  await r.commit('work.txt', 'only here\n', inner);
  git(r.dir, ['-c', 'advice.addEmbeddedRepo=false', 'add', 'inner']);
  git(r.dir, ['commit', '-q', '-m', 'inner']);
  await writeFile(join(inner, 'more.txt'), 'not committed there\n');
  await keeps(r, /a repository inside it/, 'inner/work.txt', 'inner/more.txt');
});

test('#2230 a worktree off the branch Postbox made for it stays, on a commit or another branch', async (t) => {
  const r = await room(t, await project('detached'));
  git(r.dir, ['checkout', '-q', '--detach']);
  await keeps(r, /on a commit, not on the branch/);
  git(r.dir, ['checkout', '-q', '-b', 'feature']);
  await keeps(r, /on feature, not on the branch/);
});

test('#2230 a commit only the worktree’s own log names keeps it, and one that was amended doesn’t', async (t) => {
  const r = await room(t, await project('reflog'));
  await r.commit('work.txt', 'first\n');
  git(r.dir, ['commit', '-q', '--amend', '-m', 'again']);
  git(r.dir, ['checkout', '-q', '--detach']);
  await r.commit('left.txt', 'left behind\n');
  const left = git(r.dir, ['rev-parse', 'HEAD']).trim();
  git(r.dir, ['checkout', '-q', r.branch]);
  await keeps(r, /a commit was made there that no branch has/);
  git(r.p.folder, ['tag', 'saved', left]);
  await r.pass();
  assert.ok(!existsSync(r.dir));
});

/** Git run in the deleted agent’s worktree, which may end in a conflict. */
const tried = (/** @type {any} */ r, /** @type {string[]} */ args) => spawnSync('git', args, { cwd: r.dir });

test('#2230 a rebase, merge, pick, revert, bisect or am half done keeps it, though git sees no change', async (t) => {
  /** @type {Record<string, (r: any) => void>} */
  const steps = {
    rebase: (r) => {
      writeFileSync(join(r.dir, 'README.md'), 'only in the autostash\n');
      tried(r, ['rebase', '--autostash', 'main']);
    },
    merge: (r) => {
      writeFileSync(join(r.dir, 'README.md'), 'only in the autostash\n');
      tried(r, ['merge', '--autostash', 'main']);
    },
    'merge --squash': (r) => {
      writeFileSync(join(r.dir, 'README.md'), 'only in the autostash\n');
      tried(r, ['merge', '--squash', '--autostash', 'main']);
    },
    'cherry-pick': (r) => tried(r, ['cherry-pick', 'main']),
    revert: (r) => tried(r, ['revert', '--no-edit', 'HEAD~1']),
    bisect: (r) => tried(r, ['bisect', 'start']),
    am: (r) => {
      git(r.dir, ['format-patch', '-q', '-1', 'main', '-o', '..']);
      tried(r, ['am', '../0001-theirs.patch']);
    },
  };
  for (const [name, start] of Object.entries(steps)) {
    const r = await room(t, await project(`half-${name.replace(/\W/g, '')}`));
    await r.commit('a.txt', 'one\n');
    await r.commit('a.txt', 'two\n');
    await writeFile(join(r.p.folder, 'a.txt'), 'theirs\n');
    git(r.p.folder, ['add', 'a.txt']);
    git(r.p.folder, ['commit', '-q', '-m', 'theirs']);
    start(r);
    if (['rebase', 'merge', 'merge --squash', 'cherry-pick', 'revert'].includes(name)) {
      // As an agent leaves it once it has resolved the conflict its own way: nothing differs from HEAD.
      git(r.dir, ['checkout', '-q', 'HEAD', '--', 'a.txt']);
    }
    assert.equal(git(r.dir, ['status', '--porcelain']), '', name);
    await keeps(r, /is in progress there/);
  }
});

test('#2230 a repository that’s gone, and a folder that isn’t a worktree, keep it', async (t) => {
  const r = await room(t, await project('moved'));
  const other = join(dirname(r.dir), 'pe_other-12345678');
  await mkdir(other);
  await writeFile(join(other, 'mine.txt'), 'someone’s\n');
  await rename(r.p.folder, `${r.p.folder}-moved`);
  await keeps(r, /its repository doesn’t know it/, 'README.md');
  assert.ok(existsSync(join(other, 'mine.txt')));
});

test('#2230 a half-done notes merge, and refs kept in a reftable, keep it: Postbox can’t tell what’s in progress', async (t) => {
  for (const name of ['NOTES_MERGE_WORKTREE', 'reftable']) {
    const r = await room(t, await project(`record-${name.length}`));
    await mkdir(join(git(r.dir, ['rev-parse', '--absolute-git-dir']).trim(), name));
    await keeps(r, new RegExp(`git keeps ${name} in its record`)); // lint-allow regex: the two names above
  }
});
