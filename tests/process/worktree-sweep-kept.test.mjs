// #2230 against real git: what else keeps a deleted agent’s worktree (server/adapters/worktree-sweep.mjs): a use of its
// folder by someone who’s still here, refs only it has, an answer git doesn’t give, and a folder Postbox didn’t make.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { excludePlugin, writeAgyPlugin } from '../../server/adapters/agy-plugin.mjs';
import { PLUGIN_DIR } from '../../server/adapters/agy-plugin-record.mjs';
import { eio } from '../outage-log.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { git, project } from './agent-worktree-fixture.mjs';
import { GONE, installed, keeps, LIVE, room } from './worktree-sweep-fixture.mjs';

/** Runs git, but for the commands whose arguments start so, which fail with nothing said. @param {string} first */
const failing = (first) =>
  /** @type {any} */ (
    (file, args, o, cb) => (args.join(' ').startsWith(first) ? cb(Object.assign(new Error('git'), { code: 128 }), '', '') : execFile(file, args, o, cb))
  );

test('#2230 a worktree that a project, an agent or a conversation still uses stays, named by a link too', async (t) => {
  const link = join(tempDir('pb-sweep-link-'), 'here');
  for (const [name, use] of /** @type {[string, (r: any) => void][]} */ ([
    ['project', (r) => r.store.emit('project', { id: 'pr_2', name: 'Next', folder: r.dir })],
    ['inside', (r) => r.store.emit('project', { id: 'pr_2', name: 'Next', folder: join(r.dir, 'docs') })],
    ['agent', (r) => r.store.emit('persona', { ...LIVE, folder: r.dir })],
    ['writes', (r) => r.store.emit('session', { id: 'se_1', threadId: 'c1', addDirs: [r.dir] })],
    ['reads', (r) => r.store.emit('session', { id: 'se_1', threadId: 'c1', readDirs: [r.dir] })],
    ['link', (r) => r.store.emit('project', { id: 'pr_2', name: 'Next', folder: link })],
  ])) {
    const r = await room(t, await project(`used-${name}`));
    if (name === 'link') await symlink(r.dir, link);
    use(r);
    await r.pass();
    assert.ok(existsSync(join(r.dir, 'README.md')), name);
  }
});

test('#2230 a folder in use counts however its case is typed, where the disk ignores case', async (t) => {
  const probe = tempDir('pb-Case-');
  if (!existsSync(probe.replace('pb-Case-', 'pb-case-'))) return t.skip('this disk tells case apart');
  const typed = (/** @type {string} */ dir) => join(dirname(dir), basename(dir).toUpperCase());
  for (const [name, folder] of /** @type {const} */ ([
    ['there', (d) => typed(d)],
    ['not made yet', (d) => join(typed(d), 'Docs', 'new')],
  ])) {
    const r = await room(t, await project(`case-${name.length}`));
    r.store.emit('project', { id: 'pr_2', name: 'Next', folder: folder(r.dir) });
    await r.pass();
    assert.ok(existsSync(join(r.dir, 'README.md')), name);
  }
});

test('#2230 a commit only the worktree’s own refs name keeps it', async (t) => {
  for (const ref of ['refs/worktree/wip', 'refs/bisect/good-1', 'refs/rewritten/onto']) {
    const r = await room(t, await project(`ref-${ref.split('/')[1]}`));
    await writeFile(join(r.dir, 'README.md'), 'kept aside\n');
    git(r.dir, ['update-ref', ref, git(r.dir, ['stash', 'create']).trim()]);
    git(r.dir, ['checkout', '-q', '--', 'README.md']);
    await keeps(r, /refs of its own/);
  }
});

test('#2230 each question git doesn’t answer keeps it', async (t) => {
  const questions = [
    'status',
    'ls-files --stage',
    'ls-files -z -- :(top) ',
    'rev-list --walk-reflogs HEAD',
    'rev-list --walk-reflogs --branches',
    'rev-list --count',
    'for-each-ref',
  ];
  for (const [i, question] of questions.entries()) {
    const r = await room(t, await project(`mute-${i}`));
    if (question === 'rev-list --count') {
      // A commit its own log alone names, so that git is asked whether a ref has it.
      git(r.dir, ['checkout', '-q', '--detach']);
      await r.commit('loose.txt', 'loose\n');
      git(r.dir, ['checkout', '-q', r.branch]);
    }
    const said = await r.pass({ exec: failing(question) });
    assert.ok(existsSync(join(r.dir, 'README.md')), `${question}: ${said}`);
  }
});

test('#2230 the rest of a range of picks keeps it', async (t) => {
  const r = await room(t, await project('picks'));
  await mkdir(join(git(r.dir, ['rev-parse', '--absolute-git-dir']).trim(), 'sequencer'));
  await keeps(r, /git keeps sequencer/);
});

