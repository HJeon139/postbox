import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Ledger } from '../../server/ledger.mjs';
import { askPlace } from '../../server/remote/hosts-places.mjs';
import { Store } from '../../server/store.mjs';
import { message } from '../../shared/remote-protocol.mjs';
import { standInHost } from '../remote-stand-in-host.mjs';
import { project, run } from './child-move-setup.mjs';

test('the ledger observes a host commit through the daemon using the host’s worktree root', async (t) => {
  const { home, hosts, needs, drop } = await standInHost(t);
  const repo = project(home);
  run(repo, 'worktree', 'add', '-b', 'feature', 'worktree');
  const worktree = realpathSync(join(repo, 'worktree'));
  run(worktree, 'commit', '-m', 'feature work', '--allow-empty');
  const sha = run(worktree, 'rev-parse', 'HEAD').trim();
  const store = new Store(null);
  const git = async () => assert.fail('host commit paths must not reach local Git');
  const ledger = new Ledger({ store, git, hosts: /** @type {any} */ (hosts) });
  ledger.add('th_1', { id: 'wk_1', kind: 'commit', sha: sha.slice(0, 10), cwd: join(worktree, 'web'), host: { id: 'h1' } });
  const observe = async () => (await ledger.gitState('th_1')).commits.wk_1;
  assert.deepEqual(await observe(), { pushed: false, worktree });
  run(worktree, 'update-ref', 'refs/remotes/origin/feature', sha);
  assert.deepEqual(await observe(), { pushed: true, worktree });
  run(worktree, 'reset', '--hard', 'HEAD~');
  run(worktree, 'update-ref', '-d', 'refs/remotes/origin/feature');
  assert.deepEqual(await observe(), { pushed: false, left: true, worktree });
  drop(0);
  assert.deepEqual(await observe(), { pushed: null });
  assert.equal(needs.size, 0);
});

test('Work reads don’t push out the answers the daemon keeps for a place asked again', async (t) => {
  const { home, hosts, l } = await standInHost(t);
  const folder = project(home);
  const open = message('postbox-to-daemon', 'place', { id: 'p-open', do: 'open', folder, name: 'kid-1', branch: 'postbox/kid-1' });
  const ask = () =>
    new Promise((ok) => {
      const heard = (/** @type {any} */ m) => {
        if (m.id !== 'p-open') return;
        l.off('message', heard);
        ok(m);
      };
      l.on('message', heard);
      l.send(open);
    });
  const first = await ask();
  assert.ok(first.place);
  for (let i = 0; i < 201; i++) await askPlace(hosts, 'h1', { do: 'observe', folder, commits: [] });
  assert.deepEqual(await ask(), first);
});
