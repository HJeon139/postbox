// Reading what an erased conversation named in the blob folder (#2230, designs/architecture/disk.md, “Files in blobs/”),
// so a later load can delete what nothing else names (file-orphans.mjs). It runs after the erase and in parts, so no one
// waits for a long conversation to be read. One cut off goes on at the next erase, or at the next load.

const PART = 500;

const listOf = (/** @type {unknown} */ v) => (Array.isArray(v) ? v : []);

/**
 * What one erased record names, where Postbox wrote it: the fields called sha256 (an app’s data files, a review’s files
 * from before #2219, the ledger’s copies and outputs), a past revision’s files, and its uploads. A hash in a message’s
 * own words is none.
 * @param {any} record  an item, a work entry or an app @param {Record<string, any>} files  the upload records
 */
function namedBy(record, files) {
  const uploads = listOf(record?.attachments).flatMap((a) => (Object.hasOwn(files, a?.fileId) ? [files[a.fileId]] : []));
  const past = listOf(record?.past).flatMap((p) => listOf(p?.files).map((f) => f?.[2]));
  const fields = [...JSON.stringify(record).matchAll(/"sha256":"([0-9a-f]{64})"/g)].map((m) => m[1]);
  return { uploads: uploads.map((f) => f.id), hashes: [...fields, ...past, ...uploads.map((f) => f.sha256)].filter((h) => /^[0-9a-f]{64}$/.test(h)) };
}

/**
 * The file.release events for an erased list, a part at a time; the last drops it.
 * @param {string} key  its key in `erased` @param {any[]} list @param {Record<string, any>} files @returns {Generator<any>}
 */
export function* releasesOf(key, list, files) {
  for (let at = 0; at < list.length; at += PART) {
    const part = list.slice(at, at + PART);
    const archives = part.filter((e) => e?.kind === 'turn-archive').map((e) => e.sha256);
    const named = part.filter((e) => e?.kind !== 'turn-archive').map((e) => namedBy(e, files));
    const [hashes, uploads] = [new Set(named.flatMap((n) => n.hashes)), new Set(named.flatMap((n) => n.uploads))];
    yield { hashes: [...hashes], archives, uploads: [...uploads], ...(at + PART >= list.length ? { done: key } : {}) };
  }
}

/** Releases every file the erased lists name, and drops the lists. @param {import('./store.mjs').Store} store */
export async function releaseErased(store) {
  if (!store.writable) return; // the erase isn’t on disk, and a Retry may bring the conversation back
  await store.flush(); // an erase held behind a commit is applied once this settles
  for (const [key, list] of Object.entries(store.state.erased))
    for (const data of releasesOf(key, list, store.state.files)) {
      if (store.state.erased[key] !== list || !store.writable || store.retiring) break;
      store.emit('file.release', data);
      await new Promise((r) => setImmediate(r));
    }
}