test('#2230 only a worktree Postbox made for that agent goes: by its branch, its folder’s name, and no linked folder', async (t) => {
  const other = await room(t, await project('branch'));
  git(other.dir, ['checkout', '-q', '-b', other.branch.replace(GONE.id, 'pe_another')]);
  await keeps(other, /not on the branch Postbox made/);

  const named = await room(t, await project('name'));
  const mine = join(dirname(named.dir), `${GONE.id}-feature`);
  git(named.p.folder, ['worktree', 'move', named.dir, mine]);
  await named.pass();
  assert.ok(existsSync(join(mine, 'README.md')), 'a name without the repository’s hash');

  const linked = await room(t, await project('linked'));
  const folder = dirname(linked.dir);
  const away = join(tempDir('pb-sweep-away-'), 'theirs');
  await rename(folder, away);
  git(linked.p.folder, ['worktree', 'repair', linked.dir.replace(folder, away)]);
  await symlink(away, folder);
  await linked.pass();
  assert.ok(existsSync(join(linked.dir.replace(folder, away), 'README.md')), 'a link leads to someone’s own');
});

test('#2230 a file named node_modules, and one put beside Postbox’s plugin, keep it', async (t) => {
  const r = await room(t, await project('files'));
  await r.commit('.gitignore', 'node_modules\n');
  await writeFile(join(r.dir, 'node_modules'), 'a file\n');
  await keeps(r, /it holds node_modules/, 'node_modules');
  await rm(join(r.dir, 'node_modules'));
  await excludePlugin(r.dir);
  await writeAgyPlugin(join(r.dir, PLUGIN_DIR), { 'mcp_config.json': '{}\n' }, r.workRoot);
  await writeFile(join(r.dir, PLUGIN_DIR, 'notes.md'), 'mine\n');
  await keeps(r, /which git doesn’t keep/, join(PLUGIN_DIR, 'notes.md'));
});

test('#2230 a worktree that’s a link to someone’s own, and a deletion nobody committed, are left as they are', async (t) => {
  const r = await room(t, await project('a-link'));
  const away = join(tempDir('pb-sweep-own-'), 'theirs');
  git(r.p.folder, ['worktree', 'move', r.dir, away]);
  await symlink(away, r.dir);
  const said = await r.pass();
  assert.ok(existsSync(join(away, 'README.md')), said);

  const deleted = await room(t, await project('deletion'));
  await rm(join(deleted.dir, 'README.md'));
  await keeps(deleted, /aren’t committed/);
});

/** Runs a pass whose git is killed as it removes the worktree, with only `lost` gone. */
const cutOff = (/** @type {any} */ r, /** @type {string[]} */ lost) =>
  r.pass({
    exec: async (file, args, o, cb) => {
      if (!args.join(' ').startsWith('worktree remove')) return execFile(file, args, o, cb);
      for (const name of lost) await rm(join(r.dir, name), { recursive: true });
      cb(Object.assign(new Error('timed out'), { code: null, killed: true, signal: 'SIGTERM' }), '', '');
    },
  });

test('#2230 a repository made where a removal was cut off keeps the folder', async (t) => {
  const r = await room(t, await project('made-there'));
  await cutOff(r, ['.git', 'README.md']);
  git(r.dir, ['init', '-q']);
  const said = await r.pass();
  assert.ok(existsSync(join(r.dir, '.git', 'HEAD')), said);
});

test('#2230 a file only git’s index has keeps what a cut-off removal left', async (t) => {
  const r = await room(t, await project('index-only'));
  await cutOff(r, ['README.md']);
  await writeFile(join(r.dir, 'added.txt'), 'only in the index\n');
  git(r.dir, ['add', 'added.txt']);
  await rm(join(r.dir, 'added.txt'));
  const said = await r.pass();
  assert.match(said, /aren’t committed/);
  assert.equal(git(r.dir, ['show', ':added.txt']), 'only in the index\n');
});

test('#2230 while Postbox can’t save, no worktree is opened or marked: a Retry may bring its agent back', async (t) => {
  const r = await room(t, await project('closed'));
  await r.store.flush();
  r.store.fail(eio());
  let opened = 0;
  const exec = /** @type {any} */ ((file, args, o, cb) => ++opened && execFile(file, args, o, cb));
  await r.pass({ exec });
  assert.equal(opened, 0);
  assert.ok(existsSync(join(r.dir, 'README.md')) && !existsSync(`${r.dir}.removing`));
});

test('#2230 an agent back before the rest of a cut-off removal is deleted keeps what’s left', async (t) => {
  const r = await room(t, await project('back'));
  await installed(r);
  await cutOff(r, ['README.md']);
  const flush = r.store.flush.bind(r.store);
  r.store.flush = async () => {
    await flush();
    r.store.emit('persona', GONE);
  };
  await r.pass();
  assert.ok(existsSync(join(r.dir, 'node_modules')));
});
