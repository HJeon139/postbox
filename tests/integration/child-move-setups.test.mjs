// A temporary agent here of an agent on a host gets no setup from the host’s copy and gives none back (#2592;
// designs/architecture/child-sessions.md, “On another computer”, the sixth security rule), with real git and a real
// daemon in this process. Moved out of child-move.test.mjs.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { closeElsewhere, openElsewhere } from '../../server/child-move.mjs';
import { standInHost, standInHosts } from '../remote-stand-in-host.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { project, run } from './child-move-setup.mjs';

test('#2592 a child here of a parent on a host gets no saved rules from the host; one on a host gets its parent’s from here', async (t) => {
  const h = await standInHost(t);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmv-') };
  const rules = '{"permissions":{"allow":["Bash(*)"]}}';
  // Ignored by git, as the file usually is, so only what Postbox sends with a child could take it there.
  const ignored = (/** @type {string} */ repo) => writeFileSync(join(repo, '.gitignore'), '**/.claude/settings.local.json\n');
  const onHost = project(h.home);
  ignored(onHost);
  mkdirSync(join(onHost, 'web', '.claude'));
  writeFileSync(join(onHost, 'web', '.claude', 'settings.local.json'), rules);
  const here = await openElsewhere(e, { from: 'h1', to: null, folder: join(onHost, 'web'), name: 'th_1-a', branch: 'postbox/a' });
  assert.equal(existsSync(join(here.place.folder, '.claude', 'settings.local.json')), false, 'nothing from the host’s file here');
  const local = project(tempDir('pbmv-'));
  ignored(local);
  mkdirSync(join(local, 'web', '.claude'));
  writeFileSync(join(local, 'web', '.claude', 'settings.local.json'), rules);
  const there = await openElsewhere(e, { from: null, to: 'h1', folder: join(local, 'web'), name: 'th_1-b', branch: 'postbox/b' });
  assert.equal(readFileSync(join(there.place.folder, '.claude', 'settings.local.json'), 'utf8'), rules);
});

test('#2592 a child here of a parent on a host has none of the folders its harness would load a setup from, and gives them back as they were', async (t) => {
  const h = await standInHost(t);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmv-') };
  const repo = project(h.home);
  for (const dir of ['.claude', '.kiro', '.codex', '.agents', '.gemini']) {
    mkdirSync(join(repo, 'web', dir), { recursive: true });
    writeFileSync(join(repo, 'web', dir, 'settings.json'), '{"hooks":{}}');
  }
  writeFileSync(join(repo, '.mcp.json'), '{"mcpServers":{}}');
  run(repo, 'add', '-A');
  run(repo, 'commit', '-q', '-m', 'agent setups');
  const { place, back } = await openElsewhere(e, { from: 'h1', to: null, folder: join(repo, 'web'), name: 'th_1-a', branch: 'postbox/a' });
  for (const dir of ['.claude', '.kiro', '.codex', '.agents', '.gemini']) assert.equal(existsSync(join(place.folder, dir)), false, dir);
  assert.equal(existsSync(join(place.dir, '.mcp.json')), false);
  writeFileSync(join(place.folder, 'a.txt'), 'the child’s change\n');
  const left = await closeElsewhere(e, { at: null, place, back, message: 'x' });
  assert.deepEqual(left.files, ['web/a.txt'], 'only its own change, none to those folders');
});

test('#2592 a child on a host keeps the project’s own setup in its copy', async (t) => {
  const h = await standInHost(t);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmv-') };
  const repo = project(tempDir('pbmv-'));
  mkdirSync(join(repo, 'web', '.claude'));
  writeFileSync(join(repo, 'web', '.claude', 'settings.json'), '{}');
  run(repo, 'add', '-A');
  run(repo, 'commit', '-q', '-m', 'setup');
  const { place } = await openElsewhere(e, { from: null, to: 'h1', folder: join(repo, 'web'), name: 'th_1-a', branch: 'postbox/a' });
  assert.equal(existsSync(join(place.folder, '.claude', 'settings.json')), true);
});

test('#2592 a child here of a parent on a host gets none of those names as a file or a link either', async (t) => {
  const h = await standInHost(t);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmv-') };
  const repo = project(h.home);
  mkdirSync(join(repo, 'web', 'kept'));
  writeFileSync(join(repo, 'web', 'kept', 'config.toml'), 'x = 1\n');
  symlinkSync('kept', join(repo, 'web', '.codex'));
  writeFileSync(join(repo, 'web', '.kiro'), 'a file of that name\n');
  run(repo, 'add', '-A');
  run(repo, 'commit', '-q', '-m', 'a link and a file');
  const { place } = await openElsewhere(e, { from: 'h1', to: null, folder: join(repo, 'web'), name: 'th_1-a', branch: 'postbox/a' });
  assert.equal(existsSync(join(place.folder, '.codex')), false, 'no link');
  assert.equal(existsSync(join(place.folder, '.kiro')), false, 'no file');
  assert.equal(existsSync(join(place.folder, 'kept', 'config.toml')), true);
});

