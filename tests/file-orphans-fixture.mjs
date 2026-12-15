// What the specs of the blob folder’s pass at load share (#2230, tests/file-orphans.test.mjs and file-recount.test.mjs):
// a data folder with two conversations, and what a test does to them.

import { existsSync } from 'node:fs';
import { openDataFolder } from '../server/data-folder.mjs';
import { eraseThreads } from '../server/thread-erase.mjs';
import { archiveTurns } from '../server/work-archive.mjs';
import { tempDir } from './temp-dirs.mjs';

const OLD = Date.now() - 30 * 24 * 3600 * 1000;

/** A data folder with two conversations, c1 to erase and c2 to keep, and what a test does to them. @param {import('node:test').TestContext} t */
export async function room(t) {
  const dir = tempDir('pb-files-');
  const warnings = [];
  t.mock.method(console, 'warn', (line) => warnings.push(line));
  let { store, blobs } = await openDataFolder(dir);
  t.after(() => store.close().catch(() => {}));
  for (const id of ['c1', 'c2']) store.emit('thread', { id, members: [] });
  let n = 0;
  const r = {
    dir,
    warnings,
    get store() {
      return store;
    },
    get blobs() {
      return blobs;
    },
    put: async (bytes) => (await blobs.put(Buffer.from(bytes))).sha256,
    /** Stores an upload, and gives its id and hash. */
    async upload(bytes, at = OLD) {
      const sha = await r.put(bytes);
      const id = `fi_${String(++n).padStart(8, '0')}`; // 8 letters or digits, as newId gives
      store.emit('file', { id, name: 'a.png', size: bytes.length, type: 'image/png', sha256: sha, at });
      return { id, sha };
    },
    say: (threadId, item) => store.emit('item.add', { threadId, item: { id: `it_${++n}`, kind: 'user', ...item } }),
    attach: (threadId, id) => r.say(threadId, { attachments: [{ kind: 'file', fileId: id, name: 'a.png' }] }),
    work: (convId, entry) => store.emit('work.add', { convId, entry: { id: `w_${++n}`, turnId: 'tu_1', ...entry } }),
    erase: (...ids) => eraseThreads({ s: store.state, store, stopKeptJobs: async () => {}, stopMirrorFor: () => {} }, ids, 'deleted'),
    /** Archives conversation convId’s turn tu_1, and gives the archive’s hash. */
    async archive(convId) {
      for (const turnId of ['tu_2', 'tu_3']) store.emit('work.add', { convId, entry: { id: `w_${++n}`, kind: 'command', turnId, at: n, state: 'done' } });
      await archiveTurns({ store, blobs, convId, running: new Set() });
      return store.state.work[convId].find((e) => e.kind === 'turn-archive').sha256;
    },
    async restart() {
      await store.close();
      ({ store, blobs } = await openDataFolder(dir));
    },
    there: (sha) => existsSync(blobs.pathOf(sha)),
  };
  return r;
}
