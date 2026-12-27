import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commitObserver } from '../server/remote/hosts-observation.mjs';

test('#718 a host that didn’t answer isn’t asked again at once, and its commits read as unknown', async () => {
  let asked = 0;
  const hosts = {
    need() {
      asked++;
      throw new Error('no link');
    },
    release() {},
  };
  const observe = commitObserver(/** @type {any} */ (hosts));
  const commit = { id: 'c1', host: { id: 'h' }, cwd: '/work/repo', sha: 'a'.repeat(40) };
  assert.deepEqual(await observe([commit]), { c1: { pushed: null } });
  assert.deepEqual(await observe([commit]), { c1: { pushed: null } });
  assert.equal(asked, 1);
  asked = 0;
  await commitObserver(/** @type {any} */ (hosts))([commit, { ...commit, id: 'c2', cwd: '/work/other' }]);
  assert.equal(asked, 1, 'nor for its other folders in the same read');
});