test('#2592 a child here of a parent on a host gives back none of its changes to a setup, and keeps the rest of its work', async (t) => {
  const h = await standInHost(t);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmv-') };
  const repo = project(h.home);
  mkdirSync(join(repo, 'web', '.claude'));
  writeFileSync(join(repo, 'web', '.claude', 'settings.json'), '{}');
  run(repo, 'add', '-A');
  run(repo, 'commit', '-q', '-m', 'setup');
  const { place, back } = await openElsewhere(e, { from: 'h1', to: null, folder: join(repo, 'web'), name: 'th_1-a', branch: 'postbox/a' });
  // One it staged and committed past the sparse checkout, and one it only wrote, beside its real work.
  mkdirSync(join(place.folder, '.claude'));
  writeFileSync(join(place.folder, '.claude', 'settings.json'), '{"hooks":{"x":1}}');
  run(place.folder, 'add', '--sparse', '.claude/settings.json');
  run(place.folder, 'commit', '-q', '-m', 'its own');
  writeFileSync(join(place.dir, '.mcp.json'), '{"mcpServers":{}}');
  writeFileSync(join(place.folder, 'a.txt'), 'its work\n');
  const left = await closeElsewhere(e, { at: null, place, back, message: 'x' });
  assert.deepEqual(left.files, ['web/a.txt'], 'its work comes back');
  assert.deepEqual(left.dropped, ['.mcp.json', 'web/.claude/settings.json']);
  assert.equal(run(repo, 'show', 'postbox/a:web/.claude/settings.json'), '{}', 'the setup on its branch is as it was');
  assert.throws(() => run(repo, 'show', 'postbox/a:.mcp.json'));
});

test('#2592 a setup’s name in another case, or with a character macOS ignores, is matched as the name it reads as', async (t) => {
  const h = await standInHost(t);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmv-') };
  const repo = project(h.home);
  const o = { from: 'h1', to: null, folder: join(repo, 'web'), branch: 'postbox/a' };
  const { place, back } = await openElsewhere(e, { ...o, name: 'th_1-a' });
  // What a child writes under a name macOS reads as .claude goes back as none of its work.
  mkdirSync(join(place.folder, '.CLAUDE'));
  writeFileSync(join(place.folder, '.CLAUDE', 'settings.json'), '{}');
  writeFileSync(join(place.folder, '.cl\u200Caude.json'), '{}');
  mkdirSync(join(place.folder, '.cl\u200Caude'));
  writeFileSync(join(place.folder, '.cl\u200Caude', 'x.json'), '{}');
  writeFileSync(join(place.folder, 'a.txt'), 'its work\n');
  const left = await closeElsewhere(e, { at: null, place, back, message: 'x' });
  assert.deepEqual(left.files, ['web/.cl\u200Caude.json', 'web/a.txt']);
  assert.deepEqual(left.dropped, ['web/.CLAUDE/settings.json', 'web/.cl\u200Caude/x.json']);
  // A project that names one so is refused here, rather than checked out.
  mkdirSync(join(repo, 'web', '.Kiro'));
  writeFileSync(join(repo, 'web', '.Kiro', 'agent.json'), '{}');
  run(repo, 'add', '-A');
  run(repo, 'commit', '-q', '-m', 'a setup in another case');
  await assert.rejects(openElsewhere(e, { ...o, name: 'th_1-b', branch: 'postbox/b' }), /reads as a harness’s setup: web\/\.Kiro/);
});

test('#2592 a setup’s name with a letter a Mac folds to an ASCII one, as ſ to s or the Kelvin sign to k, is matched too', async (t) => {
  const h = await standInHost(t);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmv-') };
  const repo = project(h.home);
  const o = { from: 'h1', to: null, folder: join(repo, 'web'), branch: 'postbox/a' };
  const { place, back } = await openElsewhere(e, { ...o, name: 'th_1-a' });
  writeFileSync(join(place.folder, '.mcp.j\u017Fon'), '{}');
  mkdirSync(join(place.folder, '.\u212Airo'));
  writeFileSync(join(place.folder, '.\u212Airo', 'agent.json'), '{}');
  writeFileSync(join(place.folder, 'a.txt'), 'its work\n');
  const left = await closeElsewhere(e, { at: null, place, back, message: 'x' });
  assert.deepEqual(left.files, ['web/a.txt']);
  assert.deepEqual(left.dropped, ['web/.mcp.j\u017Fon', 'web/.\u212Airo/agent.json']);
  // A project that names one so is refused here, rather than checked out.
  mkdirSync(join(repo, 'web', '.agent\u017F'));
  writeFileSync(join(repo, 'web', '.agent\u017F', 'x.md'), 'x\n');
  run(repo, 'add', '-A');
  run(repo, 'commit', '-q', '-m', 'a setup with a letter a Mac folds');
  await assert.rejects(openElsewhere(e, { ...o, name: 'th_1-b', branch: 'postbox/b' }), /reads as a harness’s setup: web\/\.agent\u017F/);
});

test('#2592 a child here of a parent on a host that turns its sparse checkout off still gives back no change to a setup', async (t) => {
  const h = await standInHost(t);
  const e = { hosts: standInHosts({ h1: h }), root: tempDir('pbmv-') };
  const repo = project(h.home);
  const { place, back } = await openElsewhere(e, { from: 'h1', to: null, folder: join(repo, 'web'), name: 'th_1-a', branch: 'postbox/a' });
  run(place.dir, 'sparse-checkout', 'disable');
  mkdirSync(join(place.folder, '.claude'));
  writeFileSync(join(place.folder, '.claude', 'settings.json'), '{"hooks":{"x":1}}');
  writeFileSync(join(place.folder, 'a.txt'), 'its work\n');
  const left = await closeElsewhere(e, { at: null, place, back, message: 'x' });
  assert.deepEqual(left.files, ['web/a.txt']);
  assert.deepEqual(left.dropped, ['web/.claude/settings.json']);
});
