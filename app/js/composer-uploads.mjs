// A composer attachment’s upload: its chip’s note and the upload itself, with its progress (#870). Moved from
// app/js/thread.mjs, whose mountComposer had reached its length limit.

import { fileSize } from './attachment-chip.mjs';
import { h } from './dom.mjs';
import { toast } from './ui.mjs';
import { uploadFile } from './upload-file.mjs';

/** Each attachment chip’s note, as last painted, so an upload’s progress changes its text alone (#870). */
const chipNotes = new WeakMap();
/** Each uploading chip’s way to stop its upload, so Remove stops it, from a composer mounted again too. */
const chipUploads = new WeakMap();

/**
 * Removes a chip from its draft, stopping its upload if it’s still going: the integrator’s review of #2031, since an
 * upload has no size limit (#2015), and a removed one went on spending time and disk to its end.
 * @param {any} draft @param {import('./draft-attachments.mjs').DraftAttachment} a
 */
export function removeChip(draft, a) {
  chipUploads.get(a)?.abort();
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
  if (a.uploading) return a.percent === undefined ? ' · uploading…' : ` · uploading… ${a.percent}%`;
  if (a.kind === 'project-file') return ' · from the project folder';
  return a.size ? ` · ${fileSize(a.size)}` : '';
}

/**
 * Uploads files into a composer’s draft, each a chip that shows its progress, then what the server kept.
 * @param {any} draft  the composer’s draft (draft-attachments.mjs) @param {File[]} files
 */
export async function uploadFiles(draft, files) {
  for (const f of files) {
    /** @type {import('./draft-attachments.mjs').DraftAttachment} */
    const chip = { kind: 'file', name: f.name, size: f.size, type: f.type, uploading: true };
    draft.add(chip);
    const upload = new AbortController();
    chipUploads.set(chip, upload);
    try {
      // The name the upload kept (#991): a character that would hide or reorder it is “_” there.
      // How much has gone, as a whole percent, in the chip’s note alone: a repaint of the chips would take focus
      // from a Remove button at every step (#870).
      const { id, name, size, type } = await uploadFile(
        f,
        (sent, total) => {
          chip.percent = Math.floor((sent / total) * 100);
          const note = chipNotes.get(chip);
          if (note) note.textContent = attNote(chip);
        },
        upload.signal,
      );
      draft.update(chip, { fileId: id, name, size, type, uploading: false, percent: undefined });
    } catch (e) {
      draft.remove(chip);
      // A removal the person made needs no word about it.
      if (/** @type {Error} */ (e).name !== 'AbortError') toast({ title: `Couldn’t attach ${f.name}`, text: e.message, level: 'blocking' });
    } finally {
      chipUploads.delete(chip);
    }
  }
}
