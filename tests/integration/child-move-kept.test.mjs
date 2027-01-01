// What a temporary agent on another computer than its parent leaves that git ignores (#2594, #2592;
// server/remote/host/child-keep.mjs): its worktree is checked out from a cache, with no starter’s folder beside it, so
// all it leaves is its own and is kept where it worked, but for the copies of its parent’s saved rules Postbox wrote.

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { closeElsewhere, openElsewhere } from '../../server/child-move.mjs';
import { keptDir } from '../../server/remote/host/child-keep.mjs';
import { standInHost, standInHosts } from '../remote-stand-in-host.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { project, run } from './child-move-setup.mjs';

/** A project whose saved rules, which git ignores, go with each child, as do its ignored outputs. @param {string} dir */
function withRules(dir) {
  const repo = project(dir);
  writeFileSync(join(repo, '.gitignore'), 'out/\n**/.claude/settings.local.json\n');
  run(repo, 'add', '.gitignore');
  run(repo, 'commit', '-q', '-m', 'ignores');
  mkdirSync(join(repo, '.claude'));
  writeFileSync(join(repo, '.claude', 'settings.local.json'), '{"permissions":{"allow":["Bash(ls)"]}}\n');
  return repo;
}

/** A child of `repo` on `to`, which leaves a report git ignores: closed, it names only that, kept beside its worktree there. @param {any} e @param {string | null} from @param {string | null} to @param {string} repo */
async function leavesReport(e, from, to, repo) {
  const { place, back } = await openElsewhere(e, { from, to, folder: repo, name: 'th_1-brisk-otter', branch: 'postbox/brisk-otter' });
  // A child here of a host’s agent gets no saved rules from the host (child-sessions.md, “Where a child’s rules come from”).
  if (!from) assert.ok(readFileSync(join(place.folder, '.claude', 'settings.local.json'), 'utf8'), 'its parent’s saved rules came with it');
  mkdirSync(join(place.folder, 'out'));
  writeFileSync(join(place.folder, 'out', 'report.md'), 'what it found\n');
  const left = await closeElsewhere(e, { at: to, place, back, message: 'What @brisk-otter left' });
  assert.equal(left.why, undefined, left.why);
  assert.deepEqual(left.kept, { dir: keptDir(place.dir), files: ['out/'], more: 0 }, 'its report, and not the rules Postbox wrote');
  assert.equal(readFileSync(join(keptDir(place.dir), 'out', 'report.md'), 'utf8'), 'what it found\n');
  return place;
}

test('#2594 a child on a host, of a parent here, keeps on the host what it left that git ignores, and not its rules copy', async (t) => {
  const h = await standInHost(t);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmvk-') };
  const place = await leavesReport(e, null, 'h1', withRules(tempDir('pbmvk-')));
  assert.ok(place.dir.startsWith(join(realpathSync(h.home), 'postbox-work', 'children')), 'it worked, and kept, on the host');
});

test('#2594 a child here, of a parent on a host, keeps here what it left that git ignores, and not its rules copy', async (t) => {
  const h = await standInHost(t);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmvk-') };
  const place = await leavesReport(e, 'h1', null, withRules(h.home));
  assert.ok(place.dir.startsWith(realpathSync(e.root)), 'it worked, and kept, here');
});

test('#2594 a moved child whose folder git ignores keeps nothing of the empty folder Postbox made for it', async (t) => {
  const h = await standInHost(t);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmvk-') };
  const repo = withRules(tempDir('pbmvk-'));
  mkdirSync(join(repo, 'out', 'work'), { recursive: true }); // its parent works in a folder git ignores
  const { place, back } = await openElsewhere(e, {
    from: null,
    to: 'h1',
    folder: join(repo, 'out', 'work'),
    name: 'th_1-calm-heron',
    branch: 'postbox/calm-heron',
  });
  const left = await closeElsewhere(e, { at: 'h1', place, back, message: 'What @calm-heron left' });
  assert.equal(left.why, undefined, left.why);
  assert.equal(left.kept, undefined, 'nothing it made, so nothing kept');
});

test('#2594 a moved child leaves out only the rules copies Postbox wrote, at the top and its folder, and keeps its own of that name', async (t) => {
  const h = await standInHost(t);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmvk-') };
  const repo = withRules(tempDir('pbmvk-'));
  mkdirSync(join(repo, 'web', '.claude'));
  writeFileSync(join(repo, 'web', '.claude', 'settings.local.json'), '{"permissions":{"allow":["Bash(npm test)"]}}\n');
  const { place, back } = await openElsewhere(e, { from: null, to: 'h1', folder: join(repo, 'web'), name: 'th_1-calm-heron', branch: 'postbox/calm-heron' });
  assert.ok(readFileSync(join(place.folder, '.claude', 'settings.local.json'), 'utf8'), 'its folder’s rules came with it');
  mkdirSync(join(place.folder, 'tool', '.claude'), { recursive: true });
  writeFileSync(join(place.folder, 'tool', '.claude', 'settings.local.json'), '{"note":"its own"}\n');
  const left = await closeElsewhere(e, { at: 'h1', place, back, message: 'What @calm-heron left' });
  assert.equal(left.why, undefined, left.why);
  assert.deepEqual(left.kept?.files, ['web/tool/'], 'its own file of that name, and neither copy Postbox wrote');
});
