// The data folder Postbox opens at start, moved out of server/index.mjs: the media folder agents copy images to, the
// store, the attachments’ blob folder, and the asset folder’s pass at load (#516 S3).

import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { sweepAssets } from './asset-orphans.mjs';
import { assetBlobs } from './assets.mjs';
import { sweepDrafts } from './blob-drafts.mjs';
import { Blobs } from './blobs.mjs';
import { sweepFiles } from './file-orphans.mjs';
import { clearStaged, clearUnnamed } from './review-copies.mjs';
import { settleErased } from './review-folders.mjs';
import { Store } from './store.mjs';

/**
 * Opens the data folder: makes its media folder, loads the store under its lock, names the blob folder, removes the
 * drafts a dead Postbox left, and deletes the asset files committed prunes and erases released. Returns
 * the store, the blobs and the media folder, which the server serves under /media/.
 * @param {string} dataDir @param {{ fresh?: boolean }} options  fresh: empty the folder first
 */
export async function openDataFolder(dataDir, { fresh = false } = {}) {
  // Agents copy the images their apps show here; show_app’s description names the variable.
  const mediaDir = join(dataDir, 'media');
  // The store first: a folder a newer Postbox wrote is refused with nothing in it changed (#683).
  const store = await new Store(dataDir).load({ fresh }); // a fresh start empties the folder under the lock
  await mkdir(mediaDir, { recursive: true });
  process.env.POSTBOX_MEDIA = mediaDir;
  const blobs = new Blobs(join(dataDir, 'blobs'));
  // Drafts a killed or crashed Postbox left, before any write can start (server/blob-drafts.mjs, #870).
  await sweepDrafts(blobs.dir);
  await sweepDrafts(join(dataDir, 'assets'));
  // Released asset files go now, under the store’s lock and before any asset write can start (server/asset-orphans.mjs).
  await sweepAssets(store, assetBlobs(dataDir));
  // A deleted conversation’s review files, when its erase was cut off: now, and at each Retry (server/review-folders.mjs).
  // Housekeeping, so a failure is said and never keeps Postbox, or its writes, from opening.
  const settle = () =>
    settleErased(store).catch((e) => console.error(`Postbox couldn’t finish removing deleted reviews’ files: ${e.message}. It tries again at the next start.`));
  await settle();
  // Review files a call was copying when Postbox stopped (server/review-copies.mjs): now, never at a Retry, when one may be.
  await clearStaged(store).catch((e) => console.error(`Postbox couldn’t remove unfinished review files: ${e.message}. It tries again at the next start.`));
  // And those placed for a review whose item was never written.
  await clearUnnamed(store).catch((e) => console.error(`Postbox couldn’t remove unfinished review files: ${e.message}. It tries again at the next start.`));
  // The files deleted conversations left in the blob folder, after their reviews’, which can name them (server/file-orphans.mjs, #2230).
  if (store.state.incomplete)
    console.warn('Postbox clears no worktrees or files in this data folder: its event log lost a record once, so what looks unneeded may not be.');
  await sweepFiles(store, blobs);
  store.onReload(settle);
  return { store, blobs, mediaDir };
}
