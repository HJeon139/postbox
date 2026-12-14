// A composer attachment’s upload: its chip’s note, the upload itself with its progress (#870), and stopping it when the
// chip is removed. A message can be sent before its uploads end (#2064): each carries an id the message names, and goes
// on after the send, its progress shown on the sent message’s chip (uploads-going.mjs).

import { fileSize } from './attachment-chip.mjs';
import { h } from './dom.mjs';
import { toast } from './ui.mjs';
import { uploadFile } from './upload-file.mjs';
import { goingUpload, inTurn, newUploadId, uploadBecame, uploadBegan, uploadEnded, uploadingNote, uploadProgressed, wontCome } from './uploads-going.mjs';

/** Each attachment chip’s note, as last painted, so an upload’s progress changes its text alone (#870). */
const chipNotes = new WeakMap();

/**
 * Removes a chip from its draft, stopping its upload if it’s still going: the integrator’s review of #2031, since an
 * upload has no size limit (#2015), and a removed one went on spending time and disk to its end.
 * @param {any} draft @param {import('./draft-attachments.mjs').DraftAttachment} a
 */
export function removeChip(draft, a) {
  if (a.kind === 'file' && a.uploadId) goingUpload(a.uploadId)?.stop();
  draft.remove(a);
}
/** An attachment chip’s note, kept in chipNotes. */
export function chipNote(a) {
  const note = h('span.dim', attNote(a));
  chipNotes.set(a, note);
  return note;
}
/** What a composer’s attachment chip says after its name: how much of its upload has gone, where it’s from, or its size. */
function attNote(a) {
  if (a.uploading) return uploadingNote(a.percent);
  if (a.kind === 'project-file') return ' · from the project folder';
  return a.size ? ` · ${fileSize(a.size)}` : '';
}

/**
 * A draft’s attachment as its message sends it: a file that landed by its id, one still uploading by its upload’s id,
 * which the server settles in the message when the upload ends (#2064), and a project file by its path.
 * @param {import('./draft-attachments.mjs').DraftAttachment} a
 */
export function sentAttachment(a) {
  if (a.kind !== 'file') return a;
  const { uploading, percent, uploadId, ...file } = a;
  return file.fileId ? file : { ...file, uploadId };
}

/**
 * Uploads files into a composer’s draft, each a chip that shows its progress, then what the server kept. Every chip is
 * in the draft before the first upload starts, so a Send while the first uploads sends them all (#2064); then they
 * upload one after another, and a chip removed before its turn is never sent.
 * @param {any} draft  the composer’s draft (draft-attachments.mjs) @param {File[]} files
 */
export async function uploadFiles(draft, files) {
  const uploads = files.map((file) => {
    const uploadId = newUploadId();
    const stop = new AbortController();
    uploadBegan(uploadId, () => stop.abort());
    draft.add({ kind: 'file', name: file.name, size: file.size, type: file.type, uploading: true, uploadId });
    return { file, uploadId, signal: stop.signal };
  });
  for (const u of uploads) await inTurn(u.file.size, () => uploadInto(draft, u));
}

/**
 * One file’s upload, told to the chip that names it in the draft, if one does: its message may have been sent, and may
 * have come back since, as a chip of its own. @param {any} draft @param {{ file: File, uploadId: string, signal: AbortSignal }} u
 */
async function uploadInto(draft, { file, uploadId, signal }) {
  const chip = () => draft.list().find((/** @type {any} */ a) => a.uploadId === uploadId);
  // How much has gone, as a whole percent, in the chip’s note alone: a repaint of the chips would take focus from a
  // Remove button each time (#870).
  const progress = (/** @type {number} */ sent, /** @type {number} */ total) => {
    const percent = Math.floor((sent / total) * 100);
    uploadProgressed(uploadId, percent);
    const a = chip();
    if (!a) return;
    a.percent = percent;
    const note = chipNotes.get(a);
    if (note) note.textContent = attNote(a);
  };
  try {
    // The name the upload kept (#991): a character that would hide or reorder it is “_” there.
    const { id: fileId, name, size, type } = await uploadFile(file, progress, signal, uploadId);
    uploadBecame(uploadId, { fileId, name, size, type });
    draft.update(chip(), { fileId, name, size, type, uploading: false, percent: undefined, uploadId: undefined });
  } catch (e) {
    const a = chip();
    const stopped = /** @type {Error} */ (e).name === 'AbortError'; // by the person, who needs no word about it
    if (a) draft.remove(a);
    if (stopped) return;
    if (a) toast({ title: `Couldn’t attach ${file.name}`, text: /** @type {Error} */ (e).message, level: 'blocking' });
    // Sent with its message, whose chip says why: a file the page can’t read sends the server nothing, so it’s told.
    else void wontCome(uploadId, 'unsent');
  } finally {
    uploadEnded(uploadId);
  }
}
