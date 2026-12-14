// What an erased conversation leaves in the blob folder (#2230, designs/architecture/disk.md, “Files in blobs/”): its
// attachments, the copies its work ledger kept, its archived turns, its apps’ data files. Its erase moves its lists to
// `erased` as they are, so it costs the same however long the conversation is. The server then reads them in the
// background (server/erased-files.mjs), and releases each file they name into `fileReleases`, until a load has deleted
// it or found it named again (server/file-orphans.mjs). Both keys are private: no page reads them.

import { deleteField, setField } from './state-writes.mjs';

const isNames = (/** @type {unknown} */ v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
const isHashes = (/** @type {unknown} */ v) => isNames(v) && /** @type {string[]} */ (v).every((h) => /^[0-9a-f]{64}$/.test(h));

/** 'file.erase': these threads are being erased, so what they hold waits to be read. @param {any} s @param {any} d */
function erase(s, d) {
  if (!Array.isArray(d.threads)) throw new Error('A file.erase event names its threads.');
  for (const id of d.threads) {
    const apps = Object.values(s.apps).filter((a) => a.threadId === id);
    for (const [kind, list] of Object.entries({ items: s.items[id], work: s.work?.[id], apps })) if (list?.length) setField(s.erased, `${kind}:${id}`, list);
  }
}

/**
 * 'file.release': what an erased list names: hashes, its archived turns’ apart, and the uploads its messages sent, by
 * id, since another upload can have the same bytes and wait to be sent. And the list, once it’s read whole.
 * @param {any} s @param {any} d
 */
function release(s, d) {
  if (!isHashes(d.hashes) || !isHashes(d.archives) || !isNames(d.uploads)) throw new Error('A file.release event names its hashes in hex, and its uploads.');
  for (const sha of d.hashes) setField(s.fileReleases, sha, 'file');
  for (const sha of d.archives) setField(s.fileReleases, sha, 'archive');
  for (const id of d.uploads) setField(s.fileReleases, id, 'upload');
  if (d.done) deleteField(s.erased, d.done);
}

/** 'file.released': hashes a load deleted, with their uploads’ ids, or found named again. @param {any} s @param {any} d */
function released(s, d) {
  if (!isNames(d.names)) throw new Error('A file.released event lists the names it drops.');
  for (const name of d.names) deleteField(s.fileReleases, name);
}

/** The file events, as EVENTS entries. */
export const FILE_EVENTS = Object.freeze({
  'file.erase': Object.freeze({ apply: erase, public: false }),
  'file.release': Object.freeze({ apply: release, public: false }),
  'file.released': Object.freeze({ apply: released, public: false }),
});
