// A temporary agent on its parent’s host (#1614; designs/architecture/child-sessions.md, “On a host”), through the whole
// pipeline with only ssh replaced (remote-pipeline.test.mjs says how): its copy of its parent’s folder is made by the
// installed daemon with the host’s git, it runs there, and what it did comes back on a branch in its parent’s repository.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { until } from './host.mjs';
import { onMachines, standins, TEST } from './remote-pipeline-machines.mjs';
import { postbox } from './remote-pipeline-postbox.mjs';

const git = (/** @type {string} */ cwd, /** @type {string[]} */ ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });

/** The project’s folder on the host: a repository with uncommitted work and something git ignores. */
async function room(/** @type {any} */ m, /** @type {any[]} */ postboxes) {
  const folder = join(m.home, 'project');
  mkdirSync(folder);
  git(folder, 'init', '-q', '-b', 'main');
  writeFileSync(join(folder, 'a.txt'), 'one\n');
  writeFileSync(join(folder, '.gitignore'), 'installed\n');
  git(folder, 'add', '-A');
  git(folder, 'commit', '-q', '-m', 'first');
  writeFileSync(join(folder, 'a.txt'), 'one\ntwo\n');
  const p = await postbox(m, postboxes);
  p.store.emit('project', { ...p.store.state.projects.p1, hostFolders: { [p.host.id]: folder } });
  const lines = () =>
    Object.keys(p.store.state.threads)
      .flatMap((id) => p.store.items(id))
      .filter((/** @type {any} */ i) => i.variant === 'child');
  const left = () => until(() => lines().length === 1 && lines()[0].state !== 'working' && lines()[0], 'the temporary agent to leave', 40_000);
  const result = () => until(() => p.rt.delivery.inbox(p.se().id).find((/** @type {any} */ e) => e.source === 'result'), 'its result');
  const ran = (/** @type {string} */ ev) =>
    until(
      () =>
        standins(m)
          .find((s) => s.has(ev))
          ?.has(ev),
      `the stand-in’s ${ev}`,
      40_000,
    );
  return { p, folder, left, result, ran, places: join(m.home, 'postbox-work', 'children') };
}

test('#1614 an agent on a host starts a temporary one there, in a copy of its folder, and gets its work on a branch', TEST, () =>
  onMachines({}, async (m, postboxes) => {
    const { p, folder, left, result, ran, places } = await room(m, postboxes);
    p.rt.sendMessage(p.t.id, { text: 'Hand it on. standin:child' });
    const started = await ran('started');
    assert.equal(started.isError, false, started.text);
    assert.match(started.text, /^Started [a-z-]+ on it, on [A-Za-z ]+ with [^ ]+( [^ ]+)?\. It works in its own copy of your folder/);
    const edit = await ran('edit');
    assert.ok(edit.cwd.includes('/postbox-work/children/'), edit.cwd);
    assert.equal(edit.had, 'one\ntwo\n', 'its parent’s uncommitted work is in its copy');
    const line = await left();
    assert.equal(line.state, 'done');
    // What its harness keeps of its session there goes with it (#2426), and its parent’s stays.
    const kept = join(m.home, '.claude', 'projects', '-standin');
    const said = () => readdirSync(kept).map((f) => readFileSync(join(kept, f), 'utf8'));
    await until(() => said().length === 1, 'its transcript to go');
    assert.deepEqual(said(), ['child\n']);
    const { text } = await result();
    assert.ok(text.includes(`committed on the branch ${line.branch}: a.txt, b.txt`), text);
    assert.equal(git(folder, 'show', `${line.branch}:a.txt`), 'one\ntwo\nthree\n');
    assert.equal(readFileSync(join(folder, 'a.txt'), 'utf8'), 'one\ntwo\n', 'its parent’s folder is as it was');
    assert.deepEqual(readdirSync(places), [], 'its copy is gone');
    // The command its result gives works on the host.
    const apply = /\n {4}(git .+ \| git .+ apply)\n/.exec(text)?.[1] ?? '';
    execFileSync('/bin/sh', ['-c', apply], { cwd: folder });
    assert.equal(readFileSync(join(folder, 'a.txt'), 'utf8'), 'one\ntwo\nthree\n');
    assert.ok(existsSync(join(folder, 'b.txt')));
    await until(() => !p.rt.turns.size && !p.rt.exiting.size, 'the room to rest', 20_000);
  }),
);

test('#1614 told to work here, one on a host runs in its parent’s folder itself, and leaves no branch', TEST, () =>
  onMachines({}, async (m, postboxes) => {
    const { p, folder, left, result, ran, places } = await room(m, postboxes);
    p.rt.sendMessage(p.t.id, { text: 'Hand it on. standin:here' });
    const edit = await ran('edit');
    assert.ok(edit.cwd.endsWith('/h/project'), edit.cwd);
    assert.equal((await left()).state, 'done');
    assert.doesNotMatch((await result()).text, /branch/);
    assert.equal(existsSync(places), false);
    assert.equal(git(folder, 'branch', '--list', 'postbox/*'), '');
    await until(() => !p.rt.turns.size && !p.rt.exiting.size, 'the room to rest', 20_000);
  }),
);
